/** The plots as they are on screen, as one PNG: for a lab report or a design review. */

const LINE = 18;
const PAD = 14;

/** Draw the plots inside `host`, each with its title and its signals' names, on the page's background. */
export function plotPicture(host: HTMLElement, title: string, signals: { label: string; color: string }[]): Promise<Blob | null> {
  const css = getComputedStyle(document.documentElement);
  const color = (name: string) => css.getPropertyValue(name).trim();
  const box = host.getBoundingClientRect();
  const plots = [...host.querySelectorAll<HTMLElement>(".uplot")].map((el) => ({ el, canvas: el.querySelector("canvas")!, name: el.querySelector(".u-title")?.textContent ?? "" })).filter((p) => p.canvas);
  if (!plots.length) return Promise.resolve(null);
  // where each plot is in the results, which may be scrolled
  const at = plots.map((p) => {
    const r = p.canvas.getBoundingClientRect();
    return { ...p, x: r.left - box.left + host.scrollLeft, y: r.top - box.top + host.scrollTop, w: r.width, h: r.height };
  });
  const [x0, y0] = [Math.min(...at.map((p) => p.x)), Math.min(...at.map((p) => p.y))];
  const w = Math.max(...at.map((p) => p.x + p.w)) - x0 + 2 * PAD;
  const top = PAD + LINE + (at.some((p) => p.name) ? LINE : 0);
  const plotsH = Math.max(...at.map((p) => p.y + p.h)) - y0;

  const out = document.createElement("canvas");
  const ctx = out.getContext("2d")!;
  const font = (px: number, bold = false) => `${bold ? "600 " : ""}${px}px Inter, system-ui, sans-serif`;
  // the names, in as many lines as they need
  ctx.font = font(12);
  const rows: { label: string; color: string; x: number }[][] = [[]];
  let x = PAD;
  for (const s of signals) {
    const need = 22 + ctx.measureText(s.label).width + 16;
    if (x + need > w && rows[rows.length - 1].length) {
      rows.push([]);
      x = PAD;
    }
    rows[rows.length - 1].push({ ...s, x });
    x += need;
  }
  const h = top + plotsH + 8 + rows.length * LINE + PAD;
  const scale = Math.max(2, window.devicePixelRatio || 1);
  out.width = Math.round(w * scale);
  out.height = Math.round(h * scale);
  ctx.scale(scale, scale);
  ctx.fillStyle = color("--panel") || color("--bg") || "#fff";
  ctx.fillRect(0, 0, w, h);
  ctx.textBaseline = "middle";
  ctx.fillStyle = color("--text");
  ctx.font = font(13, true);
  ctx.fillText(title, PAD, PAD + LINE / 2 - 2, w - 2 * PAD);
  for (const p of at) {
    const [px, py] = [p.x - x0 + PAD, p.y - y0 + top];
    ctx.drawImage(p.canvas, px, py, p.w, p.h);
    if (!p.name) continue;
    ctx.font = font(11, true);
    ctx.fillStyle = color("--muted");
    ctx.textAlign = "center";
    ctx.fillText(p.name, px + p.w / 2, py - LINE / 2);
    ctx.textAlign = "left";
  }
  ctx.font = font(12);
  rows.forEach((row, k) => {
    const y = top + plotsH + 8 + (k + 0.5) * LINE;
    for (const s of row) {
      ctx.fillStyle = s.color;
      ctx.fillRect(s.x, y - 1.5, 14, 3);
      ctx.fillStyle = color("--text");
      ctx.fillText(s.label, s.x + 20, y);
    }
  });
  return new Promise((done) => out.toBlob(done, "image/png"));
}
