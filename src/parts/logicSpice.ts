/** SPICE for logic parts: smooth levels, latches and outputs, shared by the gates, flip-flops and chips. */

/** how far a net is above half of logic high, from 0 to 1 */
export const sig = (net: string, vdd: number) => `(1/(1+exp(-${(40 / Math.max(vdd, 0.1)) * 5}*(V(${net})-${vdd / 2}))))`;

/*
 * Sequential logic. Each latch stores its bit on a 1 nF capacitor: while it loads, a behavioural
 * current source pulls the capacitor to the new value within nanoseconds; while it holds, no
 * current flows at all, so the bit is kept however long the simulator's time step is (a short
 * RC delay would forget its state on steps much longer than the delay). The 1 TΩ leak only gives
 * the node a DC path; it would take minutes to discharge.
 */
export const latch = (name: string, when: string, value: string, reset?: string) => [
  `${name} 0 ${name}d I=${reset ? `(${reset}) ? (-V(${name}d)) : ` : ""}((${when}) ? ((${value})-V(${name}d)) : 0)`,
  `C${name} ${name}d 0 1n`,
  `R${name} ${name}d 0 1T`,
];
export const hi = (net: string, vdd: number) => `(V(${net}) > ${vdd / 2})`;
export const bit = (latchName: string) => `(V(${latchName}d) > 0.5)`;
/** a 50 Ω logic output driving `net` to vdd × (0 or 1) */
export const drive = (name: string, net: string, vdd: number, expr: string) => [`${name} ${name} 0 V=${vdd}*((${expr}) ? 1 : 0)`, `R${name} ${name} ${net} 50`];
/**
 * A reset input, seen 10 ns late as on a real chip, on the net it returns. A counter is often reset by its own
 * outputs. Without the delay the reset ends while the first bit is still changing, at the very level where it ends,
 * and the solver finds no way on.
 */
export const lateReset = (name: string, net: string): { net: string; lines: string[] } => ({ net: `${name}d`, lines: [`R${name} ${net} ${name}d 1k`, `C${name} ${name}d 0 10p`] });
