/**
 * Counts boards that never reach an account, for the owner's dashboard (worker/admin.ts).
 *
 *   POST /api/board-counts   { place: "guest" | "browser" | "drive", n?, earlier? }
 *
 * Needs no account. Only a total per day and place is kept: no address, no id, nothing about the board.
 * The browser says what it made (src/io/boardCount.ts), so the numbers are an indication, not a proof.
 */
import { PLACES, MAX_COUNT, type Place } from "../src/io/boardPlaces";
import { fail, readJson, type DB } from "./circuits";

export async function handleBoardCount(req: Request, db: DB, origin: string, now = Date.now): Promise<Response> {
  if (req.method !== "POST") return fail(405, "Method not allowed.");
  // browsers always name the page's origin on a POST
  if (req.headers.get("origin") !== origin) return fail(403, "Forbidden.");
  const d = await readJson(req, 1024);
  if (d instanceof Response) return d;
  const n = d.n ?? 1;
  if (!PLACES.includes(d.place as Place) || typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > MAX_COUNT) return fail(400, "Not a count.");
  const day = d.earlier === true ? "" : new Date(now()).toISOString().slice(0, 10);
  await db.prepare(`insert into board_counts (day, place, n) values (?, ?, ?) on conflict (day, place) do update set n = n + excluded.n`).bind(day, d.place, n).run();
  return new Response(null, { status: 204 });
}
