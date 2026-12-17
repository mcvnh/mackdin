/**
 * Claude through the official Anthropic SDK, called straight from the browser with the user's own
 * key (dangerouslyAllowBrowser: the key belongs to the user and never leaves their browser except
 * to api.anthropic.com).
 */
import Anthropic from "@anthropic-ai/sdk";
import type { BetaContentBlockParam, BetaMessageParam, BetaToolResultBlockParam, BetaToolUnion } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { systemPrompt } from "./prompt";
import { runTool, TOOLS, type ToolEnv } from "./tools";
import { AiError, MAX_ROUNDS, type Conversation, type TurnEnd, type TurnHooks } from "./provider";
import type { Effort } from "./settings";

/** Models where a refused request is retried on a fallback model by the API itself. */
const FALLBACK_MODELS = new Set(["claude-fable-5-2", "claude-fable-5-1", "claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5"]);
/** Models that accept output_config.effort. */
const supportsEffort = (m: string) => /opus-4-[5-9]|opus-5|fable|mythos|sonnet-5|sonnet-4-6|haiku-5/.test(m);

const TOOL_DEFS: BetaToolUnion[] = TOOLS.map((t) => ({ name: t.name, description: t.description, input_schema: { ...t.input_schema }, eager_input_streaming: true }));

export interface AnthropicOptions {
  apiKey: string;
  model: string;
  effort: Effort;
  baseURL?: string;
  fetch?: typeof fetch;
}

export function makeClient(o: Pick<AnthropicOptions, "apiKey" | "baseURL" | "fetch">) {
  return new Anthropic({ apiKey: o.apiKey, baseURL: o.baseURL, dangerouslyAllowBrowser: true, maxRetries: 2, ...(o.fetch ? { fetch: o.fetch } : {}) });
}

export async function listAnthropicModels(o: Pick<AnthropicOptions, "apiKey" | "baseURL" | "fetch">): Promise<string[]> {
  try {
    const ids: string[] = [];
    for await (const m of makeClient(o).models.list({ limit: 100 })) ids.push(m.id);
    return ids;
  } catch (e) {
    throw toAiError(e);
  }
}

export function toAiError(e: unknown): AiError {
  if (e instanceof AiError) return e;
  if (e instanceof Anthropic.AuthenticationError) return new AiError("Anthropic rejected the API key. Check it in the AI settings.", "auth");
  if (e instanceof Anthropic.PermissionDeniedError) return new AiError("This API key isn't allowed to use that model.", "auth");
  if (e instanceof Anthropic.NotFoundError) return new AiError("Anthropic doesn't know that model. Pick another in the AI settings.", "model");
  if (e instanceof Anthropic.RateLimitError) return new AiError("Rate limit reached on your Anthropic account. Wait a moment and try again.", "rate");
  if (e instanceof Anthropic.APIConnectionError) return new AiError("Couldn't reach Anthropic. Check your connection.", "network");
  if (e instanceof Anthropic.APIError) return new AiError(`Anthropic returned an error${e.status ? ` (${e.status})` : ""}: ${e.message}`);
  return new AiError((e as Error)?.message ?? String(e));
}

export class AnthropicConversation implements Conversation {
  private readonly client: Anthropic;
  /** The whole conversation, append-only: assistant turns are kept exactly as returned. */
  private readonly history: BetaMessageParam[] = [];
  /** Tool results owed to the model when a turn ended early; sent with the next message. */
  private owed: BetaToolResultBlockParam[] = [];

  constructor(private readonly o: AnthropicOptions) {
    this.client = makeClient(o);
  }

  async send(text: string, env: ToolEnv, hooks: TurnHooks): Promise<TurnEnd> {
    const content: BetaContentBlockParam[] = [...this.owed, { type: "text", text }];
    this.owed = [];
    this.history.push({ role: "user", content });
    const fallback = FALLBACK_MODELS.has(this.o.model);

    for (let round = 0; round < MAX_ROUNDS; round++) {
      hooks.onStatus?.("Thinking…");
      let msg: Anthropic.Beta.BetaMessage | undefined;
      for (let attempt = 0; !msg; attempt++) {
        try {
          const stream = this.client.beta.messages.stream(
            {
              model: this.o.model,
              max_tokens: 32000,
              system: systemPrompt(),
              tools: TOOL_DEFS,
              messages: this.history,
              cache_control: { type: "ephemeral" },
              ...(supportsEffort(this.o.model) ? { output_config: { effort: this.o.effort } } : {}),
              ...(fallback ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
            },
            { signal: hooks.signal },
          );
          stream.on("text", (t) => {
            hooks.onStatus?.("");
            hooks.onText(t);
          });
          msg = await stream.finalMessage();
        } catch (e) {
          if (hooks.signal.aborted || e instanceof Anthropic.APIUserAbortError) return this.aborted();
          // a tool input that streamed as broken JSON: ask again (twice at most); API errors are not retried here
          if (!(e instanceof Anthropic.APIError) && /json/i.test((e as Error)?.message ?? "") && attempt < 2) continue;
          this.history.pop();
          throw toAiError(e);
        }
      }

      this.history.push({ role: "assistant", content: msg.content as BetaContentBlockParam[] });
      const uses = msg.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");

      if (msg.stop_reason === "refusal") {
        this.owe(uses, "Not run: the reply was declined.");
        return { stop: "cut", note: "The model declined to continue with this request." };
      }
      if (msg.stop_reason === "max_tokens") {
        this.owe(uses, "Not run: the reply was cut off.");
        return { stop: "cut", note: "The reply was cut off because it got too long." };
      }
      if (msg.stop_reason !== "tool_use" || !uses.length) return { stop: "done" };

      const results: BetaToolResultBlockParam[] = [];
      for (const u of uses) {
        if (hooks.signal.aborted) {
          results.push({ type: "tool_result", tool_use_id: u.id, content: "Not run: the user stopped the assistant.", is_error: true });
          continue;
        }
        hooks.onStatus?.(`Using ${u.name}…`);
        const r = await runTool(u.name, u.input, env);
        hooks.onTool(u.name, u.input, r);
        results.push({ type: "tool_result", tool_use_id: u.id, content: r.content, ...(r.isError ? { is_error: true } : {}) });
      }
      if (hooks.signal.aborted) {
        this.owed = results;
        return { stop: "aborted" };
      }
      this.history.push({ role: "user", content: results });
    }
    // out of rounds: the last user message holds tool results; the next turn adds to it
    const last = this.history.pop()!;
    this.owed = last.content as BetaToolResultBlockParam[];
    return { stop: "limit" };
  }

  private owe(uses: Anthropic.Beta.BetaToolUseBlock[], why: string) {
    this.owed = uses.map((u) => ({ type: "tool_result", tool_use_id: u.id, content: why, is_error: true }));
  }

  private aborted(): TurnEnd {
    // the request never produced an assistant turn: drop the user message it was answering
    const last = this.history.pop()!;
    // keep tool results that message carried, so the conversation stays valid
    if (Array.isArray(last.content)) this.owed = (last.content as BetaContentBlockParam[]).filter((b): b is BetaToolResultBlockParam => b.type === "tool_result");
    return { stop: "aborted" };
  }
}
