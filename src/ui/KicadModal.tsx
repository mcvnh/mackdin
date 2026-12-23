import { useMemo, useState } from "react";
import { useStore } from "../store/store";
import { bomCsv, kicadNetlist, type Mount, type PartStress } from "../model/kicad";
import { useTranStats } from "../sim/useTranStats";
import { dissipation, partVoltage } from "../model/power";
import { extractNets } from "../model/nets";
import { download } from "../results/data";
import { Modal } from "./Modals";
import { Icon } from "./Icon";

const fileName = (title: string) => `${title.replace(/[^\w-]+/g, "-").replace(/^-|-$/g, "") || "circuit"}.net`;

/** Export the circuit as a KiCad netlist, to lay it out as a printed circuit board. */
export function KicadModal() {
  const circuit = useStore((s) => s.circuit);
  const set = useStore((s) => s.set);
  const [mount, setMountState] = useState<Mount>(() => (localStorage.getItem("mackdin:pcbMount") === "smd" ? "smd" : "tht"));
  const setMount = (m: Mount) => {
    localStorage.setItem("mackdin:pcbMount", m);
    setMountState(m);
  };
  // what each part has to take, to size it: the transient run once settled, else the operating point
  const tran = useTranStats();
  const liveOp = useStore((s) => (s.live ? s.liveOp : null));
  const stress = useMemo(() => {
    const m = new Map<string, PartStress>();
    if (tran) {
      for (const [id, st] of tran.parts) m.set(id, { pAvg: st.pAvg, iRms: st.iRms, vMax: Math.max(Math.abs(st.vMax ?? 0), Math.abs(st.vMin ?? 0)) });
    } else if (liveOp) {
      const nets = extractNets(circuit);
      for (const p of circuit.parts) {
        const pins = nets.pinNets.get(p.id);
        const v = partVoltage(pins, liveOp.nodeV);
        m.set(p.id, { pAvg: dissipation(pins, liveOp.nodeV, liveOp.partI[p.id], liveOp.pinI?.[p.id]), iRms: liveOp.partI[p.id] === undefined ? undefined : Math.abs(liveOp.partI[p.id]), vMax: v === undefined ? undefined : Math.abs(v) });
      }
    }
    return m;
  }, [tran, liveOp, circuit]);
  const res = useMemo(() => kicadNetlist(circuit, { mount, stress }), [circuit, mount, stress]);
  const sizedFrom = tran ? (tran.basis === "running" ? "the running simulation" : "the transient run") : liveOp ? "the live operating point" : null;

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
        {res.omitted.length ? ` Meters and probes are left out (${res.omitted.join(", ")}).` : ""} Supplies, switches and other parts that sit off the board become connectors.{" "}
        {sizedFrom ? `Resistor, capacitor, inductor and heatsink sizes come from ${sizedFrom}.` : "Run a simulation first to size resistors, capacitors, inductors and heatsinks from the real power, current and voltage."}
      </p>
      <div className="kicad-mount">
        <span className="lbl">Default footprints</span>
        <div className="seg small" role="radiogroup" aria-label="Default footprints">
          <button role="radio" aria-checked={mount === "tht"} className={mount === "tht" ? "on" : ""} onClick={() => setMount("tht")} title="Through-hole: easy to solder by hand">
            Through-hole
          </button>
          <button role="radio" aria-checked={mount === "smd"} className={mount === "smd" ? "on" : ""} onClick={() => setMount("smd")} title="Surface mount: 0805 passives, SOT-23 transistors, SOIC ICs">
            SMD
          </button>
        </div>
        <span className="muted small">A part's own footprint (properties panel → PCB) wins.</span>
      </div>
      {res.table.length > 0 && (
        <div className="kicad-table-wrap">
          <table className="kicad-table">
            <thead>
              <tr>
                <th>Ref</th>
                <th>Value</th>
                <th>Footprint</th>
                <th>Rating</th>
              </tr>
            </thead>
            <tbody>
              {res.table.map((r) => (
                <tr key={r.ref}>
                  <td>{r.ref}</td>
                  <td>{r.value}</td>
                  <td className="mono" title={r.footprint}>
                    {r.footprint.split(":").pop()}
                  </td>
                  <td>{[r.tolerance, r.voltage, r.power].filter(Boolean).join(", ")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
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
        <button className="btn" disabled={!res.parts} onClick={() => download(fileName(circuit.title).replace(/\.net$/, "-bom.csv"), bomCsv(res.table), "text/csv")} title="Bill of materials: reference, value, footprint, quantity, tolerance, voltage, power, MPN">
          <Icon name="download" size={14} />
          BOM (.csv)
        </button>
        <button className="btn primary" disabled={!res.parts} onClick={() => download(fileName(circuit.title), res.text)}>
          <Icon name="download" size={14} />
          Download .net
        </button>
      </div>
    </Modal>
  );
}
