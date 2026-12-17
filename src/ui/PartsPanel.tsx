import { useEffect, useMemo, useRef, useState } from "react";
import { CATEGORIES, searchParts } from "../parts/library";
import type { PartDef } from "../parts/types";
import { PartIcon } from "../editor/PartSymbol";
import { useStore } from "../store/store";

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
  const place = (d: PartDef) => set({ tool: { kind: "place", type: d.type, rot: 0, mirror: false }, selParts: [], selWires: [], drawer: null });

  const item = (d: PartDef) => (
    <li key={d.type}>
      <button
        className={`part-item${tool.kind === "place" && tool.type === d.type ? " active" : ""}`}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData("application/x-opencircuit-part", d.type);
          e.dataTransfer.effectAllowed = "copy";
        }}
        onClick={() => place(d)}
        title={`${d.title}: click to place, or drag onto the canvas`}
      >
        <PartIcon type={d.type} size={30} />
        <span>{d.title}</span>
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
            if (e.key === "Enter" && results[0]) place(results[0]);
          }}
        />
      </div>
      <div className="parts-scroll">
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
        {!results.length && <p className="muted pad">No parts match “{q}”.</p>}
      </div>
    </aside>
  );
}
