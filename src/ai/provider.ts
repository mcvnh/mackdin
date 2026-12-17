/** What every AI provider offers the chat: one conversation that runs turns with the circuit tools. */
import type { ToolEnv, ToolResult } from "./tools";

export interface TurnHooks {
  signal: AbortSignal;
  /** A piece of the assistant's reply text, as it streams. */
  onText(delta: string): void;
  /** A tool call has finished. */
  onTool(name: string, input: unknown, result: ToolResult): void;
  /** Short status for the UI ("Thinking…"). */
  onStatus?(status: string): void;
}

export type TurnEnd =
  | { stop: "done" }
  | { stop: "aborted" }
  | { stop: "limit" } // too many tool rounds in one turn
  | { stop: "cut"; note: string }; // the reply was cut off or declined

export interface Conversation {
  send(text: string, env: ToolEnv, hooks: TurnHooks): Promise<TurnEnd>;
}

/** A provider error with a message fit to show the user. */
export class AiError extends Error {
  constructor(
    message: string,
    readonly kind: "auth" | "rate" | "network" | "model" | "other" = "other",
  ) {
    super(message);
  }
}

/** Tool rounds allowed in one turn before the assistant is stopped (a guard against loops and runaway cost). */
export const MAX_ROUNDS = 30;
