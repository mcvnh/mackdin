import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { autoDescription, embedCode, embedUrl, isShareId, openUrl, shareRoute, shortUrl } from "../src/io/shares";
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
    // starting with a layout
    expect(embedCode("ab3dEf9h", "x", "https://oc.test", "breadboard")).toContain('src="https://oc.test/e/ab3dEf9h?view=breadboard"');
    expect(embedUrl("ab3dEf9h", "https://oc.test", "schematic")).not.toContain("?");
  });
});

describe("share pages: link previews", () => {
  const html = readFileSync("index.html", "utf8");
  const meta = { id: "ab3dEf9h", title: `RC "filter" <b>`, description: "", image: true, listed: false };

  it("puts the link's title, description and picture in the page, escaped", () => {
    const home = html.replace("<!-- home -->", "<!-- home --><h1>Build a circuit.</h1>");
    expect(home).not.toBe(html);
    const out = sharePage(home, meta, "https://oc.test", "open");
    // the home page's text is not this page's
    expect(out).not.toContain("Build a circuit.");
    expect(out).toContain('<div id="root"></div>');
    expect(out).toContain(`<title>RC &quot;filter&quot; &lt;b&gt; · MackDin</title>`);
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
    // the home page's own preview tags are replaced, not repeated
    for (const tag of ["og:title", "og:image\"", "twitter:card", "rel=\"canonical\""]) expect(out.split(tag), tag).toHaveLength(2);
    expect(out).not.toContain("og-image.png");
    expect(out).not.toContain("ld+json");
  });

  it("takes $ patterns in a title or description as plain text", () => {
    const nasty = "$' $` $& $$ $1";
    const out = sharePage(html, { ...meta, title: nasty, description: nasty }, "https://oc.test", "open");
    const shown = "$' $` $&amp; $$ $1";
    expect(out).toContain(`<title>${shown} · MackDin</title>`);
    expect(out).toContain(`<meta name="description" content="${shown}" />`);
    expect(out).toContain(`<meta property="og:title" content="${shown}" />`);
    expect(out.match(/<\/html>/g)).toHaveLength(1);
  });

  it("keeps links out of search results unless the owner chose to list them", () => {
    expect(sharePage(html, meta, "https://oc.test", "open")).toContain(`<meta name="robots" content="noindex" />`);
    expect(sharePage(html, { ...meta, listed: true }, "https://oc.test", "open")).toContain(`<meta name="robots" content="index, follow" />`);
    expect(sharePage(html, { ...meta, listed: true }, "https://oc.test", "embed")).toContain(`content="noindex"`);
    const gone = sharePage(html, null, "https://oc.test", "open");
    expect(gone).toContain(`content="noindex"`);
    expect(gone).not.toContain("og:title");
    // a board that isn't shared doesn't preview as the home page either
    expect(sharePage(html, null, "https://oc.test", "open", "circuit")).not.toMatch(/og:|canonical/);
  });

  it("a shared circuit's page points at its own address and picture; one not shared isn't called missing", () => {
    const out = sharePage(html, { ...meta, id: "abcdEFGH23" }, "https://oc.test", "open", "circuit");
    expect(out).toContain(`<link rel="canonical" href="https://oc.test/c/abcdEFGH23" />`);
    expect(out).toContain(`<meta property="og:image" content="https://oc.test/api/circuits/abcdEFGH23/image" />`);
    const own = sharePage(html, null, "https://oc.test", "open", "circuit");
    expect(own).not.toContain("not found");
    expect(own).toContain(`content="noindex"`);
  });

  it("tells share links and circuit addresses apart at /e/", () => {
    expect(shareRoute("/e/ab3dEf9h")).toEqual({ mode: "embed", id: "ab3dEf9h" });
    expect(shareRoute("/e/abcdEFGH23")).toEqual({ mode: "embed", id: "abcdEFGH23" });
    expect(isShareId("ab3dEf9h")).toBe(true);
    expect(isShareId("abcdEFGH23")).toBe(false);
    // only share links open at /s/
    expect(shareRoute("/s/abcdEFGH23")).toBeNull();
    expect(openUrl("abcdEFGH23", "https://oc.test")).toBe("https://oc.test/c/abcdEFGH23");
    expect(openUrl("ab3dEf9h", "https://oc.test")).toBe("https://oc.test/s/ab3dEf9h");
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
