/**
 * Makes the 60-second feature video (1920×1080, 30 fps): the real app, narrated, with music.
 *
 *   demo-features-story.mjs   what it shows and says: edit this one
 *   demo-features-record.mjs  films the scenes in the app
 *   demo-features-voice.mjs   the narrator, a speech model on this machine (its first lines say how to set it up)
 *   demo-features.json        what the app had when the video was last made
 *
 *   node scripts/demo-features.mjs [url] [out.mp4]
 *     (defaults: http://localhost:5179/app, docs/mackdin-60s.mp4; start `pnpm dev --port 5179` first; needs ffmpeg)
 *   node scripts/demo-features.mjs --check
 *     says what the app has gained since the video was made, and fails if that is anything (needs nothing running)
 *
 *   DEMO_DIR=/some/folder keeps the pictures there; SKIP_FILMING=1 then edits them again without filming, and
 *   ONLY=120,300 stops after putting those frames together, to look at.
 *
 * The music is computed below, note by note, so there is nothing to license. Cuts fall on the beat.
 */
import { chromium } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runnerImport } from "vite";
import { story } from "./demo-features-story.mjs";

const ROOT = new URL("..", import.meta.url).pathname;
const MADE = new URL("./demo-features.json", import.meta.url).pathname;
const git = (...args) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim();

/** What the app has today, read from its own lists. */
async function readFacts() {
  const load = async (path) => (await runnerImport(path, { root: ROOT, configFile: false, logLevel: "error" })).module;
  const { EXAMPLES } = await load("/src/io/examples.ts");
  const { PARTS } = await load("/src/parts/library.ts");
  return { examples: EXAMPLES.map((e) => e.id), types: PARTS.map((p) => p.type), parts: PARTS.length };
}
const facts = await readFacts();

if (process.argv.includes("--check")) {
  const made = JSON.parse(readFileSync(MADE, "utf8"));
  const gained = (now, then) => now.filter((x) => !then.includes(x));
  const [examples, types] = [gained(facts.examples, made.examples), gained(facts.types, made.types)];
  const commits = git("log", "--no-merges", "--format=%s", `${made.commit}..HEAD`).split("\n").filter((s) => /^feat\b/.test(s));
  if (!examples.length && !types.length && !commits.length) console.log(`The video is up to date (made ${made.at.slice(0, 10)}).`);
  else {
    console.log(`Since the video was made (${made.at.slice(0, 10)}), the app has gained:`);
    if (examples.length) console.log(`\n${examples.length} examples: ${examples.join(", ")}`);
    if (types.length) console.log(`\n${types.length} parts: ${types.join(", ")}`);
    if (commits.length) console.log(`\n${commits.length} features:\n${commits.map((s) => `  ${s}`).join("\n")}`);
    console.log("\nMaking it again updates its numbers and its wall of examples. A new scene goes in scripts/demo-features-story.mjs.");
    process.exitCode = 1;
  }
  process.exit();
}

const url = process.argv[2] ?? "http://localhost:5179/app";
const out = process.argv[3] ?? join(ROOT, "docs/mackdin-60s.mp4");
const FPS = 30;
const FRAMES = 60 * FPS;
const { speak, VOICE_RATE } = await import("./demo-features-voice.mjs");
const { record } = await import("./demo-features-record.mjs");

// ---- the plan: when each scene starts, and when each word is said ----
const PLAN = story(facts);
let next = 0;
for (const c of PLAN) next = (c.start = next) + c.frames;
if (next !== FRAMES) throw new Error(`the scenes add up to ${next} frames, not ${FRAMES}`);
const LINES = PLAN.flatMap((c) => c.lines.map(([at, say, show]) => ({ at: c.start + at, say, show: show ?? say, scene: c })));
(await speak(LINES.map((l) => l.say))).forEach((audio, i) => {
  const l = LINES[i];
  l.audio = audio;
  l.len = (audio.length / VOICE_RATE) * FPS;
  if (i && LINES[i - 1].at + LINES[i - 1].len > l.at) throw new Error(`“${LINES[i - 1].say}” is still being said when “${l.say}” starts: ${Math.ceil(LINES[i - 1].at + LINES[i - 1].len - l.at)} frames too long`);
});
for (const l of LINES) {
  // words come up as they are said, going by their length
  let accent = false;
  const words = l.show.split(" ").filter(Boolean).map((w) => {
    const on = accent || w.startsWith("*");
    accent = on && !w.replace(/^\*/, "").includes("*");
    return { t: w.replaceAll("*", ""), on };
  });
  const total = words.reduce((n, w) => n + w.t.length + 1, 0);
  let before = 0;
  for (const w of words) {
    w.at = l.at + (before / total) * l.len * 0.94;
    before += w.t.length + 1;
  }
  l.words = words;
}

const dir = process.env.DEMO_DIR ?? mkdtempSync(join(tmpdir(), "mackdin-demo-"));
const wanted = { wall: facts.examples.length };
for (const c of PLAN) if (c.film) wanted[c.film] = c.frames;
// these go on in the grid
for (const g of PLAN.filter((c) => c.kind === "grid")) for (const id of g.of) wanted[id] = PLAN.find((c) => c.id === id).frames + g.frames;
if (!process.env.SKIP_FILMING) await record(url, dir, wanted);
const track = (name) => JSON.parse(readFileSync(join(dir, name, "track.json"), "utf8"));
for (const c of PLAN) if (c.film) c.track = track(c.film);
const WALL = track("wall");

// ---- the stage ----
writeFileSync(
  join(dir, "stage.html"),
  `<!doctype html><meta charset="utf-8"><style>
  * { box-sizing: border-box; margin: 0 }
  body { width: 1920px; height: 1080px; overflow: hidden; background: #04201d; color: #fff; font-family: Inter, system-ui, -apple-system, sans-serif }
  .fill { position: absolute; inset: 0 }
  #light { background: radial-gradient(900px 620px at 50% 44%, #12665c 0%, #0a3f39 45%, transparent 78%) }
  #floorbox, #wins { perspective: 1700px; perspective-origin: 50% 42% }
  #floor { position: absolute; left: -1400px; top: 620px; width: 4720px; height: 2600px; transform-origin: 50% 0; background-image: radial-gradient(circle, #2dd4bf 2.6px, transparent 3.2px); background-size: 74px 74px;
    -webkit-mask-image: linear-gradient(#0000 0%, #000 22%, #000 60%, #0000 100%) }
  #wallbox { perspective: 1500px; perspective-origin: 50% 50% }
  #wall { position: absolute; left: 960px; top: 540px; transform-style: preserve-3d }
  .tile { position: absolute; width: 460px; height: 276px; margin: -138px 0 0 -230px; border-radius: 14px; object-fit: cover; background: #11151b; box-shadow: 0 0 0 2px rgba(94, 234, 212, .4); backface-visibility: hidden }
  .win { position: absolute; left: 240px; top: 50px; width: 1440px; height: 810px; border-radius: 16px; overflow: hidden; background: #fbfcfd; box-shadow: 0 0 0 2px rgba(94, 234, 212, .35), 0 50px 110px rgba(0, 12, 10, .65) }
  .win img { position: absolute; left: 0; top: 0; width: 1440px; height: 810px; transform-origin: 0 0 }
  .win > div, .win > svg { position: absolute; left: 0; top: 0 }
  .ring { border: 5px solid #0f766e; border-radius: 50%; transform: translate(-50%, -50%) }
  .file { width: 330px; padding: 16px 20px; border-radius: 12px; background: #fff; color: #0f172a; box-shadow: 0 0 0 2px #0f766e, 0 16px 36px rgba(15, 23, 42, .3); font: 600 21px Inter, system-ui, sans-serif }
  #title { position: absolute; text-shadow: 0 4px 34px rgba(4, 32, 29, .95), 0 0 12px rgba(4, 32, 29, .8); font-weight: 750; letter-spacing: -.03em; line-height: 1.06 }
  #title span { display: inline-block; white-space: pre }
  #title .on { color: #5eead4 }
  #shade { background: linear-gradient(transparent 70%, #04201d 88%) }
  #flash { background: #ffb347 }
  #logo { position: absolute; left: 860px; top: 190px; width: 200px; height: 200px }
  .end { position: absolute; left: 0; right: 0; text-align: center }
  #name { top: 420px; font-size: 170px; font-weight: 780; letter-spacing: -.045em; line-height: 1 }
  #site { top: 800px }
  #site b { display: inline-block; padding: 20px 52px; border-radius: 18px; background: #5eead4; color: #042f2e; font-size: 54px; font-weight: 750; letter-spacing: -.02em }
  </style>
  <svg width="0" height="0" style="position:absolute">${[0, 1, 2, 3].map((i) => `<filter id="blur${i}" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="0 0"/></filter>`).join("")}</svg>
  <div id="light" class="fill"></div>
  <div id="floorbox" class="fill"><div id="floor"></div></div>
  <div id="wallbox" class="fill"><div id="wall">${WALL.map((_, i) => `<img class="tile" src="wall/${i}.jpg">`).join("")}</div></div>
  <div id="wins" class="fill">${[0, 1, 2, 3].map((i) => `<div class="win" id="w${i}"><img><svg class="part" width="170" height="57" viewBox="-37 -12 75 25" fill="none" stroke="#0f766e" stroke-width="2.4"><path d="M-30 0h12l3-7 6 14 6-14 6 14 6-14 6 14 3-7h12"/></svg><div class="file">inverting-amplifier<br><span style="color:#0f766e">.kicad_sch</span></div><div class="ring"></div><svg class="ptr" width="50" height="50" viewBox="0 0 24 24" style="filter:drop-shadow(0 3px 5px rgba(0,0,0,.35))"><path d="M3 2l7.5 18 2.6-7.2L20.5 10z" fill="#fff" stroke="#0f172a" stroke-width="1.5" stroke-linejoin="round"/></svg></div>`).join("")}</div>
  <div id="shade" class="fill"></div>
  <div id="flash" class="fill"></div>
  <div id="endcard" class="fill"><svg id="logo" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#0f766e"/><path id="pulse" pathLength="1" d="M4 16h6l2-6 4 12 4-12 2 6h6" fill="none" stroke="#fff" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/></svg>
    <div id="name" class="end">MackDin</div><div id="site" class="end"><b>mackdin.com</b></div></div>
  <div id="title"></div>
  <script>
  const $ = (id) => document.getElementById(id);
  const css = (el, s) => Object.assign(el.style, s);
  const tiles = [...document.querySelectorAll(".tile")];
  window.ready = () => Promise.all(tiles.map((t) => t.decode()));
  window.draw = async (s) => {
    css(document.body, { transform: "translate(" + s.shake[0] + "px," + s.shake[1] + "px)" });
    css($("light"), { opacity: s.light });
    css($("floor"), { transform: "rotateX(70deg)", backgroundPosition: s.floor[0] + "px " + s.floor[1] + "px", opacity: s.floor[2] });
    css($("wallbox"), { display: s.wall ? "" : "none", opacity: s.wall?.opacity ?? 0 });
    if (s.wall) {
      $("wall").style.transform = s.wall.camera;
      s.wall.tiles.forEach((t, i) => css(tiles[i], { transform: t[0], opacity: t[1] }));
    }
    for (let i = 0; i < 4; i++) {
      const w = s.wins[i], el = $("w" + i), [img, part, file, ring, ptr] = el.children;
      css(el, { display: w ? "" : "none" });
      if (!w) continue;
      if (img.getAttribute("src") !== w.src) { img.src = w.src; await img.decode(); }
      img.style.transform = "translate(" + w.at[0] + "px," + w.at[1] + "px) scale(" + w.at[2] + ")";
      const blur = w.blur[0] > 0.6 || w.blur[1] > 0.6;
      if (blur) $("blur" + i).firstChild.setAttribute("stdDeviation", w.blur.join(" "));
      css(el, { transform: w.transform, opacity: w.opacity, zIndex: w.z, filter: blur ? "url(#blur" + i + ")" : "none" });
      const p = w.ptr;
      const to = (dx, dy) => (p ? "translate(" + (p.x + dx) + "px," + (p.y + dy) + "px)" : "");
      css(ptr, { display: p ? "" : "none", transform: to(-6, -4) });
      css(part, { display: p && w.ghost === "resistor" ? "" : "none", transform: to(-85, -28) });
      css(file, { display: p && w.ghost === "file" ? "" : "none", transform: to(14, 18) + " rotate(-3deg)" });
      const size = 20 + (p?.press ?? 0) * 90 + "px";
      css(ring, { display: p?.press ? "" : "none", left: (p?.x ?? 0) + "px", top: (p?.y ?? 0) + "px", width: size, height: size, opacity: 1 - (p?.press ?? 0) });
    }
    css($("flash"), { opacity: s.flash });
    css($("shade"), { opacity: s.shade });
    const t = $("title");
    css(t, { ...s.title.css, opacity: s.title.opacity });
    t.replaceChildren(...s.title.words.map((w) => {
      const el = document.createElement("span");
      el.textContent = w.t + " ";
      el.className = w.on ? "on" : "";
      css(el, { opacity: w.u, transform: "translateY(" + (1 - w.u2) * 46 + "px) scale(" + (0.82 + 0.18 * w.u2) + ")" });
      return el;
    }));
    const e = s.end;
    css($("endcard"), { display: e ? "" : "none" });
    if (e) {
      css($("logo"), { opacity: Math.min(1, e.logo * 2), transform: "scale(" + (0.4 + 0.6 * e.logo) + ") rotate(" + (1 - e.logo) * -24 + "deg)" });
      css($("pulse"), { strokeDasharray: e.pulse + " 2" });
      for (const id of ["name", "site"]) css($(id), { opacity: Math.min(1, e[id]), transform: "translateY(" + (1 - e[id]) * 40 + "px) scale(" + (id === "site" ? e.beat : 1) + ")" });
    }
  };
  </script>`,
);

const share = (f, a, b) => Math.min(1, Math.max(0, (f - a) / (b - a)));
const inOut = (u) => (u < 0.5 ? 4 * u ** 3 : 1 - (-2 * u + 2) ** 3 / 2);
const outCubic = (u) => 1 - (1 - u) ** 3;
const outExpo = (u) => (u >= 1 ? 1 : 1 - 2 ** (-9 * u));
const outBack = (u) => 1 + 2.4 * (u - 1) ** 3 + 1.4 * (u - 1) ** 2;
const mix = (a, b, u) => a + (b - a) * u;
const W = 1440 / 1280;
const MOVE = 16; // frames a scene takes to come in

/** The footage of a scene at one of its frames, with the camera and the pointer. */
function shot(c, f, cam = c.cam) {
  f = Math.min(f, c.track.length - 1);
  const i = cam.findLastIndex(([a]) => a <= f);
  const [fa, ...a] = cam[i];
  const [fb, ...b] = cam[i + 1] ?? cam[i];
  const u = fb > fa ? inOut(share(f, fa, fb)) : 0;
  const [cx, cy, k] = a.map((v, j) => mix(v, b[j], u));
  // the edge of the page never shows
  const x = Math.min(0, Math.max(1440 * (1 - k), 720 - cx * W * k));
  const y = Math.min(0, Math.max(810 * (1 - k), 405 - cy * W * k));
  const p = c.track[f];
  return {
    src: `${c.film}/${String(f).padStart(4, "0")}.jpg`,
    at: [x, y, k],
    ptr: p && { x: x + p.x * W * k, y: y + p.y * W * k, press: p.press },
    ghost: c.ghost && f >= c.ghost.from && f <= c.ghost.to ? c.ghost.what : null,
  };
}

const pose = ({ x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, k = 1 }) => `translate3d(${x}px, ${y}px, ${z}px) rotateX(${rx}deg) rotateY(${ry}deg) rotateZ(${rz}deg) scale(${k})`;

/** A scene's window as it stands: it comes in tilted, and settles into a slow sway. */
function stand(c, local) {
  const settle = 1 - outCubic(share(local, 0, 46));
  const p = { ry: c.tilt[0] * settle + 1.6 * Math.sin(local / 38), rx: c.tilt[1] * settle + 0.8 * Math.cos(local / 47), z: 0 };
  // the words stand on its left
  return c.side ? { ...p, x: 300, y: 85, k: 0.8, ry: p.ry * 0.5 - 9 } : p;
}

function windows(f) {
  const i = PLAN.findLastIndex((c) => c.start <= f);
  const c = PLAN[i];
  const local = f - c.start;
  const wins = [];
  const u = share(local, 0, MOVE);
  const e = outExpo(u);
  const speed = local < MOVE ? 2 ** (-9 * u) : 0; // how fast it moves, for the blur
  const before = PLAN[i - 1];
  const how = c.enter;
  // the scene before leaves the way this one came
  if (before?.film && u < 1 && how !== "through") {
    const p = stand(before, before.frames + local);
    let opacity = 1;
    if (how === "left") p.x = (p.x ?? 0) - 2300 * e;
    if (how === "right") p.x = (p.x ?? 0) + 2300 * e;
    if (how === "up") p.y = (p.y ?? 0) - 1300 * e;
    if (how === "zoom") (p.z = 1100 * e), (opacity = 1 - outCubic(share(local, 0, 9)));
    if (!how) (p.z = -1400 * e), (opacity = 1 - e);
    wins.push({ ...shot(before, before.frames - 1), transform: pose(p), opacity, z: how === "zoom" ? 3 : 1, blur: how === "up" ? [0, 46 * speed] : how === "zoom" || !how ? [9 * speed, 9 * speed] : [60 * speed, 0] });
  }
  if (c.film) {
    const p = stand(c, local);
    let opacity = 1;
    let blur = [0, 0];
    if (how === "left") (p.x = (p.x ?? 0) + 2300 * (1 - e)), (blur = [60 * speed, 0]);
    if (how === "right") (p.x = (p.x ?? 0) - 2300 * (1 - e)), (blur = [60 * speed, 0]);
    if (how === "up") (p.y = (p.y ?? 0) + 1300 * (1 - e)), (blur = [0, 46 * speed]);
    if (how === "zoom") (p.z = -1600 * (1 - e)), (opacity = outCubic(share(local, 0, 7)));
    if (how === "fly") {
      const v = outBack(share(local, 0, 24));
      Object.assign(p, { z: -2600 * (1 - v), rx: p.rx + 50 * (1 - v), ry: p.ry - 40 * (1 - v) });
      opacity = share(local, 0, 5);
    }
    if (how === "through") opacity = share(local, 0, 8);
    wins.push({ ...shot(c, local), transform: pose(p), opacity, z: 2, blur });
  }
  if (c.kind === "grid")
    c.of.forEach((id, n) => {
      const s = PLAN.find((x) => x.id === id);
      const v = outBack(share(local, n * 3, n * 3 + 18));
      const [sx, sy] = [n % 2 ? 1 : -1, n < 2 ? -1 : 1];
      const cam = [[0, ...s.cam.at(-1).slice(1)]];
      wins.push({ ...shot(s, s.frames + local, cam), transform: pose({ x: sx * mix(1500, 372, v), y: sy * mix(900, 208, v), z: -60, ry: -sx * mix(50, 7, v), rx: sy * 4 + Math.sin(local / 30), k: 0.485 }), opacity: 1, z: 2, blur: [0, 0] });
    });
  return wins.slice(-4);
}

const COLS = 8;
const spot = (i) => ({ x: ((i % COLS) - (COLS - 1) / 2) * 520, y: (Math.floor(i / COLS) - (Math.ceil(WALL.length / COLS) - 1) / 2) * 330 });
// for the opening: the same places every time
const rand = (i, n) => {
  const v = Math.sin(i * 127.1 + n * 311.7) * 43758.5453;
  return v - Math.floor(v);
};

/** The examples: flying loose at the start, a wall near the end, and behind the last words. */
function wall(f) {
  const c = PLAN.findLast((x) => x.start <= f);
  const local = f - c.start;
  if (c.kind === "hook" || (c.id === "draw" && local < 6)) {
    const g = share(f, 84, c.kind === "hook" ? 121 : 121) ** 3; // drawn together into the tab
    const tiles = WALL.map((_, i) => {
      const a = rand(i, 1) * Math.PI * 2 + f * 0.004;
      const r = 620 + rand(i, 2) * 1500;
      const z = -2400 + rand(i, 3) * 2500 + f * 7;
      const s = 1 - g;
      return [`translate3d(${Math.cos(a) * r * s}px, ${Math.sin(a) * r * 0.62 * s}px, ${mix(z, -2400, g)}px) rotateX(${(rand(i, 4) - 0.5) * 70 + f * 0.25}deg) rotateY(${(rand(i, 5) - 0.5) * 90 * s + f * 0.2}deg)`, Math.min(1, share(f, -6, 10) * (0.2 + 0.8 * share(z, -2400, -700))) * (1 - share(z, 350, 700))];
    });
    return { opacity: 0.8 * (1 - share(f, 116, 126)), camera: "", tiles };
  }
  if (c.kind === "wall" || (c.id === "house" && local < 9)) {
    const at = c.kind === "wall" ? local : local + PLAN.find((x) => x.kind === "wall").frames;
    const len = PLAN.find((x) => x.kind === "wall").frames;
    const home = spot(WALL.indexOf(PLAN.find((x) => x.kind === "wall").into));
    const g = share(at, len - 26, len + 4) ** 2.4; // into the house
    const drift = outCubic(share(at, 0, len));
    const cam = { x: mix(mix(500, -120, drift), home.x, g), y: mix(mix(-120, 60, drift), home.y, g), z: mix(mix(-1900, -1150, drift), 1010, g), ry: mix(mix(26, -9, drift), 0, g), rx: mix(5, 0, g) };
    const tiles = WALL.map((_, i) => {
      const { x, y } = spot(i);
      const v = outBack(share(at, (i % COLS) * 1.6 + Math.floor(i / COLS), (i % COLS) * 1.6 + Math.floor(i / COLS) + 16));
      return [`translate3d(${x}px, ${y}px, ${(1 - v) * -1500}px) rotateY(${(1 - v) * 80}deg)`, Math.min(1, Math.max(0, v))];
    });
    return { opacity: c.kind === "wall" ? 1 : 1 - share(local, 2, 9), camera: `translateZ(${cam.z}px) rotateX(${cam.rx}deg) rotateY(${cam.ry}deg) translate3d(${-cam.x}px, ${-cam.y}px, 0)`, tiles };
  }
  if (c.kind === "end") {
    const tiles = WALL.map((_, i) => {
      const { x, y } = spot(i);
      return [`translate3d(${x}px, ${y}px, 0)`, 1];
    });
    return { opacity: 0.13 * share(local, 6, 40), camera: `translateZ(-900px) rotateX(18deg) rotateY(${-16 + local * 0.05}deg) rotateZ(5deg) translate3d(${-local * 1.6}px, 0, 0)`, tiles };
  }
  return null;
}

const SHOWN = LINES.filter((l) => l.show);
function title(f) {
  const i = SHOWN.findLastIndex((l) => l.at - 3 <= f);
  const l = SHOWN[i];
  const c = PLAN.findLast((x) => x.start <= f);
  if (!l || (l.scene !== c && f > c.start + 1)) return { words: [], opacity: 0, css: {} };
  const after = Math.min(SHOWN[i + 1]?.at - 3 || FRAMES, c.kind === "end" ? FRAMES : l.scene.start + l.scene.frames);
  const big = { left: "150px", top: "300px", width: "1620px", textAlign: "center", fontSize: "150px" };
  const side = { left: "80px", top: "430px", width: "600px", textAlign: "left", fontSize: "138px" };
  const low = { left: "0px", top: "922px", width: "1920px", textAlign: "center", fontSize: "82px" };
  const end = { left: "0px", top: "640px", width: "1920px", textAlign: "center", fontSize: "70px" };
  return {
    css: { hook: big, end }[l.scene.kind] ?? (l.scene.side ? side : low),
    opacity: after === FRAMES ? 1 : 1 - share(f, after - 5, after),
    words: l.words.map((w) => ({ t: w.t, on: w.on, u: share(f, w.at - 3, w.at + 3), u2: outBack(share(f, w.at - 3, w.at + 9)) })),
  };
}

function state(f) {
  const c = PLAN.findLast((x) => x.start <= f);
  const local = f - c.start;
  const s = { wins: windows(f), wall: wall(f), title: title(f), shake: [0, 0], flash: 0, shade: c.kind === "wall" ? 1 : c.id === "house" ? 1 - share(local, 0, 9) : 0 };
  // every cut pushes the floor along with it
  const push = PLAN.reduce((v, x) => (x.start > f ? v : [v[0] + ({ left: -900, right: 900 }[x.enter] ?? 0) * outExpo(share(f, x.start, x.start + MOVE + 10)), v[1] + (x.enter === "up" ? -700 : x.enter === "zoom" ? 500 : 0) * outExpo(share(f, x.start, x.start + MOVE + 10))]), [0, 0]);
  s.floor = [push[0], push[1] + f * 2.2, 0.55];
  s.light = 0.8 + 0.2 * Math.exp(-(f % 15) / 5); // with the beat
  if (c.shake !== undefined) {
    const k = local < c.shake ? 0 : Math.exp(-(local - c.shake) / 5);
    s.shake = [18 * k * Math.sin(local * 2.7), 13 * k * Math.cos(local * 3.3)];
    s.flash = 0.38 * k ** 1.6;
  }
  if (c.kind === "end")
    s.end = { logo: outBack(share(local, 2, 20)), pulse: inOut(share(local, 8, 34)), name: outCubic(share(local, 8, 24)), site: outBack(share(local, 58, 76)), beat: 1 + 0.035 * Math.exp(-(local % 15) / 4) };
  return s;
}

const only = process.env.ONLY?.split(",").map(Number);
const cut = join(dir, "cut");
rmSync(cut, { recursive: true, force: true });
mkdirSync(cut);
const todo = only ?? Array.from({ length: FRAMES }, (_, f) => f);
const PAGES = 6;
const browser = await chromium.launch();
await Promise.all(
  Array.from({ length: PAGES }, async (_, n) => {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    page.on("pageerror", (e) => console.error("stage error:", e.message));
    await page.goto(`file://${join(dir, "stage.html")}`);
    await page.evaluate(() => ready());
    for (let i = n; i < todo.length; i += PAGES) {
      await page.evaluate((s) => draw(s), state(todo[i]));
      await page.screenshot({ path: join(cut, `${String(todo[i]).padStart(4, "0")}.jpg`), type: "jpeg", quality: 97 });
    }
  }),
);
await browser.close();
console.log("pictures put together");
if (only) process.exit();

// ---- the sound ----
const RATE = 48000;
const bus = () => [new Float32Array(60 * RATE), new Float32Array(60 * RATE)];
const music = bus();
const effects = bus();
const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);
/** Adds a sound: `wave(t)` for `len` seconds from `at`; `pan` from -1 to 1, or a function of time. */
function add(to, at, len, gain, pan, wave) {
  const from = Math.round(at * RATE);
  for (let i = 0; i < len * RATE; i++) {
    if (from + i < 0) continue;
    if (from + i >= to[0].length) break;
    const v = gain * wave(i / RATE);
    const p = typeof pan === "function" ? pan(i / RATE) : pan;
    to[0][from + i] += v * Math.sqrt((1 - p) / 2);
    to[1][from + i] += v * Math.sqrt((1 + p) / 2);
  }
}
const sine = (f, t) => Math.sin(2 * Math.PI * f * t);
let seed = 7;
const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
/** Noise through a band-pass whose middle moves with time. */
const wind = (freq, q) => {
  let [low, band] = [0, 0];
  return (t) => {
    const k = 2 * Math.sin((Math.PI * Math.min(9000, freq(t))) / RATE);
    low += k * band;
    band += k * (noise() - low - band / q);
    return band;
  };
};
const pluck = (at, note, gain, pan) => {
  const f = hz(note);
  for (const [d, g] of [[0, 1], [0.375, 0.34], [0.75, 0.12]])
    add(music, at + d, 0.8, gain * g, d === 0.375 ? -pan : pan, (t) => Math.min(1, t / 0.003) * Math.exp(-t * 7) * (sine(f, t) + 0.4 * sine(2 * f, t) * Math.exp(-t * 7) + 0.18 * sine(3 * f, t) * Math.exp(-t * 14)));
};
const kick = (at, gain = 0.5) => add(music, at, 0.34, gain, 0, (t) => Math.min(1, t / 0.002) * Math.exp(-t * 12) * Math.sin(2 * Math.PI * (46 * t + 5.5 * (1 - Math.exp(-t * 30)))));
const clap = (at) => {
  const w = wind(() => 1700, 1.4);
  add(music, at, 0.2, 0.2, 0.1, (t) => w(t) * (Math.exp(-t * 26) + (t < 0.024 ? 0.6 * Math.exp(-((t * 1000) % 12) / 3) : 0)));
};
const hat = (at, gain) => {
  const w = wind(() => 8800, 1);
  add(music, at, 0.07, gain, 0.3, (t) => w(t) * Math.exp(-t * 65));
};
const sec = (f) => f / FPS;
const DROP = sec(PLAN[1].start);
const LULL = sec(PLAN.find((c) => c.kind === "wall").start); // the beat rests, then the end lands
const LAST = sec(PLAN.at(-1).start);
// two seconds a chord: Am, F, C, G
const CHORDS = [[45, 60, 64, 69, 72], [41, 60, 65, 69, 72], [48, 60, 64, 67, 76], [43, 59, 62, 67, 74]];
for (let bar = 0; bar < 30; bar++) {
  const at = bar * 2;
  const [bass, ...notes] = at >= LAST ? CHORDS[2] : CHORDS[bar % 4];
  for (const n of notes)
    for (const off of [0.996, 1, 1.004]) {
      const f = hz(n - 12) * off;
      // a soft saw, that opens and closes with the beat
      add(music, at, 2.2, 0.017, (off - 1) * 180, (t) => {
        const pump = at + t < DROP || at + t >= LAST ? 1 : 0.35 + 0.65 * Math.min(1, ((at + t) % 0.5) / 0.3);
        return Math.min(1, t / 0.2) * Math.min(1, (2.2 - t) / 0.2) * pump * (sine(f, t) + 0.5 * sine(2 * f, t) + 0.3 * sine(3 * f, t) + 0.16 * sine(4 * f, t));
      });
    }
  for (let q = 0; q < 16; q++) {
    const t = at + q * 0.125;
    if (t >= LAST + 0.1) break;
    const beat = t >= DROP && t < LULL;
    if (q % 2 === 0 || (beat && [3, 11, 14].includes(q))) pluck(t, notes[[0, 2, 1, 3, 2, 3, 1, 0][(q >> 1) % 8]] + (bar % 4 > 1 && q % 8 === 6 ? 12 : 0), beat ? 0.075 : 0.05, q % 4 ? 0.5 : -0.5);
    if (!beat) continue;
    if (q % 4 === 0) kick(t);
    if (q % 8 === 4) clap(t);
    if (q % 4 === 2) hat(t, 0.09);
    else if (q % 2) hat(t, 0.03);
    if (q % 4 !== 0) add(music, t, 0.13, 0.17, 0, (u) => Math.min(1, u / 0.008) * Math.min(1, (0.13 - u) / 0.03) * (sine(hz(bass), u) + 0.45 * sine(2 * hz(bass), u) + 0.2 * sine(3 * hz(bass), u)));
  }
}
const boom = (at, gain) => {
  add(effects, at, 1.6, gain, 0, (t) => Math.min(1, t / 0.003) * Math.exp(-t * 3.2) * Math.sin(2 * Math.PI * (34 * t + 7 * (1 - Math.exp(-t * 14)))));
  const w = wind((t) => 5000 * Math.exp(-t * 3) + 300, 0.8);
  add(effects, at, 1.2, gain * 0.35, 0, (t) => w(t) * Math.exp(-t * 4.5));
};
const rise = (to, len, gain) => {
  const w = wind((t) => 300 + 5200 * (t / len) ** 2, 2.2);
  add(effects, to - len, len, gain, (t) => 0.5 * Math.sin(t * 9), (t) => w(t) * (t / len) ** 2.2);
};
rise(DROP, 1.7, 0.4);
boom(DROP, 0.6);
rise(LAST, 1.3, 0.34);
boom(LAST, 0.6);
for (const c of PLAN) {
  if (["left", "right", "up", "zoom"].includes(c.enter)) {
    const w = wind((t) => 500 + 3200 * Math.exp(-(((t - 0.16) / 0.11) ** 2)), 1.6);
    const way = { left: -1, right: 1 }[c.enter] ?? 0;
    add(effects, sec(c.start) - 0.12, 0.55, 0.26, (t) => way * Math.min(0.9, Math.max(-0.9, (t - 0.18) * 4)), (t) => w(t) * Math.exp(-(((t - 0.17) / 0.12) ** 2)));
  }
  if (c.shake !== undefined) {
    const w = wind((t) => 4200 * Math.exp(-t * 6) + 500, 3);
    add(effects, sec(c.start + c.shake), 0.6, 0.4, 0, (t) => w(t) * Math.exp(-t * 9) + 0.35 * Math.sign(sine(95, t)) * noise() * Math.exp(-t * 13));
    boom(sec(c.start + c.shake), 0.32);
  }
  c.track?.slice(0, c.frames).forEach((p, f) => {
    if (p?.press && !(c.track[f - 1]?.press < p.press)) add(effects, sec(c.start + f), 0.05, 0.2, 0, (t) => Math.exp(-t * 170) * (sine(1900, t) + 0.6 * noise()));
  });
}
// the narrator, at an even level from line to line, and the music stepping back for them
const voice = new Float32Array(60 * RATE);
for (const l of LINES) {
  const loud = l.audio.filter((v) => Math.abs(v) > 0.02);
  const gain = 0.15 / Math.sqrt(loud.reduce((n, v) => n + v * v, 0) / loud.length);
  const from = Math.round(sec(l.at) * RATE);
  for (let i = 0; i < l.audio.length * (RATE / VOICE_RATE); i++) {
    const x = (i * VOICE_RATE) / RATE;
    const k = Math.floor(x);
    if (from + i < voice.length) voice[from + i] = Math.tanh(gain * mix(l.audio[k], l.audio[k + 1] ?? 0, x - k) * 1.2);
  }
}
const duck = new Float32Array(60 * RATE).fill(1);
for (const l of LINES) {
  const [a, b] = [sec(l.at), sec(l.at + l.len)];
  for (let i = Math.max(0, Math.round((a - 0.15) * RATE)); i < Math.min(duck.length, (b + 0.3) * RATE); i++) duck[i] = Math.min(duck[i], 1 - 0.58 * share(i / RATE, a - 0.15, a) * (1 - share(i / RATE, b, b + 0.3)));
}
const pcm = Buffer.alloc(voice.length * 4);
for (let i = 0; i < voice.length; i++) {
  const t = i / RATE;
  const fade = Math.min(1, t / 0.03, (60 - t) / 1.4);
  for (const ch of [0, 1]) pcm.writeInt16LE(Math.round(Math.tanh(music[ch][i] * 0.75 * duck[i] + effects[ch][i] * 0.6 * mix(1, duck[i], 0.6) + voice[i] * 0.95) * fade * 31000), i * 4 + ch * 2);
}
writeFileSync(join(dir, "sound.pcm"), pcm);
writeFileSync(join(dir, "voice.f32"), Buffer.from(voice.buffer));

execFileSync(
  "ffmpeg",
  ["-y", "-loglevel", "error", "-framerate", String(FPS), "-i", join(cut, "%04d.jpg"), "-f", "s16le", "-ar", String(RATE), "-ac", "2", "-i", join(dir, "sound.pcm"), "-af", "loudnorm=I=-15:TP=-1.5:LRA=9", "-ar", "48000", "-c:a", "aac", "-b:a", "192k", "-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-c:v", "libx264", "-crf", "19", "-preset", "medium", "-movflags", "+faststart", "-t", "60", out],
  { stdio: "inherit" },
);
if (!process.env.DEMO_DIR) rmSync(dir, { recursive: true });
// only the video that is kept counts for --check
if (out === join(ROOT, "docs/mackdin-60s.mp4") || !existsSync(MADE)) writeFileSync(MADE, `${JSON.stringify({ at: git("log", "-1", "--format=%cI"), commit: git("rev-parse", "HEAD"), ...facts }, null, 1)}\n`);
console.log(`wrote ${out}`);
