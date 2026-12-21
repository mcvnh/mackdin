import { getDef } from "../parts/library";
import { componentOf } from "../parts/user";
import { extractNets } from "./nets";
import type { Circuit, PartInstance } from "./types";

/**
 * A KiCad netlist (the S-expression .net format, version "E") for laying the circuit out as a
 * printed circuit board: open it in KiCad's PCB Editor with File → Import → Netlist.
 *
 * Parts with a standard physical pinout get a footprint from KiCad's stock libraries, with pads
 * numbered as that package wires them. Things that live off the board (supplies, batteries,
 * switches, lamps, motors, mains) become pin headers or screw terminals. Parts whose pinout differs
 * from maker to maker also become headers, with a warning to pick the real footprint. Meters,
 * probes and ideal blocks have no physical part: they are left out (a series meter is replaced by
 * a plain connection). Components the user made are flattened into their inside parts.
 */

export interface KicadResult {
  text: string;
  /** parts placed on the board */
  parts: number;
  nets: number;
  /** things the user should check or fix, each naming the parts it is about */
  warnings: string[];
  /** parts left out because they only measure (no warning: nothing is lost) */
  omitted: string[];
}

interface Spec {
  fp: string;
  /** KiCad library symbol, for the libsource field */
  sym: string;
  /** footprint pad number for each MackDin pin, in pin order (default "1", "2", …) */
  pads?: string[];
  value?: string;
  /** a warning this part adds (grouped by text) */
  warn?: string;
}

const HDR = (n: number) => `Connector_PinHeader_2.54mm:PinHeader_1x${String(n).padStart(2, "0")}_P2.54mm_Vertical`;
const TERM = (n: number) => `TerminalBlock_Phoenix:TerminalBlock_Phoenix_MKDS-1,5-${n}_1x${String(n).padStart(2, "0")}_P5.00mm_Horizontal`;
const DO35 = "Diode_THT:D_DO-35_SOD27_P7.62mm_Horizontal";
const DO41 = "Diode_THT:D_DO-41_SOD81_P10.16mm_Horizontal";
const TO92 = "Package_TO_SOT_THT:TO-92_Inline";
const TO220 = "Package_TO_SOT_THT:TO-220-3_Vertical";
const DIP8 = "Package_DIP:DIP-8_W7.62mm";
const LED5 = "LED_THT:LED_D5.0mm";

/** diode footprints: pad 1 is the cathode */
const AK = ["2", "1"];

export const W_PINOUT = "Check the pinout against your part's datasheet (it differs between makers)";
export const W_GENERIC = "Generic simulation model: choose a real part and check its pinout";
export const W_PICK = "No standard footprint: placed as a pin header, swap in the real footprint in KiCad";
export const W_MAINS = "Mains voltage: keep proper creepage and clearance on the board, or wire it off the board";
export const W_IDEAL = "Ideal simulation blocks with no physical part: left out, so their connections are missing from the board";

const header = (n: number, value: string, warn?: string): Spec => ({ fp: HDR(n), sym: `Connector_Generic:Conn_01x${String(n).padStart(2, "0")}`, value, warn });
const terminal = (n: number, value: string): Spec => ({ fp: TERM(n), sym: `Connector:Screw_Terminal_01x${String(n).padStart(2, "0")}`, value, warn: W_MAINS });

const strip = (model: string, prefix: string) => (model.toUpperCase().startsWith(prefix) ? model.slice(prefix.length) : model);

type Rule = Spec | "omit" | "short" | "ideal";

/** How each built-in part goes onto a board. */
function ruleFor(inst: PartInstance, pinCount: number): Rule {
  const p = inst.params;
  switch (inst.type) {
    // ---- on the board ----
    case "resistor":
      return { fp: "Resistor_THT:R_Axial_DIN0207_L6.3mm_D2.5mm_P10.16mm_Horizontal", sym: "Device:R", value: p.R };
    case "capacitor":
      return { fp: "Capacitor_THT:C_Disc_D5.0mm_W2.5mm_P5.00mm", sym: "Device:C", value: p.C };
    case "electrolytic":
      return { fp: "Capacitor_THT:CP_Radial_D5.0mm_P2.00mm", sym: "Device:C_Polarized", value: `${p.C}${p.vrated ? ` ${p.vrated}V` : ""}` };
    case "inductor":
      return { fp: "Inductor_THT:L_Axial_L5.3mm_D2.2mm_P10.16mm_Horizontal_Vishay_IM-1", sym: "Device:L", value: p.L };
    case "potentiometer":
      // A, B are the track ends, W the wiper: pad 2 is the wiper
      return { fp: "Potentiometer_THT:Potentiometer_Bourns_3386P_Vertical", sym: "Device:R_Potentiometer", pads: ["1", "3", "2"], value: p.R };
    case "crystal":
      return { fp: "Crystal:Crystal_HC49-4H_Vertical", sym: "Device:Crystal", value: `${p.freq}Hz` };
    case "fuse":
      return { fp: "Fuse:Fuseholder_Cylinder-5x20mm_Schurter_0031_8201_Horizontal_Open", sym: "Device:Fuse", value: `${p.rating}A` };
    case "ldr":
      return { fp: "OptoDevice:R_LDR_5.1x4.3mm_P3.4mm_Vertical", sym: "Sensor_Optical:LDR03", value: "LDR" };
    case "thermistor":
      return { fp: "Resistor_THT:R_Axial_DIN0204_L3.6mm_D1.6mm_P5.08mm_Vertical", sym: "Device:Thermistor_NTC", value: `${p.r25} NTC` };
    case "button_no":
      return { fp: "Button_Switch_THT:SW_PUSH_6mm", sym: "Switch:SW_Push", value: "Push button" };
    case "diode": {
      const m = p.model || "D1N4148";
      return { fp: m === "D1N4148" || m === "DIDEAL" ? DO35 : DO41, sym: "Device:D", pads: AK, value: m === "DIDEAL" ? "Diode" : strip(m, "D"), warn: m === "DIDEAL" ? W_GENERIC : undefined };
    }
    case "schottky":
      return { fp: DO41, sym: "Device:D_Schottky", pads: AK, value: strip(p.model || "D1N5819", "D") };
    case "zener":
      return { fp: DO35, sym: "Device:D_Zener", pads: AK, value: `${p.bv}V Zener` };
    case "diac":
      return { fp: DO35, sym: "Device:DIAC", value: "DB3" };
    case "led":
      return { fp: LED5, sym: "Device:LED", pads: AK, value: `${p.color || "red"} LED` };
    case "photodiode":
      return { fp: LED5, sym: "Device:D_Photo", pads: AK, value: "Photodiode" };
    case "npn":
    case "pnp": {
      const m = p.model || (inst.type === "npn" ? "Q2N3904" : "Q2N3906");
      const generic = m === "QNPN" || m === "QPNP";
      // TO-92 E-B-C (2N3904, 2N3906, PN2222): pins C, B, E -> pads 3, 2, 1
      return { fp: TO92, sym: inst.type === "npn" ? "Device:Q_NPN_EBC" : "Device:Q_PNP_EBC", pads: ["3", "2", "1"], value: generic ? inst.type.toUpperCase() : strip(m, "Q"), warn: generic ? W_GENERIC : undefined };
    }
    case "nmos":
    case "pmos": {
      const m = p.model || (inst.type === "nmos" ? "MNMOS" : "MPMOS");
      // TO-92 S-G-D (2N7000): pins D, G, S. N90/P90 are 90 nm chip transistors: generic here
      const generic = ["MNMOS", "MPMOS", "N90", "P90"].includes(m);
      return {
        fp: TO92,
        sym: inst.type === "nmos" ? "Device:Q_NMOS_SGD" : "Device:Q_PMOS_SGD",
        pads: ["3", "2", "1"],
        value: generic ? (inst.type === "nmos" ? "N-MOSFET" : "P-MOSFET") : strip(m, "M"),
        warn: generic ? W_GENERIC : m === "M2N7000" ? undefined : W_PINOUT,
      };
    }
    case "njfet":
    case "pjfet":
      return { fp: TO92, sym: inst.type === "njfet" ? "Device:Q_NJFET_DGS" : "Device:Q_PJFET_DGS", value: strip(p.model || "JFET", "J"), warn: W_PINOUT };
    case "scr":
      // TO-220 K-A-G (BT151): pins A, K, G
      return { fp: TO220, sym: "Device:Q_SCR_KAG", pads: ["2", "1", "3"], value: "SCR", warn: W_PINOUT };
    case "triac":
      // TO-220 MT1-MT2-G (BT136): pins MT2, MT1, G
      return { fp: TO220, sym: "Device:Q_TRIAC_A1A2G", pads: ["2", "1", "3"], value: "TRIAC", warn: W_PINOUT };
    case "reg78": {
      const m = p.model || "7805";
      // 78xx TO-220: IN, GND, OUT; 78Lxx TO-92: OUT, GND, IN. Pins IN, OUT, GND
      if (m.startsWith("78L")) return { fp: TO92, sym: "Regulator_Linear:L78L05_TO92", pads: ["3", "1", "2"], value: m };
      return { fp: TO220, sym: "Regulator_Linear:L7805", pads: ["1", "3", "2"], value: `L${m}` };
    }
    case "lm317":
      // TO-220 ADJ, OUT, IN: pins IN, OUT, ADJ
      return { fp: TO220, sym: "Regulator_Linear:LM317_TO-220", pads: ["3", "2", "1"], value: "LM317" };
    case "ne555":
      return { fp: DIP8, sym: "Timer:NE555P", value: "NE555" };
    case "optocoupler":
      // PC817: 1 anode, 2 cathode, 3 emitter, 4 collector; pins A, K, C, E
      return { fp: "Package_DIP:DIP-4_W7.62mm", sym: "Isolator:PC817", pads: ["1", "2", "4", "3"], value: "PC817" };
    case "opamp_ic":
    case "opamp5": {
      const m = inst.type === "opamp_ic" ? p.model || "LM358" : "";
      // pins −, +, out, V+, V−. Single (741): 2, 3, 6, 7, 4. Dual (358, 072, 6002), unit A: 2, 3, 1, 8, 4
      if (m === "LM741" || !m) return { fp: DIP8, sym: "Amplifier_Operational:LM741", pads: ["2", "3", "6", "7", "4"], value: m || "Op-amp", warn: m ? undefined : W_GENERIC };
      return { fp: DIP8, sym: "Amplifier_Operational:LM358", pads: ["2", "3", "1", "8", "4"], value: m };
    }
    case "comparator":
      // LM393 unit A: pins −, +, out, V+, V− -> 2, 3, 1, 8, 4
      return { fp: DIP8, sym: "Comparator:LM393", pads: ["2", "3", "1", "8", "4"], value: "LM393" };

    // ---- on the board, but no standard footprint ----
    case "relay":
    case "relay_spst":
      return header(pinCount, "Relay", W_PICK);
    case "bridge":
      return header(pinCount, "Bridge rectifier", W_PICK);
    case "rgbled":
      return header(pinCount, "RGB LED", W_PICK);
    case "seg7":
      return header(pinCount, "7-segment display", W_PICK);
    case "buzzer":
      return header(pinCount, "Buzzer", W_PICK);
    case "phototransistor":
      return header(pinCount, "Phototransistor", W_PICK);

    // ---- off the board: wired in through a connector ----
    case "vdc":
      return header(pinCount, `${p.V}V supply`);
    case "battery":
      return header(pinCount, "Battery");
    case "vsin":
    case "vpulse":
    case "vpwl":
    case "vexp":
    case "idc":
    case "isin":
    case "ipulse":
    case "ipwl":
      return header(pinCount, "Signal input");
    case "lamp":
      return header(pinCount, "Lamp");
    case "motor":
    case "wiper_motor":
      return header(pinCount, "Motor");
    case "speaker":
      return header(pinCount, "Speaker");
    case "switch":
    case "spdt":
    case "button_nc":
    case "rotary":
      return header(pinCount, "Switch");
    case "transformer":
      return header(pinCount, "Transformer");
    case "mains":
      return terminal(pinCount, "Mains");
    case "appliance":
      return terminal(pinCount, "Load");
    case "breaker":
      return terminal(pinCount, "Breaker");
    case "rcd":
      return terminal(pinCount, "RCD");

    // ---- not physical ----
    case "ammeter":
    case "wattmeter":
      return "short";
    case "ground":
    case "label":
    case "port":
    case "note":
    case "vprobe":
    case "voltmeter":
    case "ohmmeter":
    case "logicprobe":
      return "omit";
    default:
      return "ideal";
  }
}

// ---------- union-find over scoped net keys ----------

class DSU {
  parent = new Map<string, string>();
  find(a: string): string {
    if (!this.parent.has(a)) this.parent.set(a, a);
    let r = a;
    while (this.parent.get(r) !== r) r = this.parent.get(r)!;
    let x = a;
    while (x !== r) {
      const n = this.parent.get(x)!;
      this.parent.set(x, r);
      x = n;
    }
    return r;
  }
  union(a: string, b: string) {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(ra, rb);
  }
}

const GND = "#GND";
/** a net of one circuit level: ground is shared by every level, other names are local to theirs */
const netKey = (scope: string, net: string) => (net === "0" ? GND : `${scope}|${net}`);

interface Comp {
  ref: string;
  value: string;
  spec: Spec;
  type: string;
  id: string;
  pins: { pad: string; name: string; key: string }[];
}

const q = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

/** A stable UUID-shaped id from a string (KiCad links board footprints to netlist parts by it). */
function uuidOf(s: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  const out: string[] = [];
  for (let round = 0; round < 4; round++) {
    for (let i = 0; i < s.length; i++) {
      h1 = Math.imul(h1 ^ s.charCodeAt(i), 0x01000193) >>> 0;
      h2 = Math.imul(h2 ^ (s.charCodeAt(i) + round), 0x5bd1e995) >>> 0;
    }
    out.push(((h1 ^ h2) >>> 0).toString(16).padStart(8, "0"));
    h1 = (h1 + 0x9e3779b9) >>> 0;
  }
  const x = out.join("");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-4${x.slice(13, 16)}-a${x.slice(17, 20)}-${x.slice(20, 32)}`;
}

const cleanRef = (s: string) => s.replace(/[^A-Za-z0-9_]/g, "_") || "X";

/** Replace {param} in a component's inside with the instance's value (plain substitution, for labels). */
const subst = (v: string, params: Record<string, string>) => v.replace(/\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}/g, (m, k) => params[k] ?? m);

export function kicadNetlist(c: Circuit, opts: { date?: Date } = {}): KicadResult {
  const dsu = new DSU();
  const comps: Comp[] = [];
  const warn = new Map<string, string[]>();
  const omitted: string[] = [];
  const addWarn = (msg: string, ref: string) => warn.set(msg, [...(warn.get(msg) ?? []), ref]);
  const usedRefs = new Set<string>();
  const uniqueRef = (r: string) => {
    let ref = r;
    for (let i = 2; usedRefs.has(ref.toUpperCase()); i++) ref = `${r}_${i}`;
    usedRefs.add(ref.toUpperCase());
    return ref;
  };

  const walk = (circuit: Circuit, scope: string, refPrefix: string, params: Record<string, string>, depth: number) => {
    const nets = extractNets(circuit);
    for (const inst0 of circuit.parts) {
      const inst = { ...inst0, params: Object.fromEntries(Object.entries(inst0.params).map(([k, v]) => [k, subst(v, params)])) };
      const pinNets = nets.pinNets.get(inst.id) ?? [];
      const keys = pinNets.map((n) => netKey(scope, n));
      const label = `${refPrefix}${inst.name || inst.id}`;
      const def = getDef(inst.type);
      keys.forEach((k) => dsu.find(k));

      const comp = componentOf(inst.type);
      if (comp) {
        if (comp.spice === undefined && depth < 8) {
          // flatten: the inside's Component pin parts take the nets this instance's pins are on
          const inner = `${scope}/${cleanRef(inst.name || inst.id)}`;
          const innerNets = extractNets(comp.circuit);
          comp.ports.forEach((port, i) => {
            const pp = comp.circuit.parts.find((x) => x.type === "port" && (x.params.net ?? "") === port.name);
            const n = pp && innerNets.pinNets.get(pp.id)?.[0];
            if (n && keys[i]) dsu.union(netKey(inner, n), keys[i]);
          });
          const values = Object.fromEntries(comp.params.map((pd) => [pd.key, inst.params[pd.key] ?? pd.default]));
          walk(comp.circuit, inner, `${cleanRef(label)}_`, values, depth + 1);
          continue;
        }
        const ref = uniqueRef(cleanRef(label));
        const spec = header(def.pins.length, comp.name, W_PICK);
        comps.push({ ref, value: comp.name, spec, type: inst.type, id: `${scope}/${inst.id}`, pins: def.pins.map((pin, i) => ({ pad: String(i + 1), name: pin.name, key: keys[i] })) });
        addWarn(W_PICK, ref);
        continue;
      }

      const rule = ruleFor(inst, def.pins.length);
      if (rule === "omit") {
        if (!["ground", "label", "port", "note"].includes(inst.type)) omitted.push(label);
        continue;
      }
      if (rule === "short") {
        // a series meter: the current passes straight through on a real board
        if (keys[0] && keys[1]) dsu.union(keys[0], keys[1]);
        omitted.push(label);
        continue;
      }
      if (rule === "ideal") {
        addWarn(W_IDEAL, label);
        continue;
      }
      const ref = uniqueRef(cleanRef(label));
      const pads = rule.pads ?? def.pins.map((_, i) => String(i + 1));
      comps.push({
        ref,
        value: (rule.value ?? def.title).trim() || def.title,
        spec: rule,
        type: inst.type,
        id: `${scope}/${inst.id}`,
        pins: def.pins.map((pin, i) => ({ pad: pads[i], name: pin.name, key: keys[i] })),
      });
      if (rule.warn) addWarn(rule.warn, ref);
    }
  };
  walk(c, "", "", {}, 0);

  // name each net: ground, else a name from the top level (a label before an automatic N001), else a scoped one
  const members = new Map<string, string[]>();
  for (const k of dsu.parent.keys()) {
    const r = dsu.find(k);
    members.set(r, [...(members.get(r) ?? []), k]);
  }
  const auto = (n: string) => /^N\d{3,}$/.test(n);
  const rank = (k: string) => {
    if (k === GND) return [0, ""];
    const [scope, n] = [k.slice(0, k.lastIndexOf("|")), k.slice(k.lastIndexOf("|") + 1)];
    const depth = scope ? scope.split("/").length - 1 : 0;
    return [1 + depth * 2 + (auto(n) ? 1 : 0), `${scope.slice(1)}${scope ? "/" : ""}${n}`] as const;
  };
  const names = new Map<string, string>();
  const taken = new Set<string>();
  for (const [r, ks] of members) {
    const best = ks.map(rank).sort((a, b) => (a[0] as number) - (b[0] as number) || String(a[1]).localeCompare(String(b[1])))[0];
    let nm = best[0] === 0 ? "GND" : String(best[1]);
    for (let i = 2; taken.has(nm); i++) nm = `${best[1]}_${i}`;
    taken.add(nm);
    names.set(r, nm);
  }

  // nets with their nodes, only those that touch a placed part
  const nodes = new Map<string, { ref: string; pad: string; name: string }[]>();
  for (const comp of comps)
    for (const pin of comp.pins) {
      if (!pin.key) continue;
      const nm = names.get(dsu.find(pin.key))!;
      nodes.set(nm, [...(nodes.get(nm) ?? []), { ref: comp.ref, pad: pin.pad, name: pin.name }]);
    }
  const netNames = [...nodes.keys()].sort((a, b) => (a === "GND" ? -1 : b === "GND" ? 1 : a.localeCompare(b, undefined, { numeric: true })));

  const date = (opts.date ?? new Date()).toISOString().slice(0, 19).replace("T", " ");
  const L: string[] = [];
  L.push(`(export (version "E")`);
  L.push(`  (design`);
  L.push(`    (source ${q(`${c.title || "circuit"}.mackdin`)})`);
  L.push(`    (date ${q(date)})`);
  L.push(`    (tool "MackDin")`);
  L.push(`    (sheet (number "1") (name "/") (tstamps "/")`);
  L.push(`      (title_block (title ${q(c.title || "")}) (company "") (rev "") (date "") (source "") (comment (number "1") (value "Exported from MackDin")))))`);
  L.push(`  (components`);
  for (const comp of comps) {
    const [lib, part] = comp.spec.sym.split(":");
    L.push(`    (comp (ref ${q(comp.ref)})`);
    L.push(`      (value ${q(comp.value)})`);
    L.push(`      (footprint ${q(comp.spec.fp)})`);
    L.push(`      (libsource (lib ${q(lib)}) (part ${q(part)}) (description ""))`);
    L.push(`      (property (name "MackDin part") (value ${q(comp.type)}))`);
    L.push(`      (sheetpath (names "/") (tstamps "/"))`);
    L.push(`      (tstamps ${q(uuidOf(comp.id))}))`);
  }
  L.push(`  )`);
  L.push(`  (nets`);
  netNames.forEach((nm, i) => {
    L.push(`    (net (code ${q(String(i + 1))}) (name ${q(nm === "GND" ? "GND" : `/${nm}`)})`);
    for (const n of nodes.get(nm)!) L.push(`      (node (ref ${q(n.ref)}) (pin ${q(n.pad)}) (pinfunction ${q(n.name)}) (pintype "passive"))`);
    L[L.length - 1] += ")";
  });
  L.push(`  )`);
  L.push(`)`);

  const warnings = [...warn].map(([msg, refs]) => `${msg}: ${refs.join(", ")}.`);
  if (!comps.length) warnings.unshift("Nothing to place: the circuit has no parts with a physical form.");
  return { text: L.join("\n") + "\n", parts: comps.length, nets: netNames.length, warnings, omitted };
}
