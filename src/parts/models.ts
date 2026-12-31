/**
 * Device models. Parameters are the widely published vendor SPICE models
 * (or simplified level-1 approximations where marked).
 */
export interface DeviceModel {
  value: string;
  label: string;
  text: string; // full .model line
  include?: string;
}

export const DIODES: DeviceModel[] = [
  { value: "D1N4148", label: "1N4148 small-signal", text: ".model D1N4148 D(Is=2.52n Rs=0.568 N=1.752 Cjo=4p M=0.4 Tt=20n Bv=100 Ibv=100u)" },
  { value: "D1N4001", label: "1N4001 rectifier", text: ".model D1N4001 D(Is=14.11n N=1.984 Rs=33.89m Ikf=94.81 Xti=3 Eg=1.11 Cjo=25.89p M=0.44 Vj=0.3245 Fc=0.5 Bv=75 Ibv=10u Tt=5.7u)" },
  { value: "D1N4007", label: "1N4007 rectifier, 1000 V", text: ".model D1N4007 D(Is=14.11n N=1.984 Rs=33.89m Ikf=94.81 Xti=3 Eg=1.11 Cjo=25.89p M=0.44 Vj=0.3245 Fc=0.5 Bv=1200 Ibv=10u Tt=5.7u)" },
  { value: "D1N5819", label: "1N5819 Schottky", text: ".model D1N5819 D(Is=31.7u Rs=51m N=1.373 Cjo=110p M=0.35 Eg=0.69 Xti=2 Bv=40 Ibv=1m)" },
  { value: "DIDEAL", label: "Ideal-ish diode", text: ".model DIDEAL D(Is=1e-14 N=0.05 Rs=1m)" },
];

export const SCHOTTKY: DeviceModel[] = DIODES.filter((d) => d.value === "D1N5819");

/**
 * LED colours, with forward voltages at 20 mA typical of datasheets: red 1.85 V, yellow 2.03 V,
 * green 2.21 V, blue and white 3.2 V. ngspice silently raises any `Is` below 1e-28 to 1e-28, so a
 * higher voltage has to come from N and Rs, not from a smaller Is.
 *
 * Eg sets only how the voltage moves with temperature (nothing changes at 27 °C): about -2 mV/°C for
 * red, yellow and green, and -3 mV/°C for blue and white. It is fitted to that, not the material's
 * band gap. Without it ngspice uses silicon's 1.11, and the voltage rises with heat.
 */
export const LED_COLORS: Record<string, { is: string; n: string; rs: string; eg: string; color: string }> = {
  red: { is: "1e-22", n: "1.5", rs: "2", eg: "2.34", color: "#ef4444" },
  yellow: { is: "1e-24", n: "1.5", rs: "2", eg: "2.51", color: "#eab308" },
  green: { is: "1e-26", n: "1.5", rs: "2", eg: "2.69", color: "#22c55e" },
  blue: { is: "1e-24", n: "2.3", rs: "7", eg: "3.88", color: "#3b82f6" },
  white: { is: "1e-24", n: "2.3", rs: "7", eg: "3.88", color: "#e5e7eb" },
};

/** The diode model of an LED colour (red if unknown): its name and its .model line. */
export function ledModel(color: string): { name: string; text: string } {
  const key = color in LED_COLORS ? color : "red";
  const { is, n, rs, eg } = LED_COLORS[key];
  const name = `DLED_${key}`.toUpperCase();
  return { name, text: `.model ${name} D(Is=${is} N=${n} Rs=${rs} Eg=${eg} Cjo=20p Bv=5 Ibv=10u)` };
}

export const NPN: DeviceModel[] = [
  { value: "Q2N3904", label: "2N3904", text: ".model Q2N3904 NPN(Is=6.734f Xti=3 Eg=1.11 Vaf=74.03 Bf=416.4 Ne=1.259 Ise=6.734f Ikf=66.78m Xtb=1.5 Br=0.7371 Nc=2 Isc=0 Ikr=0 Rc=1 Cjc=3.638p Mjc=0.3085 Vjc=0.75 Fc=0.5 Cje=4.493p Mje=0.2593 Vje=0.75 Tr=239.5n Tf=301.2p Itf=0.4 Vtf=4 Xtf=2 Rb=10)" },
  { value: "Q2N2222", label: "2N2222", text: ".model Q2N2222 NPN(Is=14.34f Xti=3 Eg=1.11 Vaf=74.03 Bf=255.9 Ne=1.307 Ise=14.34f Ikf=0.2847 Xtb=1.5 Br=6.092 Nc=2 Isc=0 Ikr=0 Rc=1 Cjc=7.306p Mjc=0.3416 Vjc=0.75 Fc=0.5 Cje=22.01p Mje=0.377 Vje=0.75 Tr=46.91n Tf=411.1p Itf=0.6 Vtf=1.7 Xtf=3 Rb=10)" },
  { value: "QNPN", label: "Generic NPN (β=100)", text: ".model QNPN NPN(Bf=100 Vaf=100)" },
];

export const PNP: DeviceModel[] = [
  { value: "Q2N3906", label: "2N3906", text: ".model Q2N3906 PNP(Is=1.41f Xti=3 Eg=1.11 Vaf=18.7 Bf=180.7 Ne=1.5 Ise=0 Ikf=80m Xtb=1.5 Br=4.977 Nc=2 Isc=0 Ikr=0 Rc=2.5 Cjc=9.728p Mjc=0.5776 Vjc=0.75 Fc=0.5 Cje=8.063p Mje=0.3677 Vje=0.75 Tr=33.42n Tf=179.3p Itf=0.4 Vtf=4 Xtf=6 Rb=10)" },
  { value: "QPNP", label: "Generic PNP (β=100)", text: ".model QPNP PNP(Bf=100 Vaf=100)" },
];

/**
 * Limits of the bipolar transistors above, from their datasheets: collector-emitter voltage with the
 * base open (V_CEO) and collector current. Makers differ on the 2N2222's current (600 to 800 mA):
 * the lower one. Its A version takes 40 V.
 */
export const BJT_MAX: Record<string, { vceo: number; ic: number }> = {
  Q2N3904: { vceo: 40, ic: 0.2 },
  Q2N2222: { vceo: 30, ic: 0.6 },
  Q2N3906: { vceo: 40, ic: 0.2 },
};

export const NMOS: DeviceModel[] = [
  { value: "MNMOS", label: "Generic NMOS (level 1)", text: ".model MNMOS NMOS(Level=1 Vto=1 Kp=20m Lambda=0.01)" },
  { value: "M2N7000", label: "2N7000 (level-1 approx.)", text: ".model M2N7000 NMOS(Level=1 Vto=2.1 Kp=0.1 Lambda=0.01 Rd=1 Rs=0.5 Cgso=20p Cgdo=5p)" },
  { value: "IRLZ44N", label: "IRLZ44N logic-level, 55 V (approx.)", text: ".model IRLZ44N VDMOS(Vto=1.5 Kp=56 Rd=14m Rs=6m Rg=2 Cgdmax=1.2n Cgdmin=150p Cgs=1.55n Cjo=1.45n M=0.5 Vj=0.75 Is=10p Rb=5m Bv=55 Tt=80n)" },
  { value: "IRF540N", label: "IRF540N, 100 V (approx.)", text: ".model IRF540N VDMOS(Vto=3 Kp=25 Rd=20m Rs=7m Rg=2 Cgdmax=1n Cgdmin=100p Cgs=1.12n Cjo=1.15n M=0.5 Vj=0.75 Is=10p Rb=5m Bv=100 Tt=110n)" },
  { value: "AO3400A", label: "AO3400A logic-level, 30 V SOT-23 (approx.)", text: ".model AO3400A VDMOS(Vto=1.05 Kp=96 Rd=13.8m Rs=3m Rg=3 Cgdmax=300p Cgdmin=50p Cgs=580p Cjo=115p M=0.5 Vj=0.75 Is=10p Rb=20m Bv=30 Tt=8n)" },
  { value: "N90", label: "90 nm NMOS (BSIM4)", text: "", include: "modelcard.CMOS90" },
];

export const PMOS: DeviceModel[] = [
  { value: "MPMOS", label: "Generic PMOS (level 1)", text: ".model MPMOS PMOS(Level=1 Vto=-1 Kp=20m Lambda=0.01)" },
  { value: "MBS250", label: "BS250 (level-1 approx.)", text: ".model MBS250 PMOS(Level=1 Vto=-2.5 Kp=0.05 Lambda=0.01 Rd=2 Rs=1)" },
  { value: "IRF9540N", label: "IRF9540N, −100 V (approx.)", text: ".model IRF9540N VDMOS(pchan Vto=-3 Kp=4 Rd=65m Rs=16m Rg=2 Cgdmax=1.5n Cgdmin=240p Cgs=1.06n Cjo=940p M=0.5 Vj=0.75 Is=10p Rb=10m Bv=100 Tt=150n)" },
  { value: "AO3401A", label: "AO3401A logic-level, −30 V SOT-23 (approx.)", text: ".model AO3401A VDMOS(pchan Vto=-0.9 Kp=27 Rd=31m Rs=6m Rg=8 Cgdmax=300p Cgdmin=55p Cgs=590p Cjo=115p M=0.5 Vj=0.75 Is=10p Rb=30m Bv=30 Tt=11n)" },
  { value: "P90", label: "90 nm PMOS (BSIM4)", text: "", include: "modelcard.CMOS90" },
];

/**
 * The power MOSFETs above: models fitted to the datasheets' threshold, on-resistance and
 * capacitances (typical where given), with their limits and package. idCont: continuous drain
 * current with the case or board kept cool.
 */
export const POWER_MOS: Record<string, { vds: number; vgs: number; idCont: number; pkg: "TO-220" | "SOT-23" }> = {
  IRLZ44N: { vds: 55, vgs: 16, idCont: 47, pkg: "TO-220" },
  IRF540N: { vds: 100, vgs: 20, idCont: 33, pkg: "TO-220" },
  AO3400A: { vds: 30, vgs: 12, idCont: 5.7, pkg: "SOT-23" },
  IRF9540N: { vds: 100, vgs: 20, idCont: 23, pkg: "TO-220" },
  AO3401A: { vds: 30, vgs: 12, idCont: 4, pkg: "SOT-23" },
};

/* JFETs: level-1 (Shichman-Hodges) approximations of the vendor models. As in SPICE, Vto is the
 * pinch-off voltage and is negative for both channel types (depletion mode). */
export const NJF: DeviceModel[] = [
  { value: "J2N3819", label: "2N3819 (approx.)", text: ".model J2N3819 NJF(Vto=-3 Beta=1.304m Lambda=2.25m Rd=1 Rs=1 Cgs=2.414p Cgd=1.6p Pb=1 Is=33.57f Fc=0.5)" },
  { value: "J2N5457", label: "2N5457 (approx.)", text: ".model J2N5457 NJF(Vto=-1.372 Beta=1.125m Lambda=2.3m Rd=1 Rs=1 Cgs=2.35p Cgd=2.35p Pb=1 Is=181.3f Fc=0.5)" },
  { value: "JNJF", label: "Generic N-JFET", text: ".model JNJF NJF(Vto=-2 Beta=1m Lambda=0.01)" },
];

export const PJF: DeviceModel[] = [
  { value: "J2N5460", label: "2N5460 (approx.)", text: ".model J2N5460 PJF(Vto=-2.7 Beta=1.1m Lambda=7m Rd=1 Rs=1 Cgs=6p Cgd=6p Pb=1 Is=0.1p Fc=0.5)" },
  { value: "JPJF", label: "Generic P-JFET", text: ".model JPJF PJF(Vto=-2 Beta=1m Lambda=0.01)" },
];

export const opts =(ms: DeviceModel[]) => ms.map((m) => ({ value: m.value, label: m.label }));
