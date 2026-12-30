/** Addresses that don't lead anywhere: what to say, since the editor opens either way. */
import { EXAMPLES } from "./examples";
import { LESSONS } from "../lessons/lessons";
import { knownType } from "../parts/library";
import { fromShareHash } from "./persist";
import { circuitRoute } from "./circuitId";
import { shareRoute } from "./shares";

const PAGES = /^\/(app|admin)?\/?$/;

/** The part whose details an address opens (#/parts/resistor, or one of your own: #/parts/user:…). */
export const partLink = (hash: string): string | undefined => /^#\/parts\/((?:user:)?[\w-]+)/.exec(hash)?.[1];

/** Why an address can't show what it asks for, or null when nothing is wrong with it. */
export function brokenLink(at: { pathname: string; search: string; hash: string }): string | null {
  if (/[#&]c=/.test(at.hash) && !fromShareHash(at.hash)) return "This link's circuit can't be read. Part of the link may be missing: copy it again, whole.";
  const part = partLink(at.hash);
  if (part && !knownType(part)) return part.startsWith("user:") ? "That component isn't in this browser. Open a circuit that uses it, or import it." : `There's no part called “${part}”. Press / to search the parts.`;
  const q = new URLSearchParams(at.search);
  const example = q.get("example");
  if (example !== null && !EXAMPLES.some((e) => e.id === example)) return "That example doesn't exist. Choose Examples to see them all.";
  const lesson = q.get("lesson");
  if (lesson !== null && !LESSONS.some((l) => l.id === lesson)) return "That lesson doesn't exist. Choose Examples, then Lessons, to see them all.";
  if (/^\/c\//.test(at.pathname) ? circuitRoute(at.pathname) : /^\/[se]\//.test(at.pathname) ? shareRoute(at.pathname) : PAGES.test(at.pathname)) return null;
  return "There's no page at that address, so this is the editor.";
}
