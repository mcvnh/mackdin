/**
 * Smooth versions of max(0,u) and min(a,b) for behavioural sources. Hard corners (max, min, ?:) give
 * Newton a slope that jumps, and the operating point then needs gmin/source stepping or fails; these
 * are exact a few eps away from the corner and rounded within it.
 */
export const softRamp = (u: string, eps: number) => `(0.5*((${u})+sqrt((${u})*(${u})+${eps * eps})))`;
export const softMin = (a: string, b: string, eps: number) => `(0.5*((${a})+(${b})-sqrt(((${a})-(${b}))*((${a})-(${b}))+${eps * eps})))`;

/**
 * A linear regulator's pass element: holds OUT at vset above REF while IN is more than drop above
 * OUT, up to ilim. An error amplifier (gm amperes of output per volt of error, one pole at 16 kHz
 * with a zero that keeps it stable into any output capacitor) charges node x, one volt per ampere;
 * junction diodes clamp it at the current limit and stop it going negative, and the current through
 * the last one is copied to the output. The solver steps diodes carefully, so unlike a hard corner in
 * a formula this converges from no load to a short. The amplifier gives at most REG_DRIVE amperes:
 * whatever it gives beyond the limit goes into the limiting diode, whose own drop is added to the
 * limit, so the drive has to be bounded and that diode stiff. The offset cancels the two diodes' drops.
 */
export const regPass = (b: string, vin: string, vout: string, ref: string, vset: string, drop: string, ilim: string, gm: number, steps = false, zero = "8m"): string[] => [
  // one formula inside another costs ngspice several times more to differentiate than two in a row
  ...(steps
    ? [
        `${b}_a ${b}_a 0 V=V(${vout})-V(${ref})-(${vset})`,
        `${b}_d ${b}_d 0 V=V(${vin})-V(${vout})-${drop}`,
        `${b}_m ${b}_m 0 V=${softMin(`-V(${b}_a)`, `V(${b}_d)`, 0.01)}`,
        `${b}_e 0 ${b}_x I=${softMin(`${gm}*V(${b}_m)`, `${REG_DRIVE}`, 2)}`,
      ]
    : [`${b}_e 0 ${b}_x I=${softMin(`${gm}*${softMin(`${vset}-(V(${vout})-V(${ref}))`, `V(${vin})-V(${vout})-${drop}`, 0.01)}`, `${REG_DRIVE}`, 2)}`]),
  `R${b}_x ${b}_x 0 1`,
  `C${b}_x ${b}_x ${b}_z 62.5u`,
  `R${b}_z ${b}_z 0 ${zero}`,
  `D${b}_h ${b}_x ${b}_h OC_REGLIM`,
  `V${b}_h ${b}_h ${b}_o ${ilim}`,
  `V${b}_o ${b}_o 0 -12m`,
  `D${b}_l 0 ${b}_x OC_REG`,
  `D${b}_p ${b}_x ${b}_y OC_REG`,
  `R${b}_y ${b}_y ${b}_s 1`,
  `V${b}_s ${b}_s 0 0`,
  `F${b}_p ${vin} ${vout} V${b}_s 1`,
];
const REG_DRIVE = 100;
export const REG_DIODE = ".model OC_REG D(Is=1n N=0.05 Rs=1m)\n.model OC_REGLIM D(Is=1n N=0.05 Rs=50u)";
/** gm for a 0.1 % output change over 1.5 A (LM317, 78xx datasheets: 0.1 % typical, 0.5 % at most). */
export const regGm = (vset: number) => 1250 / vset;
