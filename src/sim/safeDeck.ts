/**
 * What a netlist may not hold. A circuit can come from somebody else's link or file, and ngspice runs more
 * than circuits: a `.control` block, or a line that starts with `*#`, is a list of commands. Every netlist
 * passes here on its way to the simulator, whichever text of the circuit it came from.
 */

// ngspice goes by how a line starts, so ".controls" would do too. In a comment only "*#" counts
const COMMANDS = /^\s*(\.(control|endc|shell|exec|lib|inc)|\*#)/i;
/** The simulator's own model files (src/parts/models.ts). */
const OWN_FILE = /^\s*\.include modelcard\.\w+\s*$/i;

/** The first line of a netlist that would run a command or read a file, or null. */
export function commandLine(netlist: string): string | null {
  return netlist.split(/[\r\n\v\f\u0085\u2028\u2029]+/).find((l) => COMMANDS.test(l) && !OWN_FILE.test(l))?.trim() ?? null;
}

export const refusal = (line: string) => `The netlist can't use "${line.slice(0, 40)}": commands to the simulator (.control blocks, lines that start with *#) and files (.include, .lib) are turned off, because a circuit can come from someone else.`;
