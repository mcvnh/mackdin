import { beforeEach, describe, expect, it } from "vitest";
import { AnthropicConversation } from "../src/ai/anthropic";
import { OpenAIConversation } from "../src/ai/openai";
import type { ToolEnv } from "../src/ai/tools";
import { emptyCircuit, type Circuit } from "../src/model/types";
import { runNetlist } from "../src/sim/engine";

interface Call {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

/** A fake fetch that answers with canned SSE streams, one per request, and records every request. */
function fakeFetch(streams: string[][]) {
  const calls: Call[] = [];
  const f = async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    const headers: Record<string, string> = {};
    req.headers.forEach((v, k) => (headers[k] = v));
    calls.push({ url: req.url, headers, body: JSON.parse((await req.text()) || "{}") });
    const events = streams.shift() ?? [];
    return new Response(events.join(""), { status: 200, headers: { "content-type": "text/event-stream", "request-id": "req_test" } });
  };
  return { fetch: f as typeof fetch, calls };
}

const sse = (event: string, data: object) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

function anthropicStream(blocks: ({ text: string } | { tool: string; id: string; input: object })[], stop: string) {
  const out = [sse("message_start", { type: "message_start", message: { id: "msg_1", type: "message", role: "assistant", model: "claude-opus-5-5", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 0 } } })];
  blocks.forEach((b, index) => {
    if ("text" in b) {
      out.push(sse("content_block_start", { type: "content_block_start", index, content_block: { type: "text", text: "" } }));
      out.push(sse("content_block_delta", { type: "content_block_delta", index, delta: { type: "text_delta", text: b.text } }));
    } else {
      out.push(sse("content_block_start", { type: "content_block_start", index, content_block: { type: "tool_use", id: b.id, name: b.tool, input: {} } }));
      out.push(sse("content_block_delta", { type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: JSON.stringify(b.input) } }));
    }
    out.push(sse("content_block_stop", { type: "content_block_stop", index }));
  });
  out.push(sse("message_delta", { type: "message_delta", delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 5 } }));
  out.push(sse("message_stop", { type: "message_stop" }));
  return out;
}

function env() {
  let c: Circuit = emptyCircuit();
  const e: ToolEnv & { c(): Circuit } = { circuit: () => c, update: (n) => (c = n), simulate: runNetlist, c: () => c, autoLayout: true };
  return e;
}

const hooks = (log: string[] = []) => ({ signal: new AbortController().signal, onText: (t: string) => log.push(t), onTool: (n: string) => log.push(`tool:${n}`) });

describe("Anthropic provider", () => {
  it("runs tools, sends results back, and talks only to api.anthropic.com with the user's key", async () => {
    const { fetch, calls } = fakeFetch([
      anthropicStream([{ text: "Adding a resistor." }, { tool: "add_part", id: "tu_1", input: { type: "resistor", params: { R: "2.2k" } } }], "tool_use"),
      anthropicStream([{ text: "Done." }], "end_turn"),
    ]);
    const e = env();
    const log: string[] = [];
    const conv = new AnthropicConversation({ apiKey: "sk-ant-test", model: "claude-opus-5-5", effort: "medium", fetch });
    const end = await conv.send("Add a 2.2k resistor", e, hooks(log));
    expect(end).toEqual({ stop: "done" });
    expect(e.c().parts.map((p) => [p.type, p.params.R])).toEqual([["resistor", "2.2k"]]);
    expect(log).toEqual(["Adding a resistor.", "tool:add_part", "Done."]);

    expect(calls).toHaveLength(2);
    for (const c of calls) {
      expect(new URL(c.url).origin).toBe("https://api.anthropic.com");
      expect(c.headers.authorization).toBe("Bearer sk-ant-test");
      expect(c.body.model).toBe("claude-opus-5-5");
      expect(c.body.fallbacks).toBe("default");
      expect(c.headers["anthropic-beta"]).toContain("server-side-fallback-2026-07-01");
      expect(c.body.output_config).toEqual({ effort: "medium" });
      expect(c.body.cache_control).toEqual({ type: "ephemeral" });
      expect((c.body.tools as { eager_input_streaming?: boolean }[]).every((t) => t.eager_input_streaming)).toBe(true);
    }
    // the second request carries the assistant turn verbatim and the tool result
    const msgs = calls[1].body.messages as { role: string; content: { type: string; tool_use_id?: string; content?: string }[] }[];
    expect(msgs.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(msgs[2].content[0]).toMatchObject({ type: "tool_result", tool_use_id: "tu_1" });
    expect(msgs[2].content[0].content).toMatch(/Added R1/);
  });

  it("returns invalid tool input to the model as an error instead of running it", async () => {
    const { fetch, calls } = fakeFetch([
      anthropicStream([{ tool: "connect", id: "tu_1", input: { from: "R1.1" } }], "tool_use"),
      anthropicStream([{ text: "Sorry." }], "end_turn"),
    ]);
    const conv = new AnthropicConversation({ apiKey: "k", model: "claude-opus-5-5", effort: "low", fetch });
    await conv.send("x", env(), hooks());
    const msgs = calls[1].body.messages as { content: { is_error?: boolean; content?: string }[] }[];
    expect(msgs[2].content[0].is_error).toBe(true);
    expect(msgs[2].content[0].content).toMatch(/Missing required argument "to"/);
  });

  it("answers owed tool calls on the next turn after a cut-off reply", async () => {
    const { fetch, calls } = fakeFetch([anthropicStream([{ tool: "get_circuit", id: "tu_9", input: {} }], "max_tokens"), anthropicStream([{ text: "ok" }], "end_turn")]);
    const conv = new AnthropicConversation({ apiKey: "k", model: "claude-sonnet-4-5", effort: "low", fetch });
    expect((await conv.send("a", env(), hooks())).stop).toBe("cut");
    await conv.send("b", env(), hooks());
    const msgs = calls[1].body.messages as { role: string; content: { type: string }[] }[];
    expect(msgs[2].content.map((b) => b.type)).toEqual(["tool_result", "text"]);
    // older models get neither effort nor fallbacks
    expect(calls[0].body.output_config).toBeUndefined();
    expect(calls[0].body.fallbacks).toBeUndefined();
  });
});

describe("OpenAI-compatible provider", () => {
  const chunk = (o: object) => `data: ${JSON.stringify(o)}\n\n`;

  it("streams tool calls in pieces, runs them, and sends the key only to the chosen base URL", async () => {
    const { fetch, calls } = fakeFetch([
      [
        chunk({ choices: [{ delta: { content: "On it. " } }] }),
        chunk({ choices: [{ delta: { tool_calls: [{ index: 0, id: "call_1", function: { name: "add_part", arguments: '{"type":"capa' } }] } }] }),
        chunk({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: 'citor","params":{"C":"10u"}}' } }] } }] }),
        chunk({ choices: [{ delta: {}, finish_reason: "tool_calls" }] }),
        "data: [DONE]\n\n",
      ],
      [chunk({ choices: [{ delta: { content: "Added." }, finish_reason: "stop" }] }), "data: [DONE]\n\n"],
    ]);
    const e = env();
    const log: string[] = [];
    const conv = new OpenAIConversation({ baseUrl: "https://openrouter.ai/api/v1/", apiKey: "sk-or-test", model: "some/model", fetch });
    expect(await conv.send("add a cap", e, hooks(log))).toEqual({ stop: "done" });
    expect(e.c().parts[0]).toMatchObject({ type: "capacitor", params: { C: "10u" } });
    expect(log).toEqual(["On it. ", "tool:add_part", "Added."]);
    for (const c of calls) {
      expect(c.url).toBe("https://openrouter.ai/api/v1/chat/completions");
      expect(c.headers.authorization).toBe("Bearer sk-or-test");
    }
    const msgs = calls[1].body.messages as { role: string; tool_call_id?: string }[];
    expect(msgs.map((m) => m.role)).toEqual(["system", "user", "assistant", "tool"]);
    expect(msgs[3].tool_call_id).toBe("call_1");
  });

  it("sends no Authorization header when no key is set (Ollama)", async () => {
    const { fetch, calls } = fakeFetch([[chunk({ choices: [{ delta: { content: "hi" }, finish_reason: "stop" }] })]]);
    await new OpenAIConversation({ baseUrl: "http://localhost:11434/v1", apiKey: "", model: "m", fetch }).send("hi", env(), hooks());
    expect(calls[0].headers.authorization).toBeUndefined();
  });
});

describe("API keys", () => {
  class Mem {
    m = new Map<string, string>();
    getItem = (k: string) => this.m.get(k) ?? null;
    setItem = (k: string, v: string) => void this.m.set(k, v);
    removeItem = (k: string) => void this.m.delete(k);
  }
  let local: Mem;
  let session: Mem;
  beforeEach(() => {
    local = new Mem();
    session = new Mem();
    Object.assign(globalThis, { localStorage: local, sessionStorage: session, location: new URL("https://opencircuits.example/") });
  });

  it("keeps keys for this tab only unless remembered, and never in the settings", async () => {
    const s = await import("../src/ai/settings");
    s.setKey("anthropic", " sk-ant-1 ", false);
    expect(session.m.get("opencircuit:ai-key:anthropic")).toBe("sk-ant-1");
    expect(local.m.size).toBe(0);
    s.setKey("anthropic", "sk-ant-2", true);
    expect(session.m.size).toBe(0);
    expect(s.getKey("anthropic")).toBe("sk-ant-2");
    s.saveSettings({ preset: "anthropic", baseUrl: "https://api.anthropic.com", model: "claude-opus-5-5", effort: "high" });
    expect(local.m.get("opencircuit:ai-settings")).not.toContain("sk-ant");
    s.clearKey("anthropic");
    expect(s.getKey("anthropic")).toBe("");
  });

  it("refuses an API address on this website", async () => {
    const s = await import("../src/ai/settings");
    expect(s.isOwnOrigin("/api/chat")).toBe(true);
    expect(s.isOwnOrigin("https://opencircuits.example/v1")).toBe(true);
    expect(s.isOwnOrigin("https://api.openai.com/v1")).toBe(false);
  });
});

describe("the app's own code", () => {
  it("never sends AI keys or chat to the OpenCircuits API", async () => {
    const { readFileSync, readdirSync } = await import("node:fs");
    const dir = new URL("../src/ai/", import.meta.url);
    for (const f of readdirSync(dir)) {
      const src = readFileSync(new URL(f, dir), "utf8");
      expect(src, f).not.toMatch(/["'`]\/api\//);
    }
  });
});
