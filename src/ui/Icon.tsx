/** Small 24×24 line icons for the toolbar (stroke uses currentColor). */
const PATHS = {
  new: "M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8Z M14 3v5h5 M12 11v6 M9 14h6",
  open: "M3 7a1 1 0 0 1 1-1h5l2 2h8a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1Z",
  save: "M5 4h11l3 3v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1Z M8 4v5h7V4 M8 20v-6h8v6",
  download: "M12 4v11 M7 10l5 5 5-5 M5 20h14",
  pcb: "M4 4h16v16H4Z M8 8h.01 M8 8v4h4 M16 16h.01 M16 16v-4h-4 M8 16h.01 M16 8h.01",
  perfboard: "M4 4h16v16H4Z M8 8h.01 M12 8h.01 M16 8h.01 M8 12h.01 M16 12h.01 M8 16h.01 M12 16h.01 M16 16h.01 M12 12h.01",
  examples: "M4 5h6a2 2 0 0 1 2 2v13a2 2 0 0 0-2-2H4Z M20 5h-6a2 2 0 0 0-2 2v13a2 2 0 0 1 2-2h6Z",
  undo: "M9 14 4 9l5-5 M4 9h10a6 6 0 0 1 0 12h-3",
  redo: "M15 14l5-5-5-5 M20 9H10a6 6 0 0 0 0 12h3",
  select: "M5 3l14 8-6 1.5L10 19Z",
  wire: "M4 18h6V6h10 M4 18a1.5 1.5 0 1 0 0 .01 M20 6a1.5 1.5 0 1 0 0 .01",
  rotate: "M20 12a8 8 0 1 1-2.3-5.7 M20 4v4h-4",
  alignRow: "M3 12h3 M10 12h4 M18 12h3 M6 8h4v8H6Z M14 5h4v14h-4Z",
  alignColumn: "M12 3v3 M12 10v4 M12 18v3 M8 6h8v4H8Z M5 14h14v4H5Z",
  spaceAcross: "M4 4v16 M20 4v16 M9 8h6v8H9Z",
  spaceDown: "M4 4h16 M4 20h16 M8 9h8v6H8Z",
  mirror: "M12 3v18 M9 6 3 18h6Z M15 6l6 12h-6Z",
  fit: "M4 9V4h5 M15 4h5v5 M20 15v5h-5 M9 20H4v-5",
  share: "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1 M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
  idea: "M9 18h6 M10 21h4 M12 3a6 6 0 0 0-3.5 10.9c.6.4 1 1.1 1 1.8V16h5v-.3c0-.7.4-1.4 1-1.8A6 6 0 0 0 12 3Z",
  help: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.7v.5 M12 17h.01",
  actions: "M13 3 5 14h6l-1 7 9-11h-6Z",
  run: "M7 4v16l13-8Z",
  image: "M4 5h16v14H4Z M4 16l5-5 4 4 2-2 5 5 M15 9.5a1.5 1.5 0 1 0 0 .01",
  parts: "M4 4h6v6H4Z M14 4h6v6h-6Z M4 14h6v6H4Z M14 17h6 M17 14v6",
  sliders: "M4 6h9 M17 6h3 M4 12h3 M11 12h9 M4 18h11 M19 18h1 M15 4v4 M9 10v4 M17 16v4",
  sun: "M12 4V2M12 22v-2M4 12H2M22 12h-2M5.6 5.6 4.2 4.2M19.8 19.8l-1.4-1.4M5.6 18.4l-1.4 1.4M19.8 4.2l-1.4 1.4M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10Z",
  moon: "M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z",
  user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z M4 21a8 8 0 0 1 16 0",
  monitor: "M3 5h18v11H3zM8 20h8M12 16v4",
  menu: "M4 7h16 M4 12h16 M4 17h16",
  close: "M6 6l12 12 M18 6 6 18",
  up: "M6 15l6-6 6 6",
  down: "M6 9l6 6 6-6",
  panelLeft: "M4 5h16v14H4Z M9 5v14",
  panelRight: "M4 5h16v14H4Z M15 5v14",
  panelBottom: "M4 5h16v14H4Z M4 14h16",
  sparkle: "M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9Z M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8Z",
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 16, filled = false }: { name: IconName; size?: number; filled?: boolean }) {
  return (
    <svg
      className="icon-svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
