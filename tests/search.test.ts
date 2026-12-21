import { describe, expect, it } from "vitest";
import { matchModel, searchParams, searchParts } from "../src/parts/library";

describe("part search by model number", () => {
  it.each([
    ["tl072", "TL072"],
    ["TL-072", "TL072"],
    ["2n3904", "Q2N3904"],
    ["lm741", "LM741"],
  ])("%s places that model", (q, model) => {
    const top = searchParts(q)[0];
    expect(matchModel(top, q)?.value).toBe(model);
    expect(searchParams(top, q)).toEqual({ model });
  });

  it("plain words keep the part's default model", () => {
    const top = searchParts("op-amp")[0];
    expect(searchParams(top, "op-amp")).toBeUndefined();
  });
});

describe("part search ranking", () => {
  it("matches at word starts only", () => {
    const titles = searchParts("led").map((d) => d.title);
    expect(titles[0]).toBe("LED");
    expect(titles.some((t) => /controlled/i.test(t))).toBe(false);
  });
  it("still finds parts by words inside the title", () => {
    expect(searchParts("current source").length).toBeGreaterThan(0);
    expect(searchParts("ground")[0].type).toBe("ground");
  });
});
