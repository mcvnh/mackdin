/**
 * Sharing a circuit's own address, /c/<id>: anyone with the link sees the circuit's latest saved
 * version, read-only, while its owner has sharing on. Unlike a share link (worker/shares.ts) it isn't
 * a snapshot: later saves show up in it.
 *
 *   GET  /api/circuits/:id/share   is it shared, and its link preview { shared, description, listed, image } (owner)
 *   POST /api/circuits/:id/share   turn sharing on or off { shared, description?, listed? } (owner)
 *   PUT  /api/circuits/:id/image   its preview picture, made in the browser (owner)
 *   GET  /api/circuits/:id/public  the circuit, if shared (anyone)
 *   GET  /api/circuits/:id/image   the preview picture, if shared (anyone: link previews fetch it)
 *
 * Preview pictures live in the share pictures' R2 bucket under "circuits/<id>".
 */
import { LIMITS } from "../src/io/limits";
import { CIRCUIT_ID } from "../src/io/circuitId";
import { fail, json, readJson, type DB } from "./circuits";
import { imageType, type Bucket, type ShareMeta } from "./shares";

/** How long each Cloudflare location keeps a shared circuit: edits show up for others within this. */
export const PUBLIC_MAX_AGE = 60;

export const circuitImageKey = (id: string) => `circuits/${id}`;

interface Row {
  id: string;
  title: string;
  body: string;
  updated: number;
  shared: number;
  description: string;
  listed: number;
  image: number;
}

const cleanDescription = (d: unknown) => (typeof d === "string" ? d.replace(/\s+/g, " ").trim().slice(0, LIMITS.description) : "");

const shareState = (r: Pick<Row, "shared" | "description" | "listed" | "image">) => ({ shared: !!r.shared, description: r.description, listed: !!r.listed, image: !!r.image });

/** Share settings and the preview picture: only the circuit's owner. */
export async function handleCircuitShare(req: Request, url: URL, db: DB, userId: string, images?: Bucket): Promise<Response> {
  const [id, action] = url.pathname.replace(/\/+$/, "").split("/").slice(3);
  const own = () => db.prepare(`select shared, description, listed, image from circuits where id = ? and user_id = ?`).bind(id, userId).first<Row>();

  if (action === "share") {
    if (req.method === "GET") {
      const r = await own();
      return r ? json(shareState(r)) : fail(404, "Not found.");
    }
    if (req.method === "POST") {
      const d = await readJson(req);
      if (d instanceof Response) return d;
      const r = await own();
      if (!r) return fail(404, "Not found.");
      const next = {
        shared: d.shared === true ? 1 : 0,
        description: d.description === undefined ? r.description : cleanDescription(d.description),
        listed: d.listed === undefined ? r.listed : d.listed === true ? 1 : 0,
        image: r.image,
      };
      // remembered first: from the moment anyone can have the link, the address is this account's for good
      if (next.shared) await db.prepare(`insert into shared_addresses (id, user_id) values (?, ?) on conflict (id) do nothing`).bind(id, userId).run();
      await db.prepare(`update circuits set shared = ?, description = ?, listed = ? where id = ? and user_id = ?`).bind(next.shared, next.description, next.listed, id, userId).run();
      return json(shareState(next));
    }
    return fail(405, "Method not allowed.");
  }

  if (action === "image" && req.method === "PUT") {
    if (!(await own())) return fail(404, "Not found.");
    if (!images) return fail(501, "Link previews aren't set up on this site.");
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (bytes.length > LIMITS.imageBytes) return fail(413, `The picture is over ${LIMITS.imageBytes / 1024} KB.`);
    const type = imageType(bytes);
    if (!type) return fail(400, "The picture must be a JPEG, PNG or WebP.");
    await images.put(circuitImageKey(id), bytes.buffer as ArrayBuffer, { httpMetadata: { contentType: type } });
    await db.prepare(`update circuits set image = 1 where id = ? and user_id = ?`).bind(id, userId).run();
    return new Response(null, { status: 204 });
  }
  return fail(404, "Not found.");
}

const sharedRow = (id: string, db: DB, cols: string) => (CIRCUIT_ID.test(id) ? db.prepare(`select ${cols} from circuits where id = ? and shared = 1`).bind(id).first<Row>() : Promise.resolve(null));

/** GET /api/circuits/:id/public: anyone, while it's shared. Cacheable briefly: it changes as its owner saves. */
export async function openSharedCircuit(id: string, db: DB): Promise<Response> {
  const r = await sharedRow(id, db, "id, title, body, updated");
  if (!r) return fail(404, "This circuit doesn't exist or isn't shared.");
  return new Response(JSON.stringify({ id: r.id, title: r.title, updated: r.updated, circuit: JSON.parse(r.body) }), {
    headers: { "content-type": "application/json", "cache-control": `public, max-age=${PUBLIC_MAX_AGE}` },
  });
}

/** What a shared circuit's page needs for its link preview. */
export async function sharedCircuitMeta(id: string, db: DB): Promise<ShareMeta | null> {
  const r = await sharedRow(id, db, "id, title, description, image, listed");
  return r ? { id: r.id, title: r.title, description: r.description, image: !!r.image, listed: !!r.listed } : null;
}

/** GET /api/circuits/:id/image: anyone, while it's shared. */
export async function openCircuitImage(id: string, db: DB, images?: Bucket): Promise<Response> {
  if (!images || !(await sharedRow(id, db, "id"))) return fail(404, "No picture.");
  const o = await images.get(circuitImageKey(id));
  if (!o?.body) return fail(404, "No picture.");
  return new Response(o.body, {
    headers: { "content-type": o.httpMetadata?.contentType ?? "image/jpeg", "cache-control": `public, max-age=${PUBLIC_MAX_AGE}`, "x-content-type-options": "nosniff" },
  });
}
