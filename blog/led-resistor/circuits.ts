import { CircuitBuilder } from "../../src/io/examples";

/** 5 V, an ammeter, a series resistor and a red LED. */
const ledOn5V = (title: string, R: string) => () => {
  const b = new CircuitBuilder(title);
  const v = b.add("vdc", 100, 200, { params: { V: "5" } });
  const a = b.add("ammeter", 210, 140);
  const r = b.add("resistor", 320, 140, { params: { R } });
  const d = b.add("led", 440, 200, { rot: 1, params: { color: "red" } });
  const g1 = b.add("ground", 100, 270);
  const g2 = b.add("ground", 440, 270);
  b.wire([v, 0], [a, 0]).wire([a, 1], [r, 0]).wire([r, 1], [d, 0]).wire([d, 1], [g2, 0]).wire([v, 1], [g1, 0]);
  // after the wires, which would go around a probe
  b.add("vprobe", 140, 140, { name: "supply" });
  b.add("vprobe", 400, 140, { name: "led" });
  return b.analysis({ kind: "op" }).c;
};

export const circuits = {
  "led-220": ledOn5V("Red LED on 5 V with 220 Ω", "220"),
  "led-22": ledOn5V("Red LED on 5 V with 22 Ω", "22"),
  /** Only for the plot of an LED's current against its voltage. */
  "led-curve": () => {
    const b = new CircuitBuilder("Red LED: current against voltage");
    const v = b.add("vdc", 100, 200, { params: { V: "2" } });
    const a = b.add("ammeter", 200, 140);
    const d = b.add("led", 300, 200, { rot: 1, params: { color: "red" } });
    const g1 = b.add("ground", 100, 270);
    const g2 = b.add("ground", 300, 270);
    b.wire([v, 0], [a, 0]).wire([a, 1], [d, 0]).wire([d, 1], [g2, 0]).wire([v, 1], [g1, 0]);
    return b.analysis({ kind: "dc", dc: { ...b.c.analysis.dc, source: "V1", start: "0", stop: "2", step: "0.01" } }).c;
  },
};
