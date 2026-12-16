import { StreamLanguage, type StreamParser } from "@codemirror/language";
import type { CompletionContext, CompletionResult, Completion } from "@codemirror/autocomplete";

interface S {
  lineStart: boolean;
}

const parser: StreamParser<S> = {
  name: "spice",
  startState: () => ({ lineStart: true }),
  token(stream, state) {
    if (stream.sol()) state.lineStart = true;
    if (stream.eatSpace()) return null;
    if (state.lineStart) {
      state.lineStart = false;
      if (stream.match(/^\*.*/)) return "comment";
      if (stream.match(/^\.[a-zA-Z]+/)) return "keyword";
      if (stream.match(/^\+/)) return "operator";
      if (stream.match(/^[a-zA-Z][\w#@[\]]*/)) return "def";
    }
    if (stream.match(/^[;$].*/)) return "comment";
    if (stream.match(/^\{[^}]*\}/)) return "string";
    if (stream.match(/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?(meg|mil|[tgkmunpf])?[a-zA-Z]*/i)) return "number";
    if (stream.match(/^(pulse|sin|pwl|exp|sffm|am|dc|ac|ic|params:|nmos|pmos|npn|pnp|d|r|c|l|sw|csw)\b/i)) return "atom";
    if (stream.match(/^[a-zA-Z_][\w.-]*(?=\s*=)/)) return "attributeName";
    if (stream.match(/^[()=,]/)) return "punctuation";
    stream.next();
    return null;
  },
};

export const spiceLanguage = StreamLanguage.define(parser);

const DOT: [string, string][] = [
  [".op", "DC operating point"],
  [".dc", ".dc SRC start stop step — DC sweep"],
  [".ac", ".ac dec|oct|lin N fstart fstop — small-signal AC"],
  [".tran", ".tran tstep tstop [tstart] — transient"],
  [".noise", ".noise v(out) SRC dec N fstart fstop — noise"],
  [".disto", ".disto dec N fstart fstop — distortion"],
  [".tf", ".tf v(out) SRC — transfer function"],
  [".sens", ".sens v(out) — sensitivity"],
  [".four", ".four freq v(out) — Fourier analysis (with .tran)"],
  [".pz", ".pz in 0 out 0 vol pz — poles and zeros"],
  [".model", ".model NAME TYPE(params)"],
  [".subckt", ".subckt NAME pins… / .ends"],
  [".ends", "end of subcircuit"],
  [".param", ".param name=value"],
  [".include", ".include file"],
  [".lib", ".lib file section"],
  [".options", ".options reltol=1e-3 …"],
  [".ic", ".ic v(node)=value"],
  [".nodeset", ".nodeset v(node)=value"],
  [".save", ".save all @r1[i] …"],
  [".meas", ".meas tran name …"],
  [".temp", ".temp 27"],
  [".global", ".global node"],
  [".end", "end of netlist"],
];

const ELEMENTS: [string, string][] = [
  ["R", "Rname n+ n- value — resistor"],
  ["C", "Cname n+ n- value [IC=v] — capacitor"],
  ["L", "Lname n+ n- value — inductor"],
  ["K", "Kname L1 L2 k — mutual inductance"],
  ["V", "Vname n+ n- [DC v] [AC mag] [PULSE|SIN|PWL(...)] — voltage source"],
  ["I", "Iname n+ n- … — current source"],
  ["D", "Dname anode cathode model — diode"],
  ["Q", "Qname c b e model — BJT"],
  ["M", "Mname d g s b model [W= L=] — MOSFET"],
  ["J", "Jname d g s model — JFET"],
  ["E", "Ename n+ n- nc+ nc- gain — VCVS"],
  ["G", "Gname n+ n- nc+ nc- gm — VCCS"],
  ["F", "Fname n+ n- Vsense gain — CCCS"],
  ["H", "Hname n+ n- Vsense r — CCVS"],
  ["B", "Bname n+ n- V={expr} | I={expr} — behavioural source"],
  ["S", "Sname n+ n- nc+ nc- model — voltage switch"],
  ["X", "Xname nodes… subckt — subcircuit instance"],
  ["T", "Tname … Z0= TD= — transmission line"],
];

const WAVES: [string, string][] = [
  ["PULSE(", "PULSE(v1 v2 td tr tf pw per)"],
  ["SIN(", "SIN(vo va freq td theta phase)"],
  ["PWL(", "PWL(t1 v1 t2 v2 …)"],
  ["EXP(", "EXP(v1 v2 td1 tau1 td2 tau2)"],
  ["SFFM(", "SFFM(vo va fc mdi fs)"],
  ["AC", "AC magnitude [phase]"],
  ["DC", "DC value"],
];

const MODEL_TYPES = ["D", "NPN", "PNP", "NMOS", "PMOS", "NJF", "PJF", "SW", "CSW", "R", "C"];
const FUNCS = ["V(", "I(", "abs(", "sqrt(", "exp(", "ln(", "log(", "sin(", "cos(", "tan(", "min(", "max(", "pow(", "u(", "uramp(", "pwl(", "ternary_fcn("];

const words = (list: [string, string][], type: string): Completion[] => list.map(([label, detail]) => ({ label, detail, type }));

export function spiceCompletions(getNodes: () => string[]) {
  return (ctx: CompletionContext): CompletionResult | null => {
    const line = ctx.state.doc.lineAt(ctx.pos);
    const before = line.text.slice(0, ctx.pos - line.from);
    const word = ctx.matchBefore(/[.\w(@[\]]*$/);
    if (!word || (word.from === word.to && !ctx.explicit)) return null;
    const atStart = before.trimStart() === word.text && /^\s*$/.test(line.text.slice(0, word.from - line.from));
    if (atStart) {
      if (word.text.startsWith(".")) return { from: word.from, options: words(DOT, "keyword"), validFor: /^\.\w*$/ };
      return { from: word.from, options: words(ELEMENTS, "class") };
    }
    if (/^\s*\.model\s+\S+\s+\w*$/i.test(before)) return { from: word.from, options: MODEL_TYPES.map((label) => ({ label, type: "type" })) };
    const nodes = getNodes().map((label) => ({ label, type: "variable", detail: "node" }));
    return {
      from: word.from,
      options: [...words(WAVES, "function"), ...FUNCS.map((label) => ({ label, type: "function" })), ...nodes],
    };
  };
}
