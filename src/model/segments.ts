import type { Pt } from "./types";

/**
 * Finds which straight lines a place could be on, and which places a line could pass, without trying them
 * all: they are kept by row and by column. What comes back still has to be checked for its ends.
 */
const put = (m: Map<number, number[]>, k: number, v: number) => {
  const l = m.get(k);
  if (l) l.push(v);
  else m.set(k, [v]);
};
const NONE: number[] = [];

export class SegmentIndex {
  private rows = new Map<number, number[]>();
  private columns = new Map<number, number[]>();
  private slanted: number[] = [];

  add(a: Pt, b: Pt, id: number) {
    if (a.x === b.x) put(this.columns, a.x, id);
    else if (a.y === b.y) put(this.rows, a.y, id);
    else this.slanted.push(id);
  }
  /** calls back with each line that this place may be on */
  near(p: Pt, f: (id: number) => void) {
    for (const l of [this.columns.get(p.x), this.rows.get(p.y), this.slanted]) for (const id of l ?? NONE) f(id);
  }
}

export class PointIndex {
  private rows = new Map<number, number[]>();
  private columns = new Map<number, number[]>();
  private all: number[] = [];

  add(p: Pt, id: number) {
    put(this.columns, p.x, id);
    put(this.rows, p.y, id);
    this.all.push(id);
  }
  /** the places that may be on the line from a to b */
  near(a: Pt, b: Pt): number[] {
    return (a.x === b.x ? this.columns.get(a.x) : a.y === b.y ? this.rows.get(a.y) : this.all) ?? NONE;
  }
}
