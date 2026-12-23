/**
 * The commands behind `pnpm blog` (scripts/blog.mjs), used by the blog-writer and blog-reviewer agents.
 *
 *   pnpm blog                           every post on this computer, and what it still lacks
 *   pnpm blog check <slug>              one post, with its hash; fails if it breaks a rule
 *   pnpm blog circuits <slug>           circuits.ts → circuits/*.json, simulated, with the numbers it gives
 *   pnpm blog simulate <slug>           the same numbers from the saved files; writes nothing
 *   pnpm blog images <slug> [name…]     photographs the circuits for the pictures post.md uses, and the cover
 *
 * These work on the site's database (D1) and pictures (R2) through wrangler. On their own they use the
 * local copies that `pnpm dev:api` serves; with --remote, the live site, with your Cloudflare sign-in:
 *
 *   pnpm blog live [--remote]           the published posts
 *   pnpm blog publish <slug> [--remote] an approved post goes live, or replaces its live version
 *   pnpm blog pull <slug> [--remote]    a published post back into blog/, to change it
 *   pnpm blog unpublish <slug> [--remote] hides a post; publishing it again, or the dashboard, shows it
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { circuitBounds } from "../src/editor/hit";
import { FORMAT, fromShareHash, parseCircuit, shareUrl } from "../src/io/persist";
import { generateNetlist } from "../src/model/netlist";
import type { Circuit } from "../src/model/types";
import { eng } from "../src/model/units";
import { magDb, unitOf } from "../src/results/data";
import { acMeasures, tranMeasures } from "../src/results/measurements";
import { runNetlist } from "../src/sim/engine";
import { assetsPath } from "../worker/blogPages.ts";
import { BLOG_DIR, filesIn, frontMatter, gate, readPost, readPosts } from "./blog-site.ts";
import { publishSql, quote } from "./blog-sql.ts";

const hashFor = (c: Circuit) => new URL(shareUrl(c, "https://x/")).hash;

/** One circuit's results in words. Returns false if it doesn't simulate. */
async function simulate(name: string, c: Circuit): Promise<boolean> {
  const { vectorLabels, isInternal } = await import("../src/sim/runner");
  const nl = generateNetlist(c, { analysis: "main", saveCurrents: true });
  const r = nl.errors.length ? null : await runNetlist(nl.text);
  console.log(`\n${name}: ${c.title} (${c.analysis.kind})`);
  for (const w of [...nl.warnings, ...(r?.warnings ?? [])]) console.log(`  warning: ${w}`);
  for (const e of [...nl.errors, ...(r?.errors ?? [])]) console.log(`  ERROR: ${e}`);
  if (!r?.ok || r.errors.length) return false;
  if (r.convergence) console.log(`  warning: ${r.convergence}`);
  const labels = vectorLabels(nl, c);
  for (const v of r.vectors) {
    const label = labels[v.name] ?? v.name;
    if (!labels[v.name] && isInternal(v.name)) continue;
    const unit = unitOf(v);
    const said =
      r.kind === "op"
        ? eng(v.re[0], unit, 4)
        : r.kind === "ac"
          ? acMeasures(r.x!.re, magDb(v)).map((m) => m.join(" ")).join(", ")
          : r.kind === "tran"
            ? tranMeasures(r.x!.re, v.re, unit).map((m) => m.join(" ")).join(", ")
            : `${eng(v.re[0], unit, 4)} to ${eng(v.re.at(-1)!, unit, 4)}`;
    console.log(`  ${label.padEnd(16)} ${said || "-"}`);
  }
  return !r.stoppedAt;
}

async function circuits(slug: string): Promise<boolean> {
  const dir = join(BLOG_DIR, slug);
  const { runnerImport } = await import("vite");
  const { module } = await runnerImport<{ circuits?: Record<string, () => Circuit> }>(join(dir, "circuits.ts"), { configFile: false, logLevel: "error" });
  if (!module.circuits) throw new Error("circuits.ts must export `circuits`: { name: () => Circuit }");
  rmSync(join(dir, "circuits"), { recursive: true, force: true });
  mkdirSync(join(dir, "circuits"));
  let ok = true;
  for (const [name, build] of Object.entries(module.circuits)) {
    if (!/^[\w-]+$/.test(name)) throw new Error(`${name}: use letters, digits and hyphens`);
    // through a link and back: ids become p0, p1, …, so building again changes nothing in the file
    const c = fromShareHash(hashFor(build()))!;
    writeFileSync(join(dir, "circuits", `${name}.json`), `${JSON.stringify({ format: FORMAT, link: hashFor(c), circuit: c }, null, 1)}\n`);
    ok = (await simulate(name, c)) && ok;
  }
  return ok;
}

const saved = (slug: string, name: string) => parseCircuit(JSON.parse(readFileSync(join(BLOG_DIR, slug, "circuits", `${name}.json`), "utf8")));

async function simulateSaved(slug: string): Promise<boolean> {
  let ok = true;
  for (const f of readdirSync(join(BLOG_DIR, slug, "circuits"))) ok = (await simulate(f.replace(/\.json$/, ""), saved(slug, f.replace(/\.json$/, "")))) && ok;
  return ok;
}

const htmlEsc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const card = (title: string, level: string, logo: string, shot: string) => `<!doctype html><html><head><style>
  * { box-sizing: border-box; margin: 0; }
  body { width: 1200px; height: 630px; overflow: hidden; position: relative; font-family: Inter, -apple-system, "Segoe UI", system-ui, sans-serif; color: #16191f; background: #eef4f3; }
  .text { position: absolute; left: 60px; top: 56px; bottom: 56px; width: 470px; display: flex; flex-direction: column; }
  .brand { display: flex; align-items: center; gap: 12px; font-size: 26px; font-weight: 800; letter-spacing: -0.02em; }
  .brand svg { width: 42px; height: 42px; }
  h1 { margin: auto 0; font-size: ${title.length > 55 ? 44 : 54}px; line-height: 1.1; font-weight: 800; letter-spacing: -0.03em; text-wrap: balance; }
  .level { align-self: flex-start; padding: 8px 20px; border-radius: 999px; background: #0f766e; color: #fff; font-size: 21px; font-weight: 700; text-transform: capitalize; }
  .shot { position: absolute; left: 570px; top: 56px; width: 574px; height: 518px; border-radius: 18px; border: 1px solid #d5dedd; background: #fbfcfd; overflow: hidden; }
  .shot img { width: 100%; height: 100%; object-fit: contain; }
</style></head><body><div class="text"><div class="brand">${logo}<span>MackDin</span></div><h1>${htmlEsc(title)}</h1><div class="level">${level}</div></div>
<div class="shot"><img src="data:image/png;base64,${shot}"></div></body></html>`;

/**
 * `images/<circuit>-schematic.png` and `images/<circuit>-results.png` for each one post.md uses, and
 * cover.png from the first circuit to run (or `cover_circuit` in the front matter). Other pictures are left alone.
 */
async function images(slug: string, only: string[]): Promise<boolean> {
  const dir = join(BLOG_DIR, slug);
  const source = readFileSync(join(dir, "post.md"), "utf8");
  const { meta } = frontMatter(source);
  const names = [...source.matchAll(/\(circuits\/([\w-]+)\.json/g)].map((m) => m[1]);
  const wanted = new Set([...[...source.matchAll(/\(images\/([\w-]+-(?:schematic|results))\.png/g)].map((m) => m[1]), ...names.map((n) => `${n}-schematic`), "cover"]);
  const take = [...wanted].filter((n) => !only.length || only.includes(n));
  for (const n of only) if (!wanted.has(n)) throw new Error(`${n}: post.md doesn't use it. It uses ${[...wanted].join(", ")}`);

  const { createServer } = await import("vite");
  const { chromium } = await import("@playwright/test");
  const server = await createServer({ server: { port: 0 }, logLevel: "error" });
  await server.listen();
  const origin = server.resolvedUrls!.local[0];
  const browser = await chromium.launch();
  /** The circuit in the embed view, simulated; `size` is of its drawing area. */
  const open = async (name: string, size: { width: number; height: number }) => {
    const c = saved(slug, name);
    const page = await browser.newPage({ viewport: { width: size.width, height: size.height + 76 }, deviceScaleFactor: 2, colorScheme: "light" });
    page.setDefaultTimeout(60_000);
    await page.goto(`${origin}e/link${hashFor(c)}`);
    await page.locator("g.part").first().waitFor();
    // the results of a run, or the live operating point
    await page.locator(".bottom .pill").filter({ hasText: "Done" }).waitFor();
    return { page, c };
  };
  const schematic = async (name: string, size?: { width: number; height: number }) => {
    const b = circuitBounds(saved(slug, name))!;
    const { page } = await open(name, size ?? { width: 760, height: Math.round(Math.min(560, Math.max(300, (700 * (b.y2 - b.y1 + 60)) / (b.x2 - b.x1 + 60)))) });
    if (await page.getByTitle("Collapse panel").isVisible()) await page.getByTitle("Collapse panel").click();
    await page.getByRole("button", { name: "Fit to view" }).first().click();
    await page.mouse.move(0, 0);
    await page.waitForTimeout(600);
    const shot = await page.locator(".stage").screenshot({ animations: "disabled" });
    await page.close();
    return shot;
  };
  try {
    mkdirSync(join(dir, "images"), { recursive: true });
    for (const n of take) {
      if (n === "cover") {
        const from = meta.cover_circuit || names[0];
        if (!from) throw new Error("cover: post.md has no circuit to photograph");
        const shot = (await schematic(from, { width: 574, height: 518 })).toString("base64");
        const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
        await page.setContent(card(meta.title ?? slug, meta.level ?? "", readFileSync(new URL("../public/favicon.svg", import.meta.url), "utf8").replace(/<\?xml[^>]*>/, ""), shot));
        await page.screenshot({ path: join(dir, "cover.png") });
        await page.close();
      } else if (n.endsWith("-schematic")) writeFileSync(join(dir, "images", `${n}.png`), await schematic(n.slice(0, -"-schematic".length)));
      else {
        const name = n.slice(0, -"-results".length);
        const { page, c } = await open(name, { width: 760, height: 600 });
        if (c.analysis.kind === "op") throw new Error(`${n}: an operating point has no plot. Its values are on the schematic`);
        await page.mouse.move(0, 0);
        await page.waitForTimeout(800);
        await page.locator(".bottom").screenshot({ path: join(dir, "images", `${n}.png`), animations: "disabled" });
        await page.close();
      }
      console.log(`wrote ${n}.png`);
    }
  } finally {
    await browser.close();
    await server.close();
  }
  return true;
}

/** Rules a folder can break that need the app's own code to find. */
function circuitProblems(slug: string): string[] {
  return readPost(slug).circuits.flatMap((name) => {
    const file = join(BLOG_DIR, slug, "circuits", `${name}.json`);
    if (!existsSync(file)) return [];
    const raw = JSON.parse(readFileSync(file, "utf8"));
    const c = parseCircuit(raw);
    // unknown parts are dropped without a message when a circuit is opened
    if (c.parts.length !== raw.circuit.parts.length) return [`circuits/${name}.json: has a part MackDin doesn't know`];
    return raw.link === hashFor(c) ? [] : [`circuits/${name}.json: its link is of another circuit. Run pnpm blog circuits ${slug}`];
  });
}

function check(slug: string): boolean {
  const p = readPost(slug);
  const problems = [...p.problems, ...circuitProblems(slug)];
  console.log(`${slug}: ${p.level}, ${p.minutes} min, version ${p.version}${p.date ? `, dated ${p.date}` : ""}`);
  for (const x of problems) console.log(`  problem: ${x}`);
  for (const x of gate(p)) console.log(`  to publish: ${x}`);
  return !problems.length;
}

const ROOT = join(import.meta.dirname, "..");
const BUCKET = /"SHARE_IMAGES",\s*"bucket_name":\s*"([^"]+)"/.exec(readFileSync(join(ROOT, "wrangler.jsonc"), "utf8"))![1];
function wrangler(...args: string[]): string {
  try {
    return execFileSync(join(ROOT, "node_modules/.bin/wrangler"), args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 });
  } catch (e) {
    const { stdout, stderr } = e as { stdout?: string; stderr?: string };
    throw new Error(`wrangler ${args.slice(0, 3).join(" ")} failed:\n${`${stderr ?? ""}${stdout ?? ""}`.trim() || (e as Error).message}`);
  }
}
type Where = "--local" | "--remote";
const rows = <T>(where: Where, sql: string): T[] => JSON.parse(wrangler("d1", "execute", "DB", where, "--json", "--command", sql))[0].results;

async function publish(slug: string, where: Where): Promise<boolean> {
  let p = readPost(slug);
  const live = rows<{ slug: string }>(where, "select slug from blog_posts where hidden = 0").map((r) => r.slug);
  const why = [...p.problems, ...circuitProblems(slug), ...gate(p), ...p.linksTo.filter((l) => l !== slug && !live.includes(l)).map((l) => `links to /blog/${l}, which isn't published`)];
  if (why.length) throw new Error(`${slug} can't be published:\n${why.map((w) => `  ${w}`).join("\n")}`);
  if (!(await simulateSaved(slug))) throw new Error(`${slug} can't be published: a circuit doesn't simulate`);
  if (!p.date) {
    // the day it is here, not in UTC; the date isn't part of the reviewed version
    const today = new Date().toLocaleDateString("sv-SE");
    const md = join(p.dir, "post.md");
    writeFileSync(md, readFileSync(md, "utf8").replace(/^---\r?\n/, (m) => `${m}date: ${today}\n`));
    p = readPost(slug);
  }
  // pictures first: their addresses are new, so nothing changes for readers until the post itself does
  for (const name of filesIn(p.dir).filter((f) => f.endsWith(".png"))) {
    wrangler("r2", "object", "put", `${BUCKET}/${assetsPath(p)}/${name}`, "--file", join(p.dir, name), "--content-type", "image/png", where);
    console.log(`stored ${name}`);
  }
  const sql = join(mkdtempSync(join(tmpdir(), "blog-")), "post.sql");
  writeFileSync(sql, publishSql(p, Object.fromEntries(filesIn(p.dir).map((f) => [f, f.endsWith(".png") ? null : readFileSync(join(p.dir, f), "utf8")]))));
  wrangler("d1", "execute", "DB", where, "--yes", "--file", sql);
  console.log(`published ${slug} ${where === "--remote" ? "on the live site" : "in the local database"}, version ${p.version}. Pages are kept for up to 5 minutes`);
  return true;
}

function pull(slug: string, where: Where): boolean {
  const dir = join(BLOG_DIR, slug);
  if (existsSync(dir)) throw new Error(`blog/${slug} is already here. Move it away first if you want the published one`);
  const files = rows<{ name: string; version: string; content: string | null }>(where, `select name, version, content from blog_files where slug = ${quote(slug)}`);
  if (!files.length) throw new Error(`${slug} was never published there`);
  for (const f of files) {
    if (!/^(?:[\w-]+\/)?[\w-]+\.\w+$/.test(f.name)) throw new Error(`${f.name}: not a file of a post`);
    mkdirSync(dirname(join(dir, f.name)), { recursive: true });
    if (f.content !== null) writeFileSync(join(dir, f.name), f.content);
    else wrangler("r2", "object", "get", `${BUCKET}/${assetsPath({ slug, version: f.version })}/${f.name}`, "--file", join(dir, f.name), where);
  }
  return check(slug);
}

function unpublish(slug: string, where: Where): boolean {
  if (!rows<{ slug: string }>(where, `update blog_posts set hidden = 1 where slug = ${quote(slug)} and hidden = 0 returning slug`).length) throw new Error(`${slug} isn't published there`);
  console.log(`took down ${slug}. Copies are kept for up to 5 minutes`);
  return true;
}

function live(where: Where): boolean {
  const posts = rows<{ slug: string; date: string; level: string; title: string; version: string; hidden: number }>(where, "select slug, date, level, title, version, hidden from blog_posts order by date desc, slug");
  for (const p of posts) console.log(`${p.date}  ${p.slug}  ${p.level}  "${p.title}"  version ${p.version}${p.hidden ? "  HIDDEN" : ""}`);
  if (!posts.length) console.log("Nothing published.");
  return true;
}

export async function main(args: string[]): Promise<boolean> {
  // the app's store expects a browser's storage
  const mem = new Map<string, string>();
  Object.assign(globalThis, {
    window: globalThis,
    localStorage: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => mem.set(k, v), removeItem: (k: string) => mem.delete(k) },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  });
  const where: Where = args.includes("--remote") ? "--remote" : "--local";
  const [command, slug, ...rest] = args.filter((a) => a !== "--remote" && a !== "--local");
  if (!command) {
    const posts = readPosts();
    if (!posts.length) console.log("No posts in blog/. `pnpm blog live --remote` lists the published ones.");
    return posts.map((p) => check(p.slug)).every(Boolean);
  }
  if (command === "live") return live(where);
  const here = { check, circuits, simulate: simulateSaved, images: (s: string) => images(s, rest), publish: (s: string) => publish(s, where) }[command];
  const there = { pull, unpublish }[command];
  if ((!here && !there) || !slug) throw new Error("Usage: pnpm blog [check | circuits | simulate | images | publish | pull | unpublish] <slug>, or pnpm blog live");
  if (!/^[a-z0-9-]+$/.test(slug)) throw new Error(`${slug}: not a post's name`);
  if (there) return there(slug, where);
  if (!existsSync(join(BLOG_DIR, slug))) throw new Error(`blog/${slug} doesn't exist`);
  return here!(slug);
}
