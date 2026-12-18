/**
 * The engine-management example: an ECM with its sensors, actuators, relays, fuses and CAN bus.
 * The ECM and the automotive sensors and actuators are user components (a box symbol around an
 * inner circuit of library parts) that the example defines and carries with the circuit.
 */
import { CircuitBuilder, type Example } from "./examples";
import { registerComponent, withComponents } from "../parts/user";
import type { Circuit, ComponentDef, PortSide, Rot } from "../model/types";

type PinRef = [string, number];

/** A builder with net-label helpers: `lab` puts a label on a pin, `gnd` a ground under it. */
function builder(title: string) {
  const b = new CircuitBuilder(title);
  /** `rot` 0 points the label right, 2 left, 1 down, 3 up */
  const lab = (ref: PinRef, net: string, rot: Rot = 0) => {
    const at = b.pin(ref);
    b.add("label", at.x, at.y, { rot, params: { net } });
  };
  const gnd = (ref: PinRef, dy = 30) => {
    const at = b.pin(ref);
    b.wire(ref, [b.add("ground", at.x, at.y + dy), 0]);
  };
  /** a component pin at (x, y); it works like a net label inside */
  const port = (net: string, side: PortSide, x: number, y: number) => {
    const rot: Rot = side === "left" ? 2 : side === "right" ? 0 : side === "top" ? 3 : 1;
    b.add("port", x, y, { rot, params: { net, side } });
  };
  return { b, lab, gnd, port };
}

/** Make a component from an inside built with `port`s, register it, and return its part type. */
function component(
  id: string,
  name: string,
  prefix: string,
  description: string,
  inside: Circuit,
  ports: [string, PortSide][],
  params: [string, string][] = [],
): string {
  if (params.length) inside.analysis.extra = `.param ${params.map(([k, v]) => `${k}=${v}`).join(" ")}`;
  const def: ComponentDef = {
    id: `example-ecm-${id}`,
    rev: 1,
    name,
    prefix,
    description,
    ports: ports.map(([n, side]) => ({ name: n, side })),
    params: params.map(([key, d]) => ({ key, default: d })),
    circuit: inside,
    updated: 0,
  };
  return registerComponent(def);
}

// ---------- the components ----------

/** A low-side driver: `input` through RB into an NPN (or a Darlington), collector on `out`, clamped by a zener. */
function lowSide(k: ReturnType<typeof builder>, x: number, y: number, input: string, out: string, rb: string, clamp: string, darlington = false) {
  const { b, lab, gnd } = k;
  const r = b.add("resistor", x, y, { params: { R: rb } });
  lab([r, 0], input, 2);
  const q = b.add("npn", x + 70, y, { params: { model: "QNPN" } });
  b.wire([r, 1], [q, 1]);
  let emitter: PinRef = [q, 2];
  if (darlington) {
    const q2 = b.add("npn", x + 110, y + 30, { params: { model: "QNPN" } });
    b.wire([q, 2], [q2, 1]).wire([q, 0], [q2, 0]);
    emitter = [q2, 2];
    lab([q2, 0], out, 3);
  }
  lab([q, 0], out, 3);
  gnd(emitter);
  // the clamp: a zener from the output to ground takes the coil's switch-off spike
  const dz = b.add("zener", x + 170, y + 30, { rot: 3, params: { bv: clamp, rs: "1" } });
  lab([dz, 1], out, 3);
  gnd([dz, 0]);
}

function ecmComponent(): string {
  const k0 = builder("ECM (inside)");
  // a component's pins can't be grounded inside it: everything here returns to the GROUND pin instead (a net named GND would be SPICE's global ground)
  const k = { ...k0, gnd: (ref: PinRef) => k0.lab(ref, "GROUND", 1) };
  const { b, lab, gnd, port } = k;
  const LEFT = ["IGN", "CKP", "CKP_RTN", "CMP", "MAF", "TPS", "APP1", "APP2", "ECT", "IAT", "O2"];
  const TOP = ["BAT", "VPWR", "VREF"];
  const RIGHT = ["MR", "FP", "FAN", "INJ", "IGT", "EGR", "CANH", "CANL"];
  const BOTTOM = ["GROUND", "SGND"];
  LEFT.forEach((n, i) => port(n, "left", 40, 60 + i * 40));
  TOP.forEach((n, i) => port(n, "top", 200 + i * 80, 20));
  RIGHT.forEach((n, i) => port(n, "right", 1500, 60 + i * 40));
  BOTTOM.forEach((n, i) => port(n, "bottom", 200 + i * 80, 1440));
  // sensor ground and the crank sensor's return join the ECM's ground through their traces
  [["SGND", "1"], ["CKP_RTN", "10"]].forEach(([net, r], i) => {
    const t = b.add("resistor", 160 + i * 80, 1360, { name: `R${net}`, rot: 1, params: { R: r } });
    lab([t, 0], net, 3);
    lab([t, 1], "GROUND", 1);
  });

  // power: keep-alive draw from the battery, and the 5 V sensor reference from the switched supply:
  // a 5.8 V zener holds the pass transistor's base, so its emitter sits one Vbe lower at about 5 V
  const kam = b.add("resistor", 160, 120, { name: "RKAM", rot: 1, params: { R: "12k" } });
  lab([kam, 0], "BAT", 3);
  gnd([kam, 1]);
  const rz = b.add("resistor", 230, 120, { name: "RZREF", params: { R: "1k" } });
  lab([rz, 0], "VPWR", 2);
  const qpass = b.add("npn", 300, 120, { name: "QPASS", params: { model: "QNPN" } });
  b.wire([rz, 1], [qpass, 1]);
  lab([qpass, 0], "VPWR", 3);
  lab([qpass, 2], "VREF", 1);
  const dz = b.add("zener", 260, 180, { name: "DZREF", rot: 3, params: { bv: "5.8", rs: "1" } });
  b.wire([dz, 1], [rz, 1]);
  gnd([dz, 0]);
  const cref = b.add("capacitor", 400, 150, { name: "CREF", rot: 1, params: { C: "10u" } });
  lab([cref, 0], "VREF", 3);
  gnd([cref, 1]);

  // wake-up: the ignition input turns on the main relay driver
  lowSide(k, 120, 210, "IGN", "MR", "4.7k", "33");

  // sensor pull-ups: the thermistors and the Hall sensor's open collector
  [["ECT", "2.2k"], ["IAT", "2.2k"], ["CMP", "1k"]].forEach(([net, r], i) => {
    const pu = b.add("resistor", 520 + i * 60, 120, { name: `RPU_${net}`, rot: 1, params: { R: r } });
    lab([pu, 0], "VREF", 3);
    lab([pu, 1], net, 1);
  });

  // thresholds: fan on above about 96 °C, "warm" above about 70 °C, wide-open throttle above 3.9 V
  [["THR_FAN", "10k", "3.6k"], ["THR_WARM", "10k", "8.2k"], ["THR_WOT", "2.7k", "10k"]].forEach(([net, top, bot], i) => {
    const x = 760 + i * 80;
    const rt = b.add("resistor", x, 110, { rot: 1, params: { R: top } });
    const rbm = b.add("resistor", x, 200, { rot: 1, params: { R: bot } });
    lab([rt, 0], "VREF", 3);
    b.wire([rt, 1], [rbm, 0]);
    lab([rt, 1], net);
    gnd([rbm, 1]);
  });

  // comparators (open collector): an output pulls low when its + input is below its − input
  const cmp = (x: number, y: number, minus: string, plus: string, out: string) => {
    const u = b.add("comparator", x, y, { params: { output: "oc" } });
    lab([u, 0], minus, 2);
    lab([u, 1], plus, 2);
    lab([u, 2], out);
    lab([u, 3], "VREF", 3);
    gnd([u, 4]);
  };
  const pullUp = (x: number, y: number, net: string) => {
    const r = b.add("resistor", x, y, { rot: 1, params: { R: "1k" } });
    lab([r, 0], "VREF", 3);
    lab([r, 1], net, 1);
  };
  // fan: hot coolant → low ECT voltage → the output lets go → FAN_EN rises
  cmp(300, 360, "ECT", "THR_FAN", "FAN_EN");
  pullUp(400, 300, "FAN_EN");
  lowSide(k, 480, 360, "FAN_EN", "FAN", "1k", "33");
  // EGR: wired-AND of "not cold" and "not wide open"; either comparator pulling low closes the valve
  cmp(300, 480, "ECT", "THR_WARM", "EGR_EN");
  cmp(300, 580, "TPS", "THR_WOT", "EGR_EN");
  pullUp(400, 450, "EGR_EN");
  lowSide(k, 480, 500, "EGR_EN", "EGR", "2.2k", "33", true);

  // fuel pump: runs only while the crank sensor says the engine is turning (rectified and held)
  const dck = b.add("diode", 120, 700, { name: "DCKP" });
  lab([dck, 0], "CKP", 2);
  lab([dck, 1], "CKP_DC");
  const cck = b.add("capacitor", 200, 740, { name: "CCKP", rot: 1, params: { C: "10u" } });
  const rck = b.add("resistor", 260, 740, { name: "RCKP", rot: 1, params: { R: "100k" } });
  for (const p of [cck, rck]) {
    lab([p, 0], "CKP_DC", 3);
    gnd([p, 1]);
  }
  lowSide(k, 320, 700, "CKP_DC", "FP", "22k", "33", true);

  // injection: the cam sensor's falling edge triggers a 555 one-shot whose threshold is the MAF
  // voltage on CTRL, so more air → a longer pulse (about 2 ms at idle, 9 ms at full load)
  const ctr = b.add("capacitor", 700, 700, { name: "CTRIG", params: { C: "10n" } });
  lab([ctr, 0], "CMP", 2);
  lab([ctr, 1], "TRIG");
  const rtr = b.add("resistor", 780, 640, { name: "RTRIG", rot: 1, params: { R: "10k" } });
  lab([rtr, 0], "VREF", 3);
  lab([rtr, 1], "TRIG", 1);
  const dtr = b.add("diode", 780, 760, { name: "DTRIG", rot: 3 });
  lab([dtr, 0], "TRIG", 1);
  lab([dtr, 1], "VREF", 3);
  const u = b.add("ne555", 900, 740, { name: "UINJ" });
  lab([u, 7], "VREF", 3);
  lab([u, 3], "VREF", 3);
  gnd([u, 0]);
  lab([u, 1], "TRIG", 2);
  lab([u, 5], "TIM", 2);
  lab([u, 6], "TIM", 2);
  lab([u, 4], "MAF");
  lab([u, 2], "INJ_ON");
  const rt = b.add("resistor", 820, 860, { name: "RTIM", rot: 1, params: { R: "47k" } });
  lab([rt, 0], "VREF", 3);
  lab([rt, 1], "TIM", 1);
  const ct = b.add("capacitor", 880, 880, { name: "CTIM", rot: 1, params: { C: "100n" } });
  lab([ct, 0], "TIM", 3);
  gnd([ct, 1]);
  lowSide(k, 1040, 720, "INJ_ON", "INJ", "2.2k", "60", true);

  // ignition: the coil charges while the cam window holds CMP low (the dwell) and sparks when it ends
  const rinv = b.add("resistor", 1040, 880, { name: "RINV", params: { R: "10k" } });
  lab([rinv, 0], "CMP", 2);
  const qinv = b.add("npn", 1110, 880, { name: "QINV", params: { model: "QNPN" } });
  b.wire([rinv, 1], [qinv, 1]);
  lab([qinv, 0], "DWELL", 3);
  gnd([qinv, 2]);
  pullUp(1180, 820, "DWELL");
  lowSide(k, 1240, 880, "DWELL", "IGT", "470", "400", true);

  // inputs read by the processor, each with the usual RC filter
  ["O2", "APP1", "APP2", "IAT"].forEach((net, i) => {
    const x = 1080 + i * 90;
    const r = b.add("resistor", x, 150, { rot: 1, params: { R: "10k" } });
    const c = b.add("capacitor", x, 240, { rot: 1, params: { C: "100n" } });
    lab([r, 0], net, 3);
    b.wire([r, 1], [c, 0]);
    gnd([c, 1]);
  });

  // CAN transceiver: dominant bits drive CANH up and CANL down; recessive, both float at 2.5 V
  const tx = b.add("vpwl", 640, 1240, { name: "VTXD", params: { points: canPwl() } });
  lab([tx, 0], "DOM", 3);
  gnd([tx, 1]);
  const sw = (x: number, y: number, a: string, z: string) => {
    const s = b.add("vswitch", x, y, { params: { vt: "2.5", ron: "1" } });
    lab([s, 0], a, 2);
    lab([s, 1], z);
    lab([s, 2], "DOM", 1);
    gnd([s, 3]);
  };
  const dh = b.add("diode", 760, 1200, { name: "DCANH" });
  lab([dh, 0], "VREF", 2);
  const rh = b.add("resistor", 840, 1200, { params: { R: "25" } });
  b.wire([dh, 1], [rh, 0]);
  lab([rh, 1], "CANH_DRV");
  // keep the driver nodes defined while their switches are open
  const bh = b.add("resistor", 900, 1260, { rot: 1, params: { R: "100k" } });
  lab([bh, 0], "CANH_DRV", 3);
  gnd([bh, 1]);
  const bl = b.add("resistor", 1180, 1100, { rot: 1, params: { R: "100k" } });
  lab([bl, 0], "VREF", 3);
  lab([bl, 1], "CANL_DRV", 1);
  sw(960, 1200, "CANH_DRV", "CANH");
  sw(1120, 1200, "CANL", "CANL_DRV");
  const rl = b.add("resistor", 1200, 1200, { params: { R: "25" } });
  lab([rl, 0], "CANL_DRV", 2);
  const dl = b.add("diode", 1280, 1200, { name: "DCANL" });
  b.wire([rl, 1], [dl, 0]);
  gnd([dl, 1]);
  // 2.5 V bias and the 120 Ω termination at the ECM's end of the bus
  const rb1 = b.add("resistor", 1360, 1140, { rot: 1, params: { R: "10k" } });
  const rb2 = b.add("resistor", 1360, 1230, { rot: 1, params: { R: "10k" } });
  lab([rb1, 0], "VREF", 3);
  b.wire([rb1, 1], [rb2, 0]);
  lab([rb1, 1], "BIAS");
  gnd([rb2, 1]);
  const rbh = b.add("resistor", 1440, 1140, { rot: 1, params: { R: "20k" } });
  const rbl = b.add("resistor", 1520, 1140, { rot: 1, params: { R: "20k" } });
  lab([rbh, 0], "BIAS", 3);
  lab([rbl, 0], "BIAS", 3);
  lab([rbh, 1], "CANH", 1);
  lab([rbl, 1], "CANL", 1);
  const term = b.add("resistor", 1440, 1280, { name: "RTERM", params: { R: "120" } });
  lab([term, 0], "CANH", 2);
  lab([term, 1], "CANL");

  return component(
    "ecm",
    "ECM",
    "ECM",
    "Engine control module: a 5 V sensor reference, a main relay driver woken by the ignition, a fuel pump driver that runs while the crank turns, a coolant-controlled fan, MAF-timed injection, cam-timed ignition, EGR, and a CAN transceiver.",
    b.c,
    [...LEFT.map((n) => [n, "left"] as [string, PortSide]), ...TOP.map((n) => [n, "top"] as [string, PortSide]), ...RIGHT.map((n) => [n, "right"] as [string, PortSide]), ...BOTTOM.map((n) => [n, "bottom"] as [string, PortSide])],
  );
}

/** Simplified CAN frames (ID 0x0C9, two data bytes, no bit stuffing or CRC), one every 50 ms at a demo rate of 2 kbit/s. */
function canPwl(): string {
  const bit = 0.5e-3;
  const edge = 20e-6;
  const id = (0x0c9).toString(2).padStart(11, "0");
  const data = [0x17, 0x70].map((v) => v.toString(2).padStart(8, "0")).join("");
  const frame = `0${id}000${"0010"}${data}`; // SOF, ID, RTR/IDE/r0, DLC = 2, data; "0" is dominant
  const pts: string[] = ["0 0"];
  let level = 0; // DOM: 5 V while a bit is dominant
  for (let f = 0; f < 6; f++) {
    const t0 = 0.01 + f * 0.05;
    [...frame, "1"].forEach((bitCh, i) => {
      const want = bitCh === "0" ? 5 : 0;
      if (want === level) return;
      const t = t0 + i * bit;
      pts.push(`${(t).toPrecision(6)} ${level}`, `${(t + edge).toPrecision(6)} ${want}`);
      level = want;
    });
  }
  return pts.join(" ");
}

function injectorComponent(): string {
  const { b, port } = builder("Fuel injector (inside)");
  port("POS", "left", 60, 100);
  port("NEG", "right", 240, 100);
  const l = b.add("inductor", 150, 100, { name: "LSOL", params: { L: "4m", rser: "12" } });
  b.add("label", 120, 100, { rot: 2, params: { net: "POS" } });
  b.add("label", 180, 100, { params: { net: "NEG" } });
  void l;
  return component("injector", "Fuel injector", "INJ", "A high-impedance injector solenoid: 12 Ω, 4 mH. It opens while the ECM grounds its NEG pin.", b.c, [
    ["POS", "left"],
    ["NEG", "right"],
  ]);
}

function egrComponent(): string {
  const { b, port } = builder("EGR valve (inside)");
  port("POS", "left", 60, 100);
  port("NEG", "right", 240, 100);
  b.add("inductor", 150, 100, { name: "LEGR", params: { L: "30m", rser: "15" } });
  b.add("label", 120, 100, { rot: 2, params: { net: "POS" } });
  b.add("label", 180, 100, { params: { net: "NEG" } });
  return component("egr", "EGR valve", "EGR", "Exhaust gas recirculation valve solenoid (15 Ω, 30 mH): open while the ECM grounds its NEG pin.", b.c, [
    ["POS", "left"],
    ["NEG", "right"],
  ]);
}

function coilComponent(): string {
  const { b, lab, port } = builder("Ignition coil (inside)");
  port("VBAT", "left", 40, 80);
  port("IGT", "left", 40, 160);
  port("GROUND", "right", 360, 160);
  const t = b.add("transformer", 160, 120, { name: "TCOIL", params: { Lp: "5m", n: "100", k: "0.98" } });
  lab([t, 0], "VBAT", 2);
  lab([t, 1], "IGT", 2);
  // secondary returns to +12 V; the HT end fires across the plug gap (about 8 kV each way)
  lab([t, 3], "VBAT");
  const rp = b.add("resistor", 250, 100, { name: "RHT", params: { R: "5k" } });
  b.wire([t, 2], [rp, 0]);
  const z1 = b.add("zener", 320, 100, { name: "GAP1", params: { bv: "8k", rs: "10" } });
  const z2 = b.add("zener", 400, 100, { name: "GAP2", rot: 2, params: { bv: "8k", rs: "10" } });
  // back to back: one breaks down while the other conducts forward, whichever way the HT swings
  b.wire([rp, 1], [z1, 0]).wire([z1, 1], [z2, 1]);
  lab([z2, 0], "GROUND");
  b.c.analysis.extra = "";
  return component("coil", "Ignition coil", "IC", "Coil-on-plug ignition coil, 1:100 (primary 5 mH), with the spark plug's gap modelled as about 8 kV breakdown. Primary current builds while the ECM grounds IGT; when it lets go, the secondary fires the plug.", b.c, [
    ["VBAT", "left"],
    ["IGT", "left"],
    ["GROUND", "right"],
  ]);
}

function o2Component(): string {
  const { b, lab, port } = builder("Oxygen sensor (inside)");
  port("SIG", "right", 300, 80);
  port("SGND", "right", 300, 140);
  port("HTR", "left", 40, 80);
  port("HTR_GND", "left", 40, 140);
  // a zirconia cell switching between lean (0.1 V) and rich (0.9 V) as the fuel trim hunts
  const v = b.add("vsin", 200, 110, { name: "VCELL", params: { offset: "0.45", amp: "0.4", freq: "{f}" } });
  const r = b.add("resistor", 260, 80, { name: "RCELL", params: { R: "1k" } });
  b.wire([v, 0], [r, 0]);
  lab([r, 1], "SIG");
  lab([v, 1], "SGND");
  const h = b.add("resistor", 100, 110, { name: "RHTR", rot: 1, params: { R: "6" } });
  lab([h, 0], "HTR", 3);
  lab([h, 1], "HTR_GND", 1);
  return component(
    "o2",
    "Oxygen sensor",
    "O2S",
    "Heated zirconia oxygen sensor: the signal swings between about 0.1 V (lean) and 0.9 V (rich) at f, the fuel trim's hunting rate. The 6 Ω heater runs from the switched 12 V.",
    b.c,
    [
      ["HTR", "left"],
      ["HTR_GND", "left"],
      ["SIG", "right"],
      ["SGND", "right"],
    ],
    [["f", "4"]],
  );
}

function mafComponent(): string {
  const { b, lab, port } = builder("Mass airflow sensor (inside)");
  port("VBAT", "left", 40, 80);
  port("GROUND", "left", 40, 160);
  port("SIG", "right", 300, 80);
  // a hot-film sensor's curve: about 1.8 V at idle (4 g/s) up to 4.3 V at 150 g/s
  const v = b.add("vdc", 200, 120, { name: "VMAF", params: { V: "{1+0.75*ln(1+flow/2)}" } });
  const r = b.add("resistor", 260, 80, { name: "ROUT", params: { R: "100" } });
  b.wire([v, 0], [r, 0]);
  lab([r, 1], "SIG");
  lab([v, 1], "GROUND");
  const h = b.add("resistor", 100, 120, { name: "RHEAT", rot: 1, params: { R: "120" } });
  lab([h, 0], "VBAT", 3);
  lab([h, 1], "GROUND", 1);
  return component(
    "maf",
    "Mass airflow sensor",
    "MAF",
    "Hot-film mass airflow sensor. flow is the air mass flow in g/s (about 4 at idle, 150 at full load); the output is 1 + 0.75·ln(1 + flow/2) V.",
    b.c,
    [
      ["VBAT", "left"],
      ["GROUND", "left"],
      ["SIG", "right"],
    ],
    [["flow", "4"]],
  );
}

function hallComponent(): string {
  const { b, lab, port } = builder("Hall effect sensor (inside)");
  port("VCC", "left", 40, 80);
  port("GROUND", "left", 40, 180);
  port("SIG", "right", 320, 80);
  // the cam turns at half engine speed; its one vane holds the open-collector output low for 2.7 ms at 1500 rpm
  const v = b.add("vpulse", 120, 140, {
    name: "VVANE",
    params: { v1: "0", v2: "5", delay: "{20/(rpm+1e-3)}", rise: "10u", fall: "10u", width: "{4/(rpm+1e-3)}", period: "{120/(rpm+1e-3)}" },
  });
  lab([v, 1], "GROUND");
  const r = b.add("resistor", 200, 110, { name: "RB", params: { R: "10k" } });
  b.wire([v, 0], [r, 0]);
  const q = b.add("npn", 270, 110, { name: "QOUT", params: { model: "QNPN" } });
  b.wire([r, 1], [q, 1]);
  lab([q, 0], "SIG", 3);
  lab([q, 2], "GROUND", 1);
  const rs = b.add("resistor", 80, 120, { name: "RSUP", rot: 1, params: { R: "1k" } });
  lab([rs, 0], "VCC", 3);
  lab([rs, 1], "GROUND", 1);
  return component(
    "hall",
    "Hall effect sensor",
    "HS",
    "Camshaft position sensor (Hall effect, open collector). The output is pulled low for 4/rpm seconds once per cam turn (every 120/rpm s): the ECM's window for injection and dwell.",
    b.c,
    [
      ["VCC", "left"],
      ["GROUND", "left"],
      ["SIG", "right"],
    ],
    [["rpm", "1500"]],
  );
}

function inductiveComponent(): string {
  const { b, lab, port } = builder("Inductive sensor (inside)");
  port("SIG", "right", 300, 80);
  port("RTN", "right", 300, 160);
  // a 12-tooth reluctor: the AC output's frequency and amplitude both rise with speed
  const v = b.add("vsin", 120, 120, { name: "VEMF", params: { offset: "0", amp: "{rpm/300}", freq: "{rpm/5}" } });
  const l = b.add("inductor", 200, 80, { name: "LCOIL", params: { L: "100m", rser: "500" } });
  b.wire([v, 0], [l, 0]);
  lab([l, 1], "SIG");
  lab([v, 1], "RTN");
  return component(
    "inductive",
    "Inductive sensor",
    "CKP",
    "Crankshaft position sensor (variable reluctance) on a 12-tooth wheel: an AC signal of rpm/5 Hz and about rpm/300 V peak, from a 500 Ω, 100 mH pickup coil.",
    b.c,
    [
      ["SIG", "right"],
      ["RTN", "right"],
    ],
    [["rpm", "1500"]],
  );
}

function pedalComponent(): string {
  const { b, lab, port } = builder("Accelerator pedal sensor (inside)");
  port("VREF", "left", 40, 80);
  port("SGND", "left", 40, 200);
  port("APP1", "right", 340, 80);
  port("APP2", "right", 340, 160);
  // two tracks for plausibility: track 2 reads half of track 1
  const t1 = b.add("vdc", 200, 120, { name: "VTRK1", params: { V: "{0.75+0.035*pedal}" } });
  const t2 = b.add("vdc", 280, 200, { name: "VTRK2", params: { V: "{0.375+0.0175*pedal}" } });
  const r1 = b.add("resistor", 270, 80, { params: { R: "1k" } });
  const r2 = b.add("resistor", 310, 160, { params: { R: "1k" } });
  b.wire([t1, 0], [r1, 0]).wire([t2, 0], [r2, 0]);
  lab([r1, 1], "APP1");
  lab([r2, 1], "APP2");
  lab([t1, 1], "SGND", 1);
  lab([t2, 1], "SGND", 1);
  const load = b.add("resistor", 100, 140, { name: "RTRACKS", rot: 1, params: { R: "2.5k" } });
  lab([load, 0], "VREF", 3);
  lab([load, 1], "SGND", 1);
  return component(
    "pedal",
    "Accelerator pedal sensor",
    "APP",
    "Two-track accelerator pedal position sensor. pedal is the travel in %: track 1 reads 0.75 V to 4.25 V, track 2 exactly half, so the ECM can tell a fault from a real pedal movement.",
    b.c,
    [
      ["VREF", "left"],
      ["SGND", "left"],
      ["APP1", "right"],
      ["APP2", "right"],
    ],
    [["pedal", "10"]],
  );
}

// ---------- the circuit ----------

/** The notes that travel with the circuit (shown under its title in the Circuit panel). */
const ECM_NOTES = `An engine control module (ECM) with the sensors, actuators, relays, fuses and CAN bus around it, idling at 1500 rpm with the coolant at 100 °C.

Power: the ignition switch (IGN_SW) wakes the ECM, which grounds the main relay K1. K1 feeds the switched 12 V (EFI) to the injector, the ignition coil, the EGR valve, the MAF and the oxygen sensor heater. Each circuit has its own fuse (F1–F5). The ECM makes the 5 V sensor reference (VREF) itself.

Inputs: crank position (CKP, inductive), cam position (CMP, Hall effect), mass airflow (MAF), throttle position (TPS), the two-track accelerator pedal (APP), coolant and intake air temperature (ECT, IAT, NTC thermistors) and the oxygen sensor (O2).

Outputs: the fuel pump relay (K2), on only while the crank turns; the injector, opened for longer the more air the MAF measures; the coil-on-plug, charged during the cam window and fired as it ends; the radiator fan relay (K3), above about 96 °C; the EGR valve, open when warm and off full throttle; and CAN H / CAN L.

Simplified: one cylinder; no closed-loop fuel trim from the O2 sensor; CAN frames without bit stuffing or CRC, slowed to 2 kbit/s so they show next to the engine signals.

Try:
- Run the transient (0.3 s) and compare cam, injector and coil primary.
- Set MAF flow to 100 g/s: longer injector pulses.
- Drag ECT below 96 °C (fan off) or 70 °C (EGR closes), or TPS above 80 %.
- Set rpm to 0 on CKP and CMP: the fuel pump stops.
- Select a box and choose Edit inside to see how it works.`;

export const ecmExample: Example = {
  id: "ecm",
  title: "Engine management: ECM, sensors, injector, ignition and CAN",
  blurb:
    "A complete engine-management circuit: the ECM wakes on the ignition and pulls in the main relay, then reads the crank (inductive) and cam (Hall) sensors, MAF, throttle, pedal, coolant and intake-air temperature and oxygen sensor. It runs the fuel pump while the engine turns, times the injector from the airflow, fires the coil-on-plug at the end of each dwell, switches the radiator fan above about 96 °C and opens the EGR valve when warm and off full throttle. Its CAN H and L lines carry a simplified frame (at a slow demo rate) to the far end of the bus.",
  build() {
    const ECM = ecmComponent();
    const INJ = injectorComponent();
    const EGR = egrComponent();
    const COIL = coilComponent();
    const O2S = o2Component();
    const MAF = mafComponent();
    const HALL = hallComponent();
    const CKP = inductiveComponent();
    const APP = pedalComponent();

    const { b, lab, gnd } = builder("Engine management (ECM)");

    // ---- power: battery, fuses, ignition switch and main relay ----
    const bat = b.add("battery", 60, 200, { name: "BAT", params: { type: "lead12" } });
    lab([bat, 0], "BATT", 3);
    gnd([bat, 1]);
    const fuse = (x: number, y: number, name: string, rating: string, from: string, to?: string) => {
      const f = b.add("fuse", x, y, { name, params: { rating } });
      lab([f, 0], from, 2);
      if (to) lab([f, 1], to);
      return f;
    };
    fuse(180, 80, "F1_ECM", "10", "BATT", "ECM_BAT");
    const fIgn = fuse(180, 140, "F2_IGN", "10", "BATT");
    fuse(180, 200, "F3_EFI", "15", "BATT", "EFI_IN");
    fuse(180, 260, "F4_PUMP", "15", "BATT", "FP_IN");
    fuse(180, 320, "F5_FAN", "30", "BATT", "FAN_IN");
    const ign = b.add("switch", 340, 140, { name: "IGN_SW", params: { state: "closed" } });
    b.wire([fIgn, 1], [ign, 0]);
    lab([ign, 1], "IGN");

    // relays: coil A1/A2, contact NO/COM
    const relay = (x: number, y: number, name: string, coilFeed: string, coilLow: string, com: string, no: string) => {
      const k = b.add("relay_spst", x, y, { name, params: { rcoil: "90", vpull: "7", ron: "5m" } });
      lab([k, 0], coilFeed, 2);
      lab([k, 1], coilLow, 2);
      lab([k, 2], no);
      lab([k, 3], com);
      return k;
    };
    relay(520, 120, "K1_MAIN", "ECM_BAT", "MR", "EFI_IN", "EFI");
    // the pump and fan relay coils are fed from the ignition, the ECM grounds them
    relay(520, 240, "K2_PUMP", "IGN", "FP", "FP_IN", "PUMP");
    const kfan = relay(520, 360, "K3_FAN", "IGN", "FAN", "FAN_IN", "FANM");
    // backup radiator thermo switch: grounds the fan relay coil if the ECM's control fails
    const thermo = b.add("switch", 420, 440, { name: "THERMO_SW", rot: 1, params: { state: "open" } });
    lab([thermo, 0], "FAN", 3);
    gnd([thermo, 1]);
    void kfan;

    // ---- loads switched by the relays ----
    const pump = b.add("motor", 720, 270, { name: "M1_PUMP", params: { ra: "1.2", la: "0.3m", ke: "15m", j: "20u", b: "5u", tl: "0.02" } });
    lab([pump, 0], "PUMP", 3);
    gnd([pump, 1]);
    // the blades' drag grows with speed, so it is friction here: about 3,500 rpm at 3.5 A
    const fan = b.add("motor", 820, 270, { name: "M2_FAN", params: { ra: "0.4", la: "0.5m", ke: "30m", j: "0.5m", b: "0.3m", tl: "0" } });
    lab([fan, 0], "FANM", 3);
    gnd([fan, 1]);

    // ---- the ECM ----
    const ecm = b.add(ECM, 640, 640, { name: "ECM" });
    const LEFT = ["IGN", "CKP", "CKP_RTN", "CMP", "MAF", "TPS", "APP1", "APP2", "ECT", "IAT", "O2"];
    LEFT.forEach((n, i) => lab([ecm, i], n, 2));
    // the three top pins sit close together: fan their labels out (BAT left, VPWR up, VREF right)
    const top = (i: number, net: string, dx: number, rot: Rot) => {
      const at = b.pin([ecm, i]);
      const corner = { x: at.x, y: at.y - (dx ? 30 : 50) };
      const end = { x: at.x + dx, y: corner.y };
      b.wire([ecm, i], corner);
      if (dx) b.wire(corner, end);
      b.add("label", end.x, end.y, { rot, params: { net } });
    };
    top(11, "ECM_BAT", -50, 2);
    top(12, "IGN", 0, 3); // the ECM's own supply comes on with the ignition
    top(13, "VREF", 50, 0);
    ["MR", "FP", "FAN", "INJ", "IGT", "EGR", "CANH", "CANL"].forEach((n, i) => lab([ecm, 14 + i], n));
    gnd([ecm, 22]);
    lab([ecm, 23], "SGND", 1);

    // ---- sensors (left) ----
    const ckp = b.add(CKP, 140, 480, { name: "CKP" });
    lab([ckp, 0], "CKP");
    lab([ckp, 1], "CKP_RTN");
    const hall = b.add(HALL, 140, 600, { name: "CMP" });
    lab([hall, 0], "VREF", 2);
    lab([hall, 1], "SGND", 2);
    lab([hall, 2], "CMP");
    const maf = b.add(MAF, 140, 720, { name: "MAF" });
    lab([maf, 0], "EFI", 2);
    gnd([maf, 1]);
    lab([maf, 2], "MAF");
    // throttle position: a potentiometer on the throttle shaft, 0.75 V at 15 %
    const tps = b.add("potentiometer", 140, 860, { name: "TPS", params: { R: "5k", pos: "15" } });
    lab([tps, 0], "SGND", 2);
    lab([tps, 1], "VREF");
    lab([tps, 2], "TPS", 3);
    const app = b.add(APP, 140, 980, { name: "APP" });
    lab([app, 0], "VREF", 2);
    lab([app, 1], "SGND", 2);
    lab([app, 2], "APP1");
    lab([app, 3], "APP2");
    // NTC temperature sensors to sensor ground; the ECM holds the pull-ups
    const ect = b.add("thermistor", 140, 1100, { name: "ECT", params: { temp: "100", r25: "10k", beta: "3950" } });
    lab([ect, 0], "ECT", 2);
    lab([ect, 1], "SGND");
    const iat = b.add("thermistor", 140, 1160, { name: "IAT", params: { temp: "30", r25: "10k", beta: "3950" } });
    lab([iat, 0], "IAT", 2);
    lab([iat, 1], "SGND");
    const o2 = b.add(O2S, 160, 1260, { name: "O2" });
    lab([o2, 0], "EFI", 2);
    gnd([o2, 1]);
    lab([o2, 2], "O2");
    lab([o2, 3], "SGND");

    // ---- actuators (right) ----
    const inj = b.add(INJ, 1000, 520, { name: "INJ1" });
    lab([inj, 0], "EFI", 2);
    lab([inj, 1], "INJ");
    const coil = b.add(COIL, 1000, 640, { name: "COIL1" });
    lab([coil, 0], "EFI", 2);
    lab([coil, 1], "IGT", 2);
    gnd([coil, 2]);
    const egr = b.add(EGR, 1000, 780, { name: "EGR" });
    lab([egr, 0], "EFI", 2);
    lab([egr, 1], "EGR");
    // the far end of the CAN bus (say, the instrument cluster) with its own 120 Ω terminator
    const term = b.add("resistor", 1000, 880, { name: "RTERM_CLUSTER", rot: 1, params: { R: "120" } });
    lab([term, 0], "CANH", 3);
    lab([term, 1], "CANL", 1);

    // ---- scope probes ----
    [
      ["CMP", "cam (Hall)"],
      ["CKP", "crank (inductive)"],
      ["INJ", "injector"],
      ["IGT", "coil primary"],
      ["CANH", "CAN H"],
      ["CANL", "CAN L"],
    ].forEach(([net, name], i) => {
      const y = 80 + i * 40;
      b.add("label", 1160, y, { rot: 2, params: { net } });
      b.add("vprobe", 1160, y, { name });
    });

    b.c.notes = ECM_NOTES;

    // Gear integration damps the numerical ringing that the coils' switch-off edges cause with the
    // default trapezoidal rule, and a looser tolerance keeps the run to a second or two
    return withComponents(b.analysis({ kind: "tran", tran: { step: "20u", stop: "0.3", start: "0" }, extra: ".options method=gear reltol=0.003" }).c);
  },
};
