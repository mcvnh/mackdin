/** The 74HC595 against its data sheet's function table, and with a program that drives it. */
import { describe, expect, it } from "vitest";
import { generateNetlist } from "../src/model/netlist";
import { runNetlist } from "../src/sim/engine";
import { NetBuilder } from "./build";

const Q = ["a", "b", "c", "d", "e", "f", "g", "h"];
/** Sends bits, 10 µs each, into one chip or two in a row, then a pulse on RCLK at 200 µs. `at` reads the outputs. */
async function send(bits: string, o: { clr?: string; oe?: string; two?: boolean; load?: string; vcc?: string; high?: string } = {}) {
  const b = new NetBuilder();
  const H = o.high ?? "5";
  const pts = [...bits].flatMap((v, k) => [`${10 * k}u ${v === "1" ? H : 0}`, `${10 * k + 9.9}u ${v === "1" ? H : 0}`]).join(" ");
  b.part("vdc", ["v", "0"], { V: o.vcc ?? "5" });
  b.part("vpwl", ["ser", "0"], { points: pts });
  const ticks = [...bits].map((_, k) => `${10 * k + 5}u 0 ${10 * k + 5.01}u ${H} ${10 * k + 7}u ${H} ${10 * k + 7.01}u 0`).join(" ");
  b.part("vpwl", ["clk", "0"], { points: `0 0 ${ticks}` });
  b.part("vpulse", ["rck", "0"], { v1: "0", v2: H, delay: "200u", rise: "10n", fall: "10n", width: "2u", period: "1" });
  const chip = (ser: string, out: string[], qh: string, name: string) => void b.part("hc595", [ser, "clk", "rck", o.clr ?? "v", o.oe ?? "0", "v", "0", ...out, qh], {}, name);
  chip("ser", Q, "qh", "U8");
  if (o.two) chip("qh", Q.map((q) => `2${q}`), "qh2", "U9");
  for (const q of [...Q, ...(o.two ? Q.map((x) => `2${x}`) : [])]) b.part("resistor", [q, "0"], { R: o.load ?? "10k" });
  b.b.analysis({ kind: "tran", tran: { stop: "250u", step: "1u", start: "0" } });
  const nl = generateNetlist(b.c);
  expect(nl.errors).toEqual([]);
  const r = await runNetlist(nl.text);
  expect(r.ok, r.errors.join("\n")).toBe(true);
  const at = (us: number, names = Q) => names.map((n) => r.vectors.find((v) => v.name === `v(${n})`)!.re[r.x!.re.findIndex((t) => t >= us * 1e-6)]);
  return { at, bits: (us: number, names = Q) => at(us, names).map((v) => (v > 1 ? "1" : "0")).join("") };
}

describe("74HC595", () => {
  it("shows the bits together after RCLK, the first one sent at QH", async () => {
    const r = await send("10110001");
    expect(r.bits(190)).toBe("00000000");
    expect(r.bits(240)).toBe("10001101");
  });

  it("two in a row take sixteen bits", async () => {
    const r = await send("1100101011110000", { two: true });
    expect(r.bits(240)).toBe("00001111");
    expect(r.bits(240, Q.map((q) => `2${q}`))).toBe("01010011");
  });

  it("OE high switches the outputs off, and SRCLR low keeps the register empty", async () => {
    expect((await send("11111111", { oe: "v" })).at(240)[0]).toBeLessThan(0.01);
    expect((await send("11111111", { clr: "0" })).bits(240)).toBe("00000000");
  });

  it("its outputs lose voltage under load, as 50 Ω does, and it takes 3.3 V signals at 3.3 V", async () => {
    const r = await send("11111111", { load: "450" });
    expect(r.at(240)[0]).toBeCloseTo(4.5, 2);
    expect((await send("10000000", { vcc: "3.3", high: "3.3" })).bits(240)).toBe("00000001");
    // too little for a chip at 6 V, or one without power
    expect((await send("11111111", { vcc: "0", high: "3.3" })).bits(240)).toBe("00000000");
  });
});
