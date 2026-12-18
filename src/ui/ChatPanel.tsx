import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { keyChanged, listModels, newChat, sendMessage, setupProblem, stop, updateSettings, useChat, type ChatMessage } from "../ai/agent";
import { AiError } from "../ai/provider";
import { clearKey, getKey, isKeyRemembered, PRESETS, presetById, setKey, type Effort } from "../ai/settings";
import { useStore } from "../store/store";
import { Icon } from "./Icon";

const CLAUDE_MODELS = ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-fable-5-2"];

const EXAMPLES = [
  "Design an RC low-pass filter with a 1 kHz cutoff and show its frequency response",
  "Build a common-emitter amplifier with a gain of about 10 from a 12 V supply",
  "Make a 555 astable that blinks an LED at about 2 Hz",
  "Explain how the circuit on the board works",
];

export const setChatOpen = (open: boolean) => {
  useChat.setState({ open });
  try {
    localStorage.setItem("opencircuit:chat-open", open ? "1" : "");
  } catch {
    /* not persisted */
  }
  const st = useStore.getState();
  if (open && matchMedia("(max-width: 900px)").matches) st.set({ drawer: "chat" });
  else if (!open && st.drawer === "chat") st.set({ drawer: null });
};

export function ChatPanel() {
  const { messages, busy, status, settings } = useChat();
  useChat((s) => s.keyVersion);
  const [showSettings, setShowSettings] = useState(() => setupProblem() !== null);
  const preset = presetById(settings.preset);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, status]);

  return (
    <aside className="chat" aria-label="AI assistant">
      <div className="chat-head">
        <Icon name="sparkle" />
        <b>AI assistant</b>
        <button className="chat-model link" title="AI settings" onClick={() => setShowSettings(true)}>
          {settings.model || preset.label}
        </button>
        <span className="spacer" />
        <button className="icon-btn" title="New chat" aria-label="New chat" disabled={!messages.length} onClick={newChat}>
          <Icon name="new" />
        </button>
        <button className={`icon-btn${showSettings ? " on" : ""}`} title="AI settings" aria-label="AI settings" aria-pressed={showSettings} onClick={() => setShowSettings((v) => !v)}>
          <Icon name="sliders" />
        </button>
        <button className="icon-btn" title="Close" aria-label="Close AI assistant" onClick={() => setChatOpen(false)}>
          ×
        </button>
      </div>
      {showSettings ? (
        <Settings onDone={() => setShowSettings(false)} />
      ) : (
        <>
          <div className="chat-list" ref={listRef} aria-live="polite">
            {!messages.length && <Empty />}
            {messages.map((m) => (
              <Message key={m.id} m={m} />
            ))}
            {busy && status && <div className="chat-status">{status}</div>}
          </div>
          <Composer busy={busy} />
        </>
      )}
    </aside>
  );
}

function Empty() {
  return (
    <div className="chat-empty">
      <p>Describe a circuit and the assistant builds it on the board, then simulates it to check it works. It can also explain or change the circuit you have open.</p>
      <div className="chat-examples">
        {EXAMPLES.map((e) => (
          <button key={e} className="chat-example" onClick={() => void sendMessage(e)}>
            {e}
          </button>
        ))}
      </div>
      <p className="muted small">Everything the assistant does is one undo step. Your circuit and messages go to the AI provider you chose.</p>
    </div>
  );
}

function Message({ m }: { m: ChatMessage }) {
  if (m.role === "user") return <div className="msg user">{m.text}</div>;
  if (m.role === "notice") return <div className="msg notice">{m.text}</div>;
  return (
    <div className="msg assistant">
      {m.tools.length > 0 && (
        <details className="msg-tools">
          <summary>
            {m.tools.length} step{m.tools.length === 1 ? "" : "s"}
            {m.tools.some((t) => t.isError) ? " (some retried)" : ""}
          </summary>
          <ul>
            {m.tools.map((t, i) => (
              <li key={i} className={t.isError ? "err" : ""}>
                {t.summary}
              </li>
            ))}
          </ul>
        </details>
      )}
      {m.text && <Markdown text={m.text} />}
    </div>
  );
}

function Composer({ busy }: { busy: boolean }) {
  const [text, setText] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);
  const send = () => {
    if (!text.trim() || busy) return;
    void sendMessage(text);
    setText("");
  };
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [text]);
  return (
    <div className="chat-compose">
      <textarea
        ref={ref}
        className="input"
        rows={1}
        placeholder="Describe a circuit, or ask about this one…"
        aria-label="Message the AI assistant"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            send();
          }
        }}
      />
      {busy ? (
        <button className="btn" onClick={stop} title="Stop the assistant">
          Stop
        </button>
      ) : (
        <button className="btn primary" onClick={send} disabled={!text.trim()}>
          Send
        </button>
      )}
    </div>
  );
}

function Settings({ onDone }: { onDone: () => void }) {
  const { settings, busy } = useChat();
  useChat((s) => s.keyVersion);
  const preset = presetById(settings.preset);
  const hasKey = !!getKey(preset.id);
  const [key, setKeyText] = useState("");
  const [remember, setRemember] = useState(() => isKeyRemembered(preset.id));
  const [models, setModels] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState("");
  const problem = setupProblem(settings);

  useEffect(() => {
    setModels([]);
    setMsg("");
    setKeyText("");
    setRemember(isKeyRemembered(preset.id));
  }, [preset.id]);

  const saveKey = () => {
    setKey(preset.id, key, remember);
    setKeyText("");
    keyChanged();
    setMsg(remember ? "Key saved on this device." : "Key saved for this tab. It's forgotten when the tab closes.");
  };

  const loadModels = async () => {
    setLoading(true);
    setMsg("");
    try {
      const ids = await listModels(settings);
      setModels(ids);
      setMsg(ids.length ? `${ids.length} models found.` : "No models found.");
      if (ids.length && !settings.model) updateSettings({ model: ids[0] });
    } catch (e) {
      setMsg(e instanceof AiError ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  const suggestions = models.length ? models : preset.kind === "anthropic" ? CLAUDE_MODELS : [];

  return (
    <div className="chat-settings">
      <label className="lbl">
        Provider
        <select
          className="input"
          value={settings.preset}
          disabled={busy}
          onChange={(e) => {
            const p = presetById(e.target.value);
            updateSettings({ preset: p.id, baseUrl: p.baseUrl, model: p.defaultModel });
          }}
        >
          {PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
      </label>

      {preset.kind === "openai" && (
        <label className="lbl">
          API address
          <input className="input mono" value={settings.baseUrl} placeholder="https://…/v1" spellCheck={false} onChange={(e) => updateSettings({ baseUrl: e.target.value })} />
        </label>
      )}

      <div className="lbl">
        <span>
          API key {!preset.needsKey && <span className="muted">(optional)</span>}
          {preset.keyUrl && (
            <a className="link small key-link" href={preset.keyUrl} target="_blank" rel="noopener noreferrer">
              Get a key
            </a>
          )}
        </span>
        {hasKey ? (
          <div className="key-row">
            <span className="key-set">Key set{isKeyRemembered(preset.id) ? " (remembered on this device)" : " (this tab only)"}</span>
            <button
              className="btn small"
              onClick={() => {
                clearKey(preset.id);
                keyChanged();
                setMsg("Key removed from this browser.");
              }}
            >
              Remove
            </button>
          </div>
        ) : (
          <form
            className="key-row"
            onSubmit={(e) => {
              e.preventDefault();
              if (key.trim()) saveKey();
            }}
          >
            <input className="input mono" type="password" autoComplete="off" spellCheck={false} placeholder="Paste your key" value={key} onChange={(e) => setKeyText(e.target.value)} aria-label="API key" />
            <button className="btn small" type="submit" disabled={!key.trim()}>
              Save
            </button>
          </form>
        )}
        {!hasKey && (
          <label className="check">
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> Remember on this device
          </label>
        )}
      </div>

      <label className="lbl">
        <span>
          Model
          <button className="link small key-link" type="button" onClick={loadModels} disabled={loading || (preset.needsKey && !hasKey) || (preset.kind === "openai" && !settings.baseUrl.trim())}>
            {loading ? "Loading…" : "Load models"}
          </button>
        </span>
        <input className="input mono" list="ai-models" value={settings.model} spellCheck={false} placeholder="Model name" onChange={(e) => updateSettings({ model: e.target.value })} />
        <datalist id="ai-models">
          {suggestions.map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
      </label>

      {preset.kind === "anthropic" && (
        <label className="lbl">
          Effort
          <select className="input" value={settings.effort} onChange={(e) => updateSettings({ effort: e.target.value as Effort })}>
            <option value="low">Low: faster, cheaper</option>
            <option value="medium">Medium</option>
            <option value="high">High: more careful designs</option>
          </select>
        </label>
      )}

      {msg && <p className="small muted">{msg}</p>}

      <div className="privacy-note small">
        <b>Your key stays in this browser.</b> It is sent only to {preset.kind === "anthropic" ? "Anthropic" : settings.baseUrl ? hostOf(settings.baseUrl) : "the provider"}, straight from this page. OpenCircuits' servers never receive it, and it's not saved with your circuits or share links. Your messages and the circuit on the board are sent to that provider, and usage is billed to your account there.
        {preset.kind === "anthropic" && " If Claude declines a request, it is retried once on a fallback model (server-side fallback)."}
      </div>

      <button className="btn primary settings-done" onClick={onDone} disabled={!!problem} title={problem ?? ""}>
        {problem ?? "Done"}
      </button>
    </div>
  );
}

function hostOf(u: string) {
  try {
    return new URL(u).host;
  } catch {
    return u;
  }
}

// ---------- tiny, safe markdown (no HTML injection: builds React nodes) ----------

function inline(s: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`|_[^_]+_|\*[^*]+\*)/g;
  let last = 0;
  let k = 0;
  for (const m of s.matchAll(re)) {
    if (m.index! > last) out.push(s.slice(last, m.index));
    const t = m[0];
    if (t.startsWith("**")) out.push(<b key={k++}>{t.slice(2, -2)}</b>);
    else if (t.startsWith("`")) out.push(<code key={k++}>{t.slice(1, -1)}</code>);
    else out.push(<em key={k++}>{t.slice(1, -1)}</em>);
    last = m.index! + t.length;
  }
  if (last < s.length) out.push(s.slice(last));
  return out;
}

export function Markdown({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  const lines = text.split("\n");
  let i = 0;
  let k = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.startsWith("```")) {
      const code: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith("```")) code.push(lines[i++]);
      i++;
      blocks.push(<pre key={k++}>{code.join("\n")}</pre>);
    } else if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
      const ordered = /^\s*\d+\./.test(line);
      const items: string[] = [];
      while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*([-*]|\d+\.)\s+/, ""));
      const L = ordered ? "ol" : "ul";
      blocks.push(
        <L key={k++}>
          {items.map((t, j) => (
            <li key={j}>{inline(t)}</li>
          ))}
        </L>,
      );
    } else if (/^#{1,4}\s/.test(line)) {
      blocks.push(<p key={k++} className="md-h">{inline(line.replace(/^#+\s/, ""))}</p>);
      i++;
    } else if (!line.trim()) i++;
    else {
      const para: string[] = [];
      while (i < lines.length && lines[i].trim() && !/^(\s*([-*]|\d+\.)\s+|```|#{1,4}\s)/.test(lines[i])) para.push(lines[i++]);
      blocks.push(
        <p key={k++}>
          {para.map((p, j) => (
            <Fragment key={j}>
              {j > 0 && <br />}
              {inline(p)}
            </Fragment>
          ))}
        </p>,
      );
    }
  }
  return <div className="md">{blocks}</div>;
}
