/**
 * Keeps docs/ in step with the code:
 * - docs/reference/{parts,examples,shortcuts}.md are generated here from the part library, the
 *   examples and the shortcut list. After changing those, run `pnpm test tests/docs.test.ts -u`.
 * - links between pages, and to files in the repository, must lead somewhere.
 * - the sample circuit file and netlists in the docs must open and simulate.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { EXAMPLE_GROUPS, EXAMPLE_INFO } from "../src/io/exampleInfo";
import { EXAMPLES } from "../src/io/examples";
import { parseCircuit } from "../src/io/persist";
import { generateNetlist } from "../src/model/netlist";
import { CATEGORIES, PARTS } from "../src/parts/library";
import type { ParamDef } from "../src/parts/types";
import { runNetlist } from "../src/sim/engine";

const ROOT = resolve(import.meta.dirname, "..");
const DOCS = join(ROOT, "docs");
const GENERATED = "<!-- Generated from the code by tests/docs.test.ts. Don't edit: run `pnpm test tests/docs.test.ts -u` instead. -->";

const cell = (s: string) => s.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/</g, "&lt;").replace(/\s*\n\s*/g, " ");
const code = (s: string) => (s === "" ? "" : `\`${s.replace(/\|/g, "\\|").replace(/\s*\n\s*/g, " ")}\``);
const row = (...cells: string[]) => `| ${cells.join(" | ")} |`;
const slug = (heading: string) =>
  heading
    .replace(/[`*]/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, "")
    .replace(/ /g, "-");

function paramRow(q: ParamDef) {
  const def = q.options?.find((o) => o.value === q.default);
  const notes = [
    q.options && `One of ${q.options.map((o) => `${code(o.value)}${o.label && o.label !== o.value ? ` (${cell(o.label)})` : ""}`).join(", ")}`,
    q.kind === "range" && `Slider, ${q.min ?? 0} to ${q.max ?? 100}`,
    q.help && cell(q.help),
  ].filter(Boolean);
  return row(cell(q.label), code(q.key), def ? code(def.value) : q.kind === "code" ? "a program that blinks GPIO 2" : code(q.default), cell(q.unit ?? ""), notes.join(". "));
}

function partsPage() {
  const out = [
    "# Parts reference",
    "",
    GENERATED,
    "",
    `All ${PARTS.length} built-in parts, by the group they are in. In the app, **i** next to a part opens the same details and the SPICE it generates, at \`/app#/parts/<type>\`.`,
    "",
    "**Type** is the part's name in [circuit files](file-format.md). **Key** is a parameter's name there. Values are written as described in [Values and expressions](values.md).",
    "",
    ...CATEGORIES.map((c) => `- [${c}](#${slug(c)}): ${PARTS.filter((d) => d.category === c).length}`),
  ];
  for (const c of CATEGORIES) {
    out.push("", `## ${c}`);
    for (const d of PARTS.filter((x) => x.category === c)) {
      const pins = d.pins.length ? ` · **Pins** ${d.pins.map((p) => code(p.name)).join(", ")}` : "";
      out.push("", `### ${d.title}`, "", cell(d.description), "", `**Type** ${code(d.type)}${pins}`);
      if (d.params.length) out.push("", row("Parameter", "Key", "Default", "Unit", "Notes"), row("---", "---", "---", "---", "---"), ...d.params.map(paramRow));
    }
  }
  return out.join("\n") + "\n";
}

function examplesPage() {
  const out = [
    "# Example circuits",
    "",
    GENERATED,
    "",
    `The ${EXAMPLES.length} circuits under **Examples** in the app. Each also opens directly at \`/app?example=<id>\`, read-only until you duplicate it.`,
  ];
  for (const g of EXAMPLE_GROUPS) {
    out.push("", `## ${g}`);
    for (const e of EXAMPLES.filter((x) => EXAMPLE_INFO[x.id].group === g)) {
      const i = EXAMPLE_INFO[e.id];
      out.push("", `### ${e.title}`, "", `**Id** ${code(e.id)}`, "", ...i.details.flatMap((p) => [cell(p), ""]), "Things to try:", "", ...i.tryIt.map((t) => `- ${cell(t)}`));
    }
  }
  return out.join("\n") + "\n";
}

const pages = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? pages(join(dir, e.name)) : e.name.endsWith(".md") ? [join(dir, e.name)] : []));
const withoutCode = (md: string) => md.replace(/^```[\s\S]*?^```/gm, "").replace(/`[^`\n]*`/g, "");
const blocks = (page: string, lang: string) => [...readFileSync(join(DOCS, page), "utf8").matchAll(new RegExp(`^\`\`\`${lang}\\n([\\s\\S]*?)^\`\`\``, "gm"))].map((m) => m[1]);

describe("generated reference pages", () => {
  // the shortcut list's module loads the store, which reads browser storage and the colour scheme
  let SHORTCUTS: (typeof import("../src/ui/shortcuts"))["SHORTCUTS"];
  beforeAll(async () => {
    Object.assign(globalThis, {
      window: globalThis,
      localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    });
    ({ SHORTCUTS } = await import("../src/ui/shortcuts"));
  });

  it("parts", () => expect(partsPage()).toMatchFileSnapshot(join(DOCS, "reference/parts.md")));
  it("examples", () => expect(examplesPage()).toMatchFileSnapshot(join(DOCS, "reference/examples.md")));
  it("shortcuts", async () => {
    const groups = [...new Set(SHORTCUTS.map((s) => s.group))];
    const out = [
      "# Keyboard and mouse shortcuts",
      "",
      GENERATED,
      "",
      "Press `?` in the editor for this list. On macOS, use `Cmd` in place of `Ctrl`.",
      ...groups.flatMap((g) => ["", `## ${g}`, "", row("Keys", "What it does"), row("---", "---"), ...SHORTCUTS.filter((s) => s.group === g).map((s) => row(cell(s.keys).replace(/ {2,}/g, " "), cell(s.what)))]),
    ];
    await expect(out.join("\n") + "\n").toMatchFileSnapshot(join(DOCS, "reference/shortcuts.md"));
  });
});

describe("links in the docs", () => {
  const anchors = (file: string) => {
    const seen = new Map<string, number>();
    return new Set(
      [...withoutCode(readFileSync(file, "utf8").replace(/`/g, "")).matchAll(/^#{1,6} (.+)$/gm)].map((m) => {
        const s = slug(m[1]);
        const n = seen.get(s) ?? 0;
        seen.set(s, n + 1);
        return n ? `${s}-${n}` : s;
      }),
    );
  };
  for (const file of [join(ROOT, "README.md"), ...pages(DOCS)])
    it(relative(ROOT, file), () => {
      const broken: string[] = [];
      for (const [, target] of withoutCode(readFileSync(file, "utf8")).matchAll(/\]\(([^)\s]+)\)/g)) {
        if (/^[a-z]+:/i.test(target)) continue;
        const [path, hash] = target.split("#");
        const to = path ? resolve(dirname(file), decodeURIComponent(path)) : file;
        if (!existsSync(to)) broken.push(target);
        else if (hash && to.endsWith(".md") && !anchors(to).has(decodeURIComponent(hash))) broken.push(target);
      }
      expect(broken).toEqual([]);
    });
});

describe("samples in the docs", () => {
  it("the circuit file opens and simulates", async () => {
    const [sample] = blocks("reference/file-format.md", "json");
    const nl = generateNetlist(parseCircuit(JSON.parse(sample)));
    expect([...nl.errors, ...nl.warnings]).toEqual([]);
    const r = await runNetlist(nl.text);
    expect(r.vectors.find((v) => v.name === "v(out)")?.re[0]).toBeCloseTo(10 / 3, 3);
  });
  it("the netlists run", async () => {
    const decks = blocks("guide/netlist.md", "spice");
    expect(decks.length).toBeGreaterThan(0);
    for (const deck of decks) expect(await runNetlist(deck)).toMatchObject({ ok: true, errors: [] });
  });
});

it("the README and the overview count the parts and examples there are", () => {
  const readme = readFileSync("README.md", "utf8");
  expect([...readme.matchAll(/(\d+) (?:built-in )?parts(?: in ten groups|, plus)/g)].map((m) => Number(m[1]))).toEqual([PARTS.length, PARTS.length]);
  expect(/There are (\d+) ready-made circuits/.exec(readme)?.[1]).toBe(String(EXAMPLES.length));
  expect(/with (\d+) built-in parts/.exec(readFileSync("docs/guide/overview.md", "utf8"))?.[1]).toBe(String(PARTS.length));
});
