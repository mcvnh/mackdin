import { useMemo } from "react";
import { useStore } from "../store/store";
import { kicadNetlist } from "../model/kicad";
import { download } from "../results/data";
import { Modal } from "./Modals";
import { Icon } from "./Icon";

const fileName = (title: string) => `${title.replace(/[^\w-]+/g, "-").replace(/^-|-$/g, "") || "circuit"}.net`;

/** Export the circuit as a KiCad netlist, to lay it out as a printed circuit board. */
export function KicadModal() {
  const circuit = useStore((s) => s.circuit);
  const set = useStore((s) => s.set);
  const res = useMemo(() => kicadNetlist(circuit), [circuit]);

  return (
    <Modal title="Export for PCB (KiCad)" className="share-modal kicad-modal">
      <p>
        Downloads a KiCad netlist: the board's parts, each with a footprint, and how they connect. Lay out the tracks and make the Gerber files for a PCB maker in{" "}
        <a href="https://www.kicad.org" target="_blank" rel="noopener noreferrer">
          KiCad
        </a>{" "}
        (free).
      </p>
      <p className="muted small">
        {res.parts} part{res.parts === 1 ? "" : "s"} on {res.nets} net{res.nets === 1 ? "" : "s"}.
        {res.omitted.length ? ` Meters and probes are left out (${res.omitted.join(", ")}).` : ""} Supplies, switches and other parts that sit off the board become connectors.
      </p>
      {res.warnings.map((w) => (
        <p key={w} className="note">
          {w}
        </p>
      ))}
      <ol className="kicad-steps">
        <li>In KiCad, open the PCB Editor with a new board.</li>
        <li>
          Choose <b>File → Import → Netlist…</b>, pick the downloaded file and click <b>Update PCB</b>.
        </li>
        <li>Place the parts, route the tracks, then run <b>Inspect → Design Rules Checker</b>.</li>
        <li>
          Choose <b>File → Fabrication Outputs → Gerbers</b> and <b>Drill Files</b>, and send them to a PCB maker.
        </li>
      </ol>
      <div className="btn-row end">
        <button className="btn" onClick={() => set({ modal: null })}>
          Cancel
        </button>
        <button className="btn primary" disabled={!res.parts} onClick={() => download(fileName(circuit.title), res.text)}>
          <Icon name="download" size={14} />
          Download .net
        </button>
      </div>
    </Modal>
  );
}
