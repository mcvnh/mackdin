import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { autoDescription, embedCode, embedUrl, shareRoute, shortUrl } from "../src/io/shares";
import { sharePage } from "../worker/sharePage";
import { EXAMPLES } from "../src/io/examples";

describe("short share links", () => {
  it("reads /s/<id> and /e/<id> routes, and nothing else", () => {
    expect(shareRoute("/s/ab3dEf9h")).toEqual({ mode: "open", id: "ab3dEf9h" });
    expect(shareRoute("/e/ab3dEf9h/")).toEqual({ mode: "embed", id: "ab3dEf9h" });
    for (const p of ["/", "/s/short", "/s/ab3dEf9h/x", "/x/ab3dEf9h", "/s/../../etc"]) expect(shareRoute(p), p).toBeNull();
  });

  it("builds short URLs and safe embed code", () => {
    expect(shortUrl("ab3dEf9h", "https://oc.test")).toBe("https://oc.test/s/ab3dEf9h");
    expect(embedUrl("ab3dEf9h", "https://oc.test")).toBe("https://oc.test/e/ab3dEf9h");
    const code = embedCode("ab3dEf9h", `"><script>alert(1)</script>`, "https://oc.test");
    expect(code).toMatch(/^<iframe src="https:\/\/oc\.test\/e\/ab3dEf9h" title="&quot;>&lt;script>/);
    expect(code).not.toContain("<script>");
  });
});

describe("share pages: link previews", () => {
  const html = readFileSync("index.html", "utf8");
  const meta = { id: "ab3dEf9h", title: `RC "filter" <b>`, description: "", image: true, listed: false };

  it("puts the link's title, description and picture in the page, escaped", () => {
    const out = sharePage(html, meta, "https://oc.test", "open");
    expect(out).toContain(`<title>RC &quot;filter&quot; &lt;b&gt; · OpenCircuits</title>`);
    expect(out).toContain(`<meta property="og:title" content="RC &quot;filter&quot; &lt;b&gt;" />`);
    expect(out).toContain(`<meta property="og:image" content="https://oc.test/api/shares/ab3dEf9h/image" />`);
    expect(out).toContain(`<meta name="twitter:card" content="summary_large_image" />`);
    expect(out).toContain(`<link rel="canonical" href="https://oc.test/s/ab3dEf9h" />`);
    // no description written: a default one, in both description tags
    expect(out.match(/content="“RC &quot;filter&quot; &lt;b&gt;”: a circuit you can open/g)).toHaveLength(2);
    expect(out).not.toContain("<b>");
    // the app still loads
    expect(out).toContain(`<div id="root"></div>`);
    expect(out.match(/<title>/g)).toHaveLength(1);
  });

  it("keeps links out of search results unless the owner chose to list them", () => {
    expect(sharePage(html, meta, "https://oc.test", "open")).toContain(`<meta name="robots" content="noindex" />`);
    expect(sharePage(html, { ...meta, listed: true }, "https://oc.test", "open")).toContain(`<meta name="robots" content="index, follow" />`);
    expect(sharePage(html, { ...meta, listed: true }, "https://oc.test", "embed")).toContain(`content="noindex"`);
    const gone = sharePage(html, null, "https://oc.test", "open");
    expect(gone).toContain(`content="noindex"`);
    expect(gone).not.toContain("og:title");
  });

  it("without a picture, uses a small card and no image tag", () => {
    const out = sharePage(html, { ...meta, image: false, description: "My notes" }, "https://oc.test", "open");
    expect(out).not.toContain("og:image");
    expect(out).toContain(`<meta name="twitter:card" content="summary" />`);
    expect(out).toContain(`<meta property="og:description" content="My notes" />`);
  });

  it("writes a description from what's in the circuit", () => {
    const c = EXAMPLES[0].build();
    const d = autoDescription(c);
    expect(d.startsWith(`${c.title}: a circuit with `)).toBe(true);
    expect(d).toMatch(/resistor/);
    expect(d).not.toMatch(/ground/);
  });
});

describe("link preview text from notes", () => {
  it("uses the notes' first paragraph, cut at a word to fit", async () => {
    const { EXAMPLES } = await import("../src/io/examples");
    const c = EXAMPLES.find((e) => e.id === "ecm")!.build();
    const d = autoDescription(c);
    expect(d).toMatch(/^An engine control module/);
    expect(d).not.toMatch(/Power:/);
    expect(d.length).toBeLessThanOrEqual(300);
    const long = autoDescription({ ...c, notes: "word ".repeat(100) });
    expect(long.length).toBeLessThanOrEqual(300);
    expect(long.endsWith("word…")).toBe(true);
  });
});
