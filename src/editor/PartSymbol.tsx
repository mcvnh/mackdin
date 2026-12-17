import { memo } from "react";
import { getDef, symbolFor } from "../parts/library";

/**
 * Draws a symbol in local coordinates (caller applies the transform). Pass the part's `rot` and
 * `mirror` to keep its lettering readable: each text is turned back so it reads left to right.
 */
export const SymbolShapes = memo(function SymbolShapes({ type, params, rot = 0, mirror = false }: { type: string; params: Record<string, string>; rot?: number; mirror?: boolean }) {
  const s = symbolFor(type, params);
  const upright = rot % 4 !== 0 || mirror;
  return (
    <>
      {s.paths.map((d, i) => (
        <path key={`p${i}`} d={d} className="sym-stroke" />
      ))}
      {s.fills?.map((d, i) => (
        <path key={`f${i}`} d={d} className="sym-fill" />
      ))}
      {s.lit?.map((l, i) => (
        <path key={`l${i}`} d={l.d} fill={l.color} className="sym-lit" />
      ))}
      {s.circles?.map((c, i) => (
        <circle key={`c${i}`} cx={c.cx} cy={c.cy} r={c.r} className={c.fill ? "sym-fill" : "sym-stroke"} />
      ))}
      {s.texts?.map((t, i) => {
        const size = t.size ?? 10;
        if (!upright)
          return (
            <text key={`t${i}`} x={t.x} y={t.y} fontSize={size} textAnchor="middle" className="sym-text">
              {t.t}
            </text>
          );
        // turn the text about its own centre (the baseline sits about 0.35 em below it)
        const cy = t.y - size * 0.35;
        return (
          <text key={`t${i}`} transform={`translate(${t.x} ${cy}) scale(${mirror ? -1 : 1} 1) rotate(${-rot * 90})`} fontSize={size} textAnchor="middle" dominantBaseline="central" className="sym-text">
            {t.t}
          </text>
        );
      })}
    </>
  );
});

/** A standalone symbol icon, auto-fitted, for lists and detail pages. */
export function PartIcon({ type, size = 40, params }: { type: string; size?: number; params?: Record<string, string> }) {
  const def = getDef(type);
  const b = def.box;
  const pad = 6;
  const w = Math.max(b.w, 20) + pad * 2;
  const h = Math.max(b.h, 20) + pad * 2;
  const cx = b.x + b.w / 2;
  const cy = b.y + b.h / 2;
  const side = Math.max(w, h);
  return (
    <svg width={size} height={size} viewBox={`${cx - side / 2} ${cy - side / 2} ${side} ${side}`} className="part-icon" aria-hidden>
      <SymbolShapes type={type} params={params ?? {}} />
      {(type === "label" || type === "port") && (
        <text x={8} y={4} fontSize={10} className="sym-text">
          {type === "port" ? "pin" : "net"}
        </text>
      )}
    </svg>
  );
}
