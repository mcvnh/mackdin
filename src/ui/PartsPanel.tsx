import { useEffect, useMemo, useRef, useState } from "react";
import { CATEGORIES, matchModel, searchParams, searchParts } from "../parts/library";
import type { PartDef } from "../parts/types";
import { PartIcon } from "../editor/PartSymbol";
import { useStore } from "../store/store";
import { getDef } from "../parts/library";
import { componentType } from "../parts/user";
import { useComponents } from "../io/components";
import { editComponent, removeComponent } from "./ComponentDialog";

export function PartsPanel() {
  const [q, setQ] = useState("");
  const results = useMemo(() => searchParts(q), [q]);
  const tool = useStore((s) => s.tool);
  const set = useStore((s) => s.set);
  // once a part from the search results lands on the board, clear the search for the next one
  const count = useStore((s) => s.circuit.parts.length);
  const prevCount = useRef(count);
  useEffect(() => {
    if (count > prevCount.current && q && useStore.getState().tool.kind === "place") setQ("");
    prevCount.current = count;
  }, [count]); // eslint-disable-line react-hooks/exhaustive-deps
  const mine = useComponents((s) => s.list);
  const s = q.trim().toLowerCase();
  const myDefs = mine.map((c) => ({ c, d: getDef(componentType(c)) })).filter(({ c }) => !s || `${c.name} ${c.description}`.toLowerCase().includes(s));
  const place = (d: PartDef) => set({ tool: { kind: "place", type: d.type, rot: 0, mirror: false, params: searchParams(d, q) }, selParts: [], selWires: [], drawer: null });

  const myItem = ({ c, d }: (typeof myDefs)[number]) => (
    <li key={c.id}>
      <button
        className={`part-item${tool.kind === "place" && tool.type === d.type ? " active" : ""}`}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData("application/x-mackdin-part", d.type);
          e.dataTransfer.effectAllowed = "copy";
        }}
        onClick={() => place(d)}
        title={`${c.name}${c.description ? `: ${c.description}` : ""} (click to place, or drag onto the canvas)`}
      >
        <PartIcon type={d.type} size={30} />
        <span>{c.name}</span>
      </button>
      <button
        className="info-btn"
        aria-label={`Edit ${c.name}`}
        title={c.spice !== undefined ? "Edit its model" : "Edit its circuit"}
        onClick={() => (c.spice !== undefined ? set({ modal: { kind: "spice", id: c.id } }) : void editComponent(c))}
      >
        ✎
      </button>
      <button className="info-btn" aria-label={`Delete ${c.name}`} title="Delete from My components" onClick={() => void removeComponent(c)}>
        ×
      </button>
    </li>
  );

  const item = (d: PartDef) => (
    <li key={d.type}>
      <button
        className={`part-item${tool.kind === "place" && tool.type === d.type ? " active" : ""}`}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData("application/x-mackdin-part", d.type);
          e.dataTransfer.effectAllowed = "copy";
        }}
        onClick={() => place(d)}
        title={`${d.title}${matchModel(d, q) ? ` (${matchModel(d, q)!.label})` : ""}: click to place, or drag onto the canvas`}
      >
        <PartIcon type={d.type} size={30} />
        <span>
          {matchModel(d, q) ? (
                    <>
                      {matchModel(d, q)!.label} <span className="muted">{d.title}</span>
                    </>
                  ) : (
                    d.title
                  )}
        </span>
      </button>
      <button className="info-btn" aria-label={`About ${d.title}`} title="Part details" onClick={() => set({ modal: { kind: "part", type: d.type } })}>
        i
      </button>
    </li>
  );

  return (
    <aside className="parts-panel" aria-label="Parts">
      <div className="panel-head">
        <input
          className="input"
          type="search"
          placeholder="Search parts (/)"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label="Search parts"
          onKeyDown={(e) => {
            if (e.key === "Enter" && results[0]) {
              place(results[0]);
              // the canvas takes the keys now, so R and M rotate and mirror the part being placed
              (e.target as HTMLInputElement).blur();
            }
          }}
        />
      </div>
      <div className="parts-scroll">
        {!s && (
          <button className="link-btn small pad-x" onClick={() => set({ modal: { kind: "design" }, drawer: null })} title="Work out the values of a common circuit, and put it on the board">
            Design calculators…
          </button>
        )}
        {(myDefs.length > 0 || !s) && (
          <section>
            <h3 className="cat">My components</h3>
            <ul className="part-list">{myDefs.map(myItem)}</ul>
            {!s && (
              <button className="link-btn small pad-x" onClick={() => set({ modal: { kind: "spice" }, drawer: null })} title="Make a component from a manufacturer's SPICE model (.subckt)">
                + Import a SPICE model…
              </button>
            )}
          </section>
        )}
        {q.trim() ? (
          <ul className="part-list">{results.map(item)}</ul>
        ) : (
          CATEGORIES.map((cat) => (
            <section key={cat}>
              <h3 className="cat">{cat}</h3>
              <ul className="part-list">{results.filter((d) => d.category === cat).map(item)}</ul>
            </section>
          ))
        )}
        {!results.length && !myDefs.length && <p className="muted pad">No parts match “{q}”.</p>}
      </div>
    </aside>
  );
}
