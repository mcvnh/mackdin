import { describe, expect, it } from "vitest";
import { brokenLink } from "../src/io/links";
import { EXAMPLES } from "../src/io/examples";
import { shareUrl } from "../src/io/persist";

const at = (path: string) => {
  const { pathname, search, hash } = new URL(path, "https://x.test");
  return brokenLink({ pathname, search, hash });
};

describe("addresses that lead nowhere", () => {
  it("says what is wrong", () => {
    expect(at("/app#c=garbage")).toMatch(/can't be read/);
    expect(at("/app#/parts/nope")).toMatch(/no part called “nope”/);
    expect(at("/app?example=nope")).toMatch(/example doesn't exist/);
    expect(at("/app?lesson=nope")).toMatch(/lesson doesn't exist/);
    for (const p of ["/nope", "/c/x", "/s/", "/app/more"]) expect(at(p)).toMatch(/no page/);
  });
  it("says nothing about the ones that work", () => {
    const link = shareUrl(EXAMPLES[0].build(), "https://x.test/app");
    for (const p of ["/", "/app", "/app/", "/admin", "/app#/parts/resistor", "/app#/requests/12", `/app?example=${EXAMPLES[0].id}`, "/c/KEXUTHSfPa", "/s/Ab3dEf9h", "/e/Ab3dEf9h", link.slice(14)]) expect(at(p), p).toBeNull();
  });
});
