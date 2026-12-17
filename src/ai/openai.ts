/**
 * Any OpenAI-compatible Chat Completions API (OpenAI, OpenRouter, Gemini, Ollama, LM Studio...),
 * called straight from the browser with the user's own key.
 */
import { systemPrompt } from "./prompt";
import { runTool, TOOLS, type ToolEnv } from "./tools";
import { AiError, MAX_ROUNDS, type Conversation, type TurnEnd, type TurnHooks } from "./provider";

interface ToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}
type Msg =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

export interface OpenAIOptions {
  baseUrl: string;
  apiKey: string;
  model: string;
  fetch?: typeof fetch;
}

const TOOL_DEFS = TOOLS.map((t) => ({ type: "function" as const, function: { name: t.name, description: t.description, parameters: t.input_schema } }));

const trimBase = (u: string) => u.trim().replace(/\/+$/, "");

function headers(apiKey: string): HeadersInit {
  return { "content-type": "application/json", ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) };
}

async function httpError(res: Response): Promise<AiError> {
  let detail = "";
  try {
    const j = (await res.json()) as { error?: { message?: string } | string; message?: string };
    detail = (typeof j.error === "string" ? j.error : j.error?.message) ?? j.message ?? "";
  } catch {
    /* not JSON */
  }
  if (res.status === 401 || res.status === 403) return new AiError(`The provider rejected the API key${detail ? `: ${detail}` : "."}`, "auth");
  if (res.status === 404) return new AiError(`Not found (404)${detail ? `: ${detail}` : ""}. Check the model name and the API address.`, "model");
  if (res.status === 429) return new AiError(`Rate limit or quota reached${detail ? `: ${detail}` : ""}.`, "rate");
  return new AiError(`The provider returned an error (${res.status})${detail ? `: ${detail}` : ""}`);
}

const networkError = (base: string) =>
  new AiError(
    `Couldn't reach ${base}. Check the address and your connection. The provider must also allow requests from web pages (CORS); for Ollama, start it with OLLAMA_ORIGINS set to this site.`,
    "network",
  );

export async function listOpenAIModels(o: Omit<OpenAIOptions, "model">): Promise<string[]> {
  const base = trimBase(o.baseUrl);
  let res: Response;
  try {
    res = await (o.fetch ?? fetch)(`${base}/models`, { headers: headers(o.apiKey) });
  } catch {
    throw networkError(base);
  }
  if (!res.ok) throw await httpError(res);
  const j = (await res.json()) as { data?: { id: string }[]; models?: { name: string }[] };
  return (j.data?.map((m) => m.id) ?? j.models?.map((m) => m.name) ?? []).map((id) => id.replace(/^models\//, "")).sort();
}

/** Read an SSE stream of chat completion chunks into text and tool calls. */
async function readStream(res: Response, onText: (t: string) => void) {
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let text = "";
  let finish = "";
  const calls: ToolCall[] = [];
  const handle = (line: string) => {
    if (!line.startsWith("data:")) return;
    const data = line.slice(5).trim();
    if (!data || data === "[DONE]") return;
    let j: { choices?: { delta?: { content?: string | null; tool_calls?: { index?: number; id?: string; function?: { name?: string; arguments?: string } }[] }; finish_reason?: string | null }[]; error?: { message?: string } };
    try {
      j = JSON.parse(data);
    } catch {
      return;
    }
    if (j.error) throw new AiError(`The provider returned an error: ${j.error.message ?? "unknown"}`);
    const ch = j.choices?.[0];
    if (!ch) return;
    if (ch.delta?.content) {
      text += ch.delta.content;
      onText(ch.delta.content);
    }
    for (const tc of ch.delta?.tool_calls ?? []) {
      const i = tc.index ?? calls.length;
      calls[i] ??= { id: tc.id ?? `call_${i}`, type: "function", function: { name: "", arguments: "" } };
      if (tc.id) calls[i].id = tc.id;
      if (tc.function?.name) calls[i].function.name += tc.function.name;
      if (tc.function?.arguments) calls[i].function.arguments += tc.function.arguments;
    }
    if (ch.finish_reason) finish = ch.finish_reason;
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const lines = buf.split(/\r?\n/);
    buf = lines.pop() ?? "";
    lines.forEach(handle);
  }
  if (buf) handle(buf);
  return { text, calls: calls.filter(Boolean), finish };
}

export class OpenAIConversation implements Conversation {
  private readonly history: Msg[] = [];

  constructor(private readonly o: OpenAIOptions) {}

  async send(text: string, env: ToolEnv, hooks: TurnHooks): Promise<TurnEnd> {
    const base = trimBase(this.o.baseUrl);
    const mark = this.history.length;
    this.history.push({ role: "user", content: text });
    for (let round = 0; round < MAX_ROUNDS; round++) {
      hooks.onStatus?.("Thinking…");
      let res: Response;
      try {
        res = await (this.o.fetch ?? fetch)(`${base}/chat/completions`, {
          method: "POST",
          headers: headers(this.o.apiKey),
          body: JSON.stringify({ model: this.o.model, messages: [{ role: "system", content: systemPrompt() }, ...this.history], tools: TOOL_DEFS, stream: true }),
          signal: hooks.signal,
        });
      } catch {
        if (hooks.signal.aborted) return this.rewind(mark, round);
        this.history.length = mark;
        throw networkError(base);
      }
      if (!res.ok) {
        this.history.length = mark;
        throw await httpError(res);
      }
      let out: Awaited<ReturnType<typeof readStream>>;
      try {
        out = await readStream(res, (t) => {
          hooks.onStatus?.("");
          hooks.onText(t);
        });
      } catch (e) {
        if (hooks.signal.aborted) return this.rewind(mark, round);
        this.history.length = mark;
        throw e instanceof AiError ? e : networkError(base);
      }
      this.history.push({ role: "assistant", content: out.text || null, ...(out.calls.length ? { tool_calls: out.calls } : {}) });
      if (out.finish === "length") {
        this.answerAll(out.calls, "Not run: the reply was cut off.");
        return { stop: "cut", note: "The reply was cut off because it got too long." };
      }
      if (out.finish === "content_filter") {
        this.answerAll(out.calls, "Not run.");
        return { stop: "cut", note: "The provider's content filter stopped the reply." };
      }
      if (!out.calls.length) return { stop: "done" };
      for (const call of out.calls) {
        if (hooks.signal.aborted) {
          this.history.push({ role: "tool", tool_call_id: call.id, content: "Not run: the user stopped the assistant." });
          continue;
        }
        let input: unknown;
        try {
          input = call.function.arguments.trim() ? JSON.parse(call.function.arguments) : {};
        } catch {
          this.history.push({ role: "tool", tool_call_id: call.id, content: "The arguments were not valid JSON. Send them again as one JSON object." });
          continue;
        }
        hooks.onStatus?.(`Using ${call.function.name}…`);
        const r = await runTool(call.function.name, input, env);
        hooks.onTool(call.function.name, input, r);
        this.history.push({ role: "tool", tool_call_id: call.id, content: r.isError ? `Error: ${r.content}` : r.content });
      }
      if (hooks.signal.aborted) return { stop: "aborted" };
    }
    return { stop: "limit" };
  }

  private answerAll(calls: ToolCall[], why: string) {
    for (const c of calls) this.history.push({ role: "tool", tool_call_id: c.id, content: why });
  }

  /** Stopped while waiting for the model: forget a request that got no answer. */
  private rewind(mark: number, round: number): TurnEnd {
    if (round === 0) this.history.length = mark;
    return { stop: "aborted" };
  }
}
