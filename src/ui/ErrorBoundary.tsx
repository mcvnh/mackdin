import { Component, type ReactNode } from "react";
import { emptyCircuit } from "../model/types";
import { serialize } from "../io/persist";
import { useStore } from "../store/store";

/**
 * If the editor can't draw the open board, say so and offer a way on. Without this the page would be
 * blank, and blank again on every visit, since the board is autosaved and opened first next time.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  private newBoard = () => {
    useStore.getState().loadCircuit(emptyCircuit());
    this.setState({ failed: false });
  };

  private download = () => {
    const url = URL.createObjectURL(new Blob([serialize(useStore.getState().circuit)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "board.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  render() {
    if (!this.state.failed) return this.props.children;
    // a shared circuit isn't your work: your own board is still there, so go back to it
    if (useStore.getState().viewing)
      return (
        <div className="framed" role="alert">
          <p>This shared circuit can't be shown. Your own board hasn't changed.</p>
          <a className="btn primary" href="/app">
            Open my board
          </a>
        </div>
      );
    return (
      <div className="framed" role="alert">
        <p>Something in this board stopped the editor. A new board replaces it here, so download it first if you want to keep it.</p>
        <button className="btn" onClick={this.download}>
          Download this board
        </button>
        <button className="btn primary" onClick={this.newBoard}>
          Start a new board
        </button>
      </div>
    );
  }
}
