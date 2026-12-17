import { describe, expect, it } from "vitest";
import { embedCode, embedUrl, shareRoute, shortUrl } from "../src/io/shares";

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
