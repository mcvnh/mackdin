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
  { value: "D1N5819", label: "1N5819 Schottky", text: ".model D1N5819 D(Is=31.7u Rs=51m N=1.373 Cjo=110p M=0.35 Eg=0.69 Xti=2 Bv=40 Ibv=1m)" },
  { value: "DIDEAL", label: "Ideal-ish diode", text: ".model DIDEAL D(Is=1e-14 N=0.05 Rs=1m)" },
];

export const SCHOTTKY: DeviceModel[] = [DIODES[2]];

export const LED_COLORS: Record<string, { is: string; color: string }> = {
  red: { is: "1e-22", color: "#ef4444" },
  yellow: { is: "1e-24", color: "#eab308" },
  green: { is: "1e-26", color: "#22c55e" },
  blue: { is: "1e-35", color: "#3b82f6" },
  white: { is: "1e-35", color: "#e5e7eb" },
};

export const NPN: DeviceModel[] = [
  { value: "Q2N3904", label: "2N3904", text: ".model Q2N3904 NPN(Is=6.734f Xti=3 Eg=1.11 Vaf=74.03 Bf=416.4 Ne=1.259 Ise=6.734f Ikf=66.78m Xtb=1.5 Br=0.7371 Nc=2 Isc=0 Ikr=0 Rc=1 Cjc=3.638p Mjc=0.3085 Vjc=0.75 Fc=0.5 Cje=4.493p Mje=0.2593 Vje=0.75 Tr=239.5n Tf=301.2p Itf=0.4 Vtf=4 Xtf=2 Rb=10)" },
  { value: "Q2N2222", label: "2N2222", text: ".model Q2N2222 NPN(Is=14.34f Xti=3 Eg=1.11 Vaf=74.03 Bf=255.9 Ne=1.307 Ise=14.34f Ikf=0.2847 Xtb=1.5 Br=6.092 Nc=2 Isc=0 Ikr=0 Rc=1 Cjc=7.306p Mjc=0.3416 Vjc=0.75 Fc=0.5 Cje=22.01p Mje=0.377 Vje=0.75 Tr=46.91n Tf=411.1p Itf=0.6 Vtf=1.7 Xtf=3 Rb=10)" },
  { value: "QNPN", label: "Generic NPN (β=100)", text: ".model QNPN NPN(Bf=100 Vaf=100)" },
];

export const PNP: DeviceModel[] = [
  { value: "Q2N3906", label: "2N3906", text: ".model Q2N3906 PNP(Is=1.41f Xti=3 Eg=1.11 Vaf=18.7 Bf=180.7 Ne=1.5 Ise=0 Ikf=80m Xtb=1.5 Br=4.977 Nc=2 Isc=0 Ikr=0 Rc=2.5 Cjc=9.728p Mjc=0.5776 Vjc=0.75 Fc=0.5 Cje=8.063p Mje=0.3677 Vje=0.75 Tr=33.42n Tf=179.3p Itf=0.4 Vtf=4 Xtf=6 Rb=10)" },
  { value: "QPNP", label: "Generic PNP (β=100)", text: ".model QPNP PNP(Bf=100 Vaf=100)" },
];

export const NMOS: DeviceModel[] = [
  { value: "MNMOS", label: "Generic NMOS (level 1)", text: ".model MNMOS NMOS(Level=1 Vto=1 Kp=20m Lambda=0.01)" },
  { value: "M2N7000", label: "2N7000 (level-1 approx.)", text: ".model M2N7000 NMOS(Level=1 Vto=2.1 Kp=0.1 Lambda=0.01 Rd=1 Rs=0.5 Cgso=20p Cgdo=5p)" },
  { value: "N90", label: "90 nm NMOS (BSIM4)", text: "", include: "modelcard.CMOS90" },
];

export const PMOS: DeviceModel[] = [
  { value: "MPMOS", label: "Generic PMOS (level 1)", text: ".model MPMOS PMOS(Level=1 Vto=-1 Kp=20m Lambda=0.01)" },
  { value: "MBS250", label: "BS250 (level-1 approx.)", text: ".model MBS250 PMOS(Level=1 Vto=-2.5 Kp=0.05 Lambda=0.01 Rd=2 Rs=1)" },
  { value: "P90", label: "90 nm PMOS (BSIM4)", text: "", include: "modelcard.CMOS90" },
];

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
