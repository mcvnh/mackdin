/**
 * The commands behind `pnpm blog` (scripts/blog.mjs), used by the blog-writer and blog-reviewer agents.
 *
 *   pnpm blog                           every post: status, and what it still lacks
 *   pnpm blog check <slug>              one post, with its hash; fails if it breaks a rule
 *   pnpm blog circuits <slug>           circuits.ts → circuits/*.json, simulated, with the numbers it gives
 *   pnpm blog simulate <slug>           the same numbers from the saved files; writes nothing
 *   pnpm blog images <slug> [name…]     photographs the circuits for the pictures post.md uses, and the cover
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { circuitBounds } from "../src/editor/hit";
import { FORMAT, fromShareHash, parseCircuit, shareUrl } from "../src/io/persist";
import { generateNetlist } from "../src/model/netlist";
import type { Circuit } from "../src/model/types";
import { eng } from "../src/model/units";
import { magDb, unitOf } from "../src/results/data";
import { acMeasures, tranMeasures } from "../src/results/measurements";
import { runNetlist } from "../src/sim/engine";
import { BLOG_DIR, frontMatter, gate, readPost, readPosts } from "./blog-site.ts";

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

function check(slug: string): boolean {
  const p = readPost(slug, undefined, readPosts().map((x) => x.slug));
  console.log(`${slug}: ${p.published ? "published" : "draft"}, ${p.level}, ${p.minutes} min, version ${p.hash}`);
  for (const x of p.problems) console.log(`  problem: ${x}`);
  const g = gate(p);
  for (const x of g) console.log(`  to publish: ${x}`);
  return !p.problems.length && !(p.published && g.length);
}

export async function main([command, slug, ...rest]: string[]): Promise<boolean> {
  // the app's store expects a browser's storage
  const mem = new Map<string, string>();
  Object.assign(globalThis, {
    window: globalThis,
    localStorage: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => mem.set(k, v), removeItem: (k: string) => mem.delete(k) },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  });
  if (!command) {
    const posts = readPosts();
    if (!posts.length) console.log("No posts yet.");
    return posts.map((p) => check(p.slug)).every(Boolean);
  }
  const run = { check, circuits, simulate: simulateSaved, images: (s: string) => images(s, rest) }[command];
  if (!run || !slug) throw new Error("Usage: pnpm blog [check | circuits | simulate | images] <slug>");
  if (!/^[a-z0-9-]+$/.test(slug) || !existsSync(join(BLOG_DIR, slug))) throw new Error(`blog/${slug} doesn't exist`);
  return run(slug);
}
