import { useMemo } from "react";
import { exportLtspice, type LtspiceFile } from "../io/ltspiceExport";
import { download } from "../results/data";
import { useStore } from "../store/store";
import { Icon } from "./Icon";
import { Modal } from "./Modals";

/** Save the open circuit as an LTspice schematic. */
export function LtspiceModal() {
  const circuit = useStore((s) => s.circuit);
  const set = useStore((s) => s.set);
  const { file, error } = useMemo((): { file?: LtspiceFile; error?: string } => {
    try {
      return { file: exportLtspice(circuit) };
    } catch (e) {
      return { error: (e as Error).message };
    }
  }, [circuit]);

  return (
    <Modal title="Export to LTspice" className="share-modal">
      <p>
        Downloads “{circuit.title}” as a schematic (.asc) for{" "}
        <a href="https://www.analog.com/en/resources/design-tools-and-calculators/ltspice-simulator.html" target="_blank" rel="noopener noreferrer">
          LTspice
        </a>
        , with its wires, values, models and analysis.
      </p>
      {file?.notes.map((n) => (
        <p key={n} className="note">
          {n}
        </p>
      ))}
      {error && <p className="error-text">{error}</p>}
      <p className="muted small">MackDin and LTspice are different simulators, so results can differ a little.</p>
      <div className="btn-row end">
        <button className="btn" onClick={() => set({ modal: null })}>
          Cancel
        </button>
        <button
          className="btn primary"
          disabled={!file}
          onClick={() => {
            download(`${circuit.title.replace(/[^\w-]+/g, "-").replace(/^-|-$/g, "") || "circuit"}.asc`, file!.text);
            set({ modal: null });
          }}
        >
          <Icon name="download" size={14} />
          Download .asc
        </button>
      </div>
    </Modal>
  );
}
