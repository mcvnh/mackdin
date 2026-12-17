import { useMemo } from "react";
import type { Circuit } from "../model/types";
import { extractNets } from "../model/nets";
import { circuitBounds } from "./hit";
import { PartView } from "./Canvas";

/** A read-only drawing of a whole circuit, scaled to fit its box (examples, thumbnails). */
export function CircuitPreview({ circuit, label }: { circuit: Circuit; label?: string }) {
  const junctions = useMemo(() => extractNets(circuit).junctions, [circuit]);
  const b = circuitBounds(circuit);
  if (!b) return null;
  // room for part names above and values below their symbols
  const pad = 28;
  const vb = `${b.x1 - pad} ${b.y1 - pad} ${b.x2 - b.x1 + pad * 2} ${b.y2 - b.y1 + pad * 2}`;
  return (
    <svg className="circuit-preview" viewBox={vb} preserveAspectRatio="xMidYMid meet" role="img" aria-label={label ?? `Schematic of ${circuit.title}`}>
      {circuit.wires.map((w) => (
        <polyline key={w.id} className="wire" points={w.points.map((p) => `${p.x},${p.y}`).join(" ")} />
      ))}
      {junctions.map((j) => (
        <circle key={`${j.x},${j.y}`} cx={j.x} cy={j.y} r={3.2} className="junction" />
      ))}
      {circuit.parts.map((p) => (
        <PartView key={p.id} part={p} selected={false} />
      ))}
    </svg>
  );
}
