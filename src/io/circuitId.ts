/**
 * A circuit's own address, /c/<id>. The browser picks the id when a circuit is made, so the address
 * exists at once; the same id names the circuit in the account once it syncs. Shared by the app and
 * the Worker.
 */
const ALPHABET = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no look-alikes (l 1 I O 0 o)
const LEN = 10;

/** New ids are 10 letters and digits; circuits saved to accounts before addresses existed have UUIDs. */
export const CIRCUIT_ID = /^[\w-]{6,64}$/;

export function newCircuitId(): string {
  // 256 isn't a multiple of 56: skip the few top values so every letter is equally likely
  const out: string[] = [];
  while (out.length < LEN) {
    for (const b of crypto.getRandomValues(new Uint8Array(LEN * 2))) {
      if (b < 224 && out.length < LEN) out.push(ALPHABET[b % ALPHABET.length]);
    }
  }
  return out.join("");
}

export const circuitPath = (id: string) => `/c/${id}`;

/** The circuit address in the page's path, if it is one. */
export function circuitRoute(pathname: string): string | null {
  const m = /^\/c\/([\w-]+)\/?$/.exec(pathname);
  return m && CIRCUIT_ID.test(m[1]) ? m[1] : null;
}
