/**
 * AI provider settings and API keys.
 *
 * Keys live only in this browser: in sessionStorage (gone when the tab closes) unless the user ticks
 * "remember on this device", then in localStorage. They are sent only to the provider the user
 * picked, straight from the browser. They are never put in the circuit, the autosave, share links,
 * the app store, or any request to the OpenCircuits server.
 */

export type ProviderKind = "anthropic" | "openai";

export interface Preset {
  id: string;
  label: string;
  kind: ProviderKind;
  baseUrl: string;
  defaultModel: string;
  keyUrl?: string;
  needsKey: boolean;
}

export const PRESETS: Preset[] = [
  { id: "anthropic", label: "Anthropic (Claude)", kind: "anthropic", baseUrl: "https://api.anthropic.com", defaultModel: "claude-opus-5-5", keyUrl: "https://platform.claude.com/settings/keys", needsKey: true },
  { id: "openai", label: "OpenAI", kind: "openai", baseUrl: "https://api.openai.com/v1", defaultModel: "", keyUrl: "https://platform.openai.com/api-keys", needsKey: true },
  { id: "openrouter", label: "OpenRouter", kind: "openai", baseUrl: "https://openrouter.ai/api/v1", defaultModel: "", keyUrl: "https://openrouter.ai/keys", needsKey: true },
  { id: "gemini", label: "Google Gemini", kind: "openai", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", defaultModel: "", keyUrl: "https://aistudio.google.com/apikey", needsKey: true },
  { id: "ollama", label: "Ollama (on this computer)", kind: "openai", baseUrl: "http://localhost:11434/v1", defaultModel: "", needsKey: false },
  { id: "custom", label: "Other (OpenAI-compatible)", kind: "openai", baseUrl: "", defaultModel: "", needsKey: false },
];

export const presetById = (id: string) => PRESETS.find((p) => p.id === id) ?? PRESETS[0];

export type Effort = "low" | "medium" | "high";

export interface AiSettings {
  preset: string;
  baseUrl: string;
  model: string;
  effort: Effort;
}

const SETTINGS_KEY = "opencircuit:ai-settings";
const KEY_PREFIX = "opencircuit:ai-key:";

export function loadSettings(): AiSettings {
  try {
    const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "null") as Partial<AiSettings> | null;
    if (s?.preset) {
      const p = presetById(s.preset);
      return { preset: p.id, baseUrl: s.baseUrl ?? p.baseUrl, model: s.model || p.defaultModel, effort: s.effort ?? "medium" };
    }
  } catch {
    /* fall through to defaults */
  }
  const p = PRESETS[0];
  return { preset: p.id, baseUrl: p.baseUrl, model: p.defaultModel, effort: "medium" };
}

/** Settings hold no secrets (the key is stored apart, see below). */
export function saveSettings(s: AiSettings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ preset: s.preset, baseUrl: s.baseUrl, model: s.model, effort: s.effort }));
  } catch {
    /* storage full or blocked: settings just won't persist */
  }
}

const safe = <T,>(fn: () => T, fallback: T): T => {
  try {
    return fn();
  } catch {
    return fallback;
  }
};

export function getKey(preset: string): string {
  return safe(() => sessionStorage.getItem(KEY_PREFIX + preset) ?? localStorage.getItem(KEY_PREFIX + preset) ?? "", "");
}

export const isKeyRemembered = (preset: string) => safe(() => localStorage.getItem(KEY_PREFIX + preset) !== null, false);

export function setKey(preset: string, key: string, remember: boolean) {
  clearKey(preset);
  const k = key.trim();
  if (!k) return;
  safe(() => (remember ? localStorage : sessionStorage).setItem(KEY_PREFIX + preset, k), undefined);
}

export function clearKey(preset: string) {
  safe(() => {
    sessionStorage.removeItem(KEY_PREFIX + preset);
    localStorage.removeItem(KEY_PREFIX + preset);
  }, undefined);
}

/** True when a URL is on the OpenCircuits site itself: keys must never be sent there. */
export function isOwnOrigin(url: string): boolean {
  try {
    return new URL(url, location.href).origin === location.origin;
  } catch {
    return true;
  }
}
