/**
 * The chat: messages shown in the sidebar, the conversation with the chosen provider, and the
 * bridge between the AI's tools and the editor. A whole AI turn is one undo step.
 */
import { create } from "zustand";
import { useStore } from "../store/store";
import { simulate } from "../sim/client";
import { runMain, sameElectrics } from "../sim/runner";
import { showBoard } from "../perfboard/state";
import { AiError, type Conversation } from "./provider";
import { getKey, isOwnOrigin, loadSettings, presetById, saveSettings, type AiSettings } from "./settings";
import type { ToolEnv } from "./tools";

export interface ToolNote {
  name: string;
  summary: string;
  isError?: boolean;
}

export interface ChatMessage {
  id: number;
  role: "user" | "assistant" | "notice";
  text: string;
  tools: ToolNote[];
}

interface ChatState {
  messages: ChatMessage[];
  busy: boolean;
  status: string;
  settings: AiSettings;
  /** Bumped when the key changes, so views re-read whether one is set. */
  keyVersion: number;
  /** The sidebar is shown. */
  open: boolean;
}

const wasOpen = () => {
  try {
    return localStorage.getItem("mackdin:chat-open") === "1";
  } catch {
    return false;
  }
};

export const useChat = create<ChatState>(() => ({ messages: [], busy: false, status: "", settings: loadSettings(), keyVersion: 0, open: wasOpen() }));

let conversation: Conversation | null = null;
let abort: AbortController | null = null;
let nextId = 1;

export function updateSettings(p: Partial<AiSettings>) {
  const settings = { ...useChat.getState().settings, ...p };
  saveSettings(settings);
  useChat.setState({ settings });
  // a different provider or model starts a fresh conversation (histories don't carry across)
  conversation = null;
}

export const keyChanged = () => {
  conversation = null;
  useChat.setState((s) => ({ keyVersion: s.keyVersion + 1 }));
};

export function newChat() {
  stop();
  conversation = null;
  useChat.setState({ messages: [], status: "" });
}

export function stop() {
  abort?.abort();
}

/** What is missing before the chat can be used, or null when ready. */
export function setupProblem(s: AiSettings = useChat.getState().settings): string | null {
  const p = presetById(s.preset);
  if (p.kind === "openai" && !s.baseUrl.trim()) return "Enter the API address in the AI settings.";
  if (isOwnOrigin(p.kind === "anthropic" ? p.baseUrl : s.baseUrl)) return "The API address can't be this website.";
  if (p.needsKey && !getKey(p.id)) return `Add your ${p.label} API key in the AI settings.`;
  if (!s.model.trim()) return "Choose a model in the AI settings.";
  return null;
}

/** Providers are loaded on first use, so the editor doesn't download an AI SDK nobody uses. */
async function makeConversation(s: AiSettings): Promise<Conversation> {
  const p = presetById(s.preset);
  const apiKey = getKey(p.id);
  if (p.kind === "anthropic") {
    const { AnthropicConversation } = await import("./anthropic");
    return new AnthropicConversation({ apiKey, model: s.model.trim(), effort: s.effort });
  }
  const { OpenAIConversation } = await import("./openai");
  return new OpenAIConversation({ baseUrl: s.baseUrl, apiKey, model: s.model.trim() });
}

export async function listModels(s: AiSettings): Promise<string[]> {
  const p = presetById(s.preset);
  const apiKey = getKey(p.id);
  if (p.kind === "anthropic") return (await import("./anthropic")).listAnthropicModels({ apiKey });
  return (await import("./openai")).listOpenAIModels({ baseUrl: s.baseUrl, apiKey });
}

function summarizeCall(name: string, input: unknown, result?: string): string {
  const a = (input ?? {}) as Record<string, unknown>;
  switch (name) {
    case "add_part": {
      const added = result && /^Added (\S+) \(([\w-]+)\)/.exec(result);
      const params = a.params ? Object.entries(a.params as object).map(([k, v]) => `${k}=${v}`).join(", ") : "";
      return `Added ${added ? `${added[1]} (${added[2]}${params ? `, ${params}` : ""})` : String(a.type)}`;
    }
    case "connect":
      return `Wired ${a.from} → ${a.to}`;
    case "disconnect":
      return `Disconnected ${a.pin}`;
    case "set_params":
      return `Changed ${a.part}${a.params ? `: ${Object.entries(a.params as object).map(([k, v]) => `${k}=${v}`).join(", ")}` : ""}`;
    case "remove_part":
      return `Removed ${a.part}`;
    case "set_analysis":
      return `Analysis: ${a.kind}`;
    case "run_simulation":
      return "Ran the simulation";
    case "run_noise":
      return "Worked out the noise";
    case "tidy_layout":
      return "Tidied the layout";
    case "read_board":
      return `Read the ${a.board} layout`;
    case "arrange_board":
      return `Laid the circuit out on a ${a.board}`;
    case "route_board":
      return `Routed the rest on the ${a.board}`;
    case "place_on_board":
      return `Moved ${a.part} to ${a.hole} on the ${a.board}`;
    case "add_board_wire":
      return `Added a ${a.kind ?? "jumper"} ${a.from} → ${a.to} on the ${a.board}`;
    case "remove_board_wires":
      return a.from ? `Removed the wire ${a.from} → ${a.to} from the ${a.board}` : `Removed the automatic wires from the ${a.board}`;
    case "set_board_size":
      return `Changed the size of the ${a.board}`;
    case "get_circuit":
      return "Read the circuit";
    case "list_components":
      return "Looked at your components";
    case "new_circuit":
      return `New circuit “${a.title}”`;
  }
  return name;
}

const patchLast = (fn: (m: ChatMessage) => ChatMessage) =>
  useChat.setState((s) => ({ messages: [...s.messages.slice(0, -1), fn(s.messages[s.messages.length - 1])] }));

export async function sendMessage(text: string) {
  const chat = useChat.getState();
  if (chat.busy || !text.trim()) return;
  const problem = setupProblem();
  if (problem) {
    useChat.setState((s) => ({ messages: [...s.messages, { id: nextId++, role: "notice", text: problem, tools: [] }] }));
    return;
  }
  abort = new AbortController();
  useChat.setState((s) => ({
    busy: true,
    status: "Thinking…",
    messages: [...s.messages, { id: nextId++, role: "user", text: text.trim(), tools: [] }, { id: nextId++, role: "assistant", text: "", tools: [] }],
  }));

  // every change the AI makes in this turn becomes one undo step
  const st = useStore.getState();
  st.set({ selParts: [], selWires: [], tool: { kind: "select" } });
  st.beginGesture();
  let changed = false;
  let simulated = false;
  const env: ToolEnv = {
    circuit: () => useStore.getState().circuit,
    update: (c) => {
      // a read-only share link on the board: the AI can look and simulate, not change it
      if (useStore.getState().viewing) return;
      // a layout changes nothing for the simulation
      if (!sameElectrics(useStore.getState().circuit, c)) changed = true;
      useStore.setState({ circuit: c, selParts: [], selWires: [] });
    },
    simulate: (netlist) => {
      simulated = true;
      return simulate(netlist);
    },
    // a board the AI starts from empty is laid out automatically; the user's own drawings are left alone
    autoLayout: st.circuit.parts.length === 0,
    showBoard: (kind) => {
      if (!useStore.getState().viewing) showBoard(true, kind);
    },
  };

  try {
    conversation ??= await makeConversation(chat.settings);
    // text that follows tool calls starts a new paragraph
    let afterTool = false;
    const end = await conversation.send(text.trim(), env, {
      signal: abort.signal,
      onText: (t) => {
        const sep = afterTool ? "\n\n" : "";
        afterTool = false;
        patchLast((m) => ({ ...m, text: m.text + (m.text && sep) + t }));
      },
      onTool: (name, input, r) => {
        afterTool = true;
        patchLast((m) => ({ ...m, tools: [...m.tools, { name, summary: r.isError ? `${summarizeCall(name, input)}: ${r.content}` : summarizeCall(name, input, r.content), isError: r.isError }] }));
      },
      onStatus: (status) => useChat.setState({ status }),
    });
    if (end.stop === "aborted") patchLast((m) => ({ ...m, text: m.text + (m.text ? "\n\n" : "") + "_Stopped._" }));
    if (end.stop === "limit") patchLast((m) => ({ ...m, text: m.text + (m.text ? "\n\n" : "") + "_Stopped after many steps. Say “continue” to let it go on._" }));
    if (end.stop === "cut") patchLast((m) => ({ ...m, text: m.text + (m.text ? "\n\n" : "") + `_${end.note}_` }));
  } catch (e) {
    const msg = e instanceof AiError ? e.message : `Something went wrong: ${(e as Error).message}`;
    patchLast((m) => ({ ...m, role: m.text || m.tools.length ? m.role : "notice", text: m.text ? `${m.text}\n\n_${msg}_` : msg }));
    if (e instanceof AiError && e.kind === "auth") conversation = null;
  } finally {
    abort = null;
    useStore.getState().endGesture();
    useChat.setState({ busy: false, status: "" });
    // show the results of the finished circuit in the editor's own panels
    if (changed || simulated) void runMain();
  }
}
