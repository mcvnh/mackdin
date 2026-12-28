import { useStore } from "../store/store";
import { circuitBounds } from "../editor/hit";

/** Style properties copied from the live canvas so the image looks the same without the app's stylesheet. */
const PROPS = [
  "fill",
  "fill-opacity",
  "stroke",
  "stroke-width",
  "stroke-opacity",
  "stroke-dasharray",
  "stroke-linecap",
  "stroke-linejoin",
  "opacity",
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "text-anchor",
  "dominant-baseline",
  "paint-order",
  "visibility",
  "display",
] as const;

/** Editing aids that don't belong in a picture of the circuit. */
const DROP = ".preview, .pin-hover, .cursor-dot, .marquee, .ghost, [data-export=skip]";

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

const fileBase = (title: string) =>
  title
    .trim()
    .replace(/[^\w\- ]+/g, "")
    .replace(/\s+/g, "-")
    .toLowerCase() || "circuit";

/**
 * Build a standalone SVG of the schematic as it is drawn now (live voltages and currents included),
 * cropped to the circuit with a margin. Returns null for an empty board.
 */
export async function schematicSvg(): Promise<{ svg: string; w: number; h: number; name: string } | null> {
  const st = useStore.getState();
  const b = circuitBounds(st.circuit);
  const live = document.querySelector<SVGSVGElement>("svg.canvas");
  const group = live?.querySelector<SVGGElement>(":scope > g[transform]");
  if (!b || !live || !group) return null;
  // selection outlines and hover highlights are editing state, not part of the drawing
  const sel = { selParts: st.selParts, selWires: st.selWires };
  st.set({ selParts: [], selWires: [] });
  await nextFrame();
  try {
    const clone = group.cloneNode(true) as SVGGElement;
    const src = [group, ...group.querySelectorAll("*")];
    const dst = [clone, ...clone.querySelectorAll("*")];
    src.forEach((el, i) => {
      const cs = getComputedStyle(el);
      const out = dst[i] as SVGElement;
      out.removeAttribute("class");
      out.setAttribute("style", PROPS.map((p) => `${p}:${cs.getPropertyValue(p)}`).join(";"));
      // remember what to drop (classes are gone from the copy)
      if ((el as Element).matches(DROP)) out.setAttribute("data-export", "skip");
    });
    clone.querySelectorAll("[data-export=skip]").forEach((e) => e.remove());
    clone.removeAttribute("transform");
    // crop to everything drawn (labels and live values reach past the parts' outlines)
    const bb = group.getBBox();
    const x1 = Math.min(b.x1, bb.x);
    const y1 = Math.min(b.y1, bb.y);
    const x2 = Math.max(b.x2, bb.x + bb.width);
    const y2 = Math.max(b.y2, bb.y + bb.height);
    const pad = 16;
    const x = Math.floor(x1 - pad);
    const y = Math.floor(y1 - pad);
    const w = Math.ceil(x2 - x1 + pad * 2);
    const h = Math.ceil(y2 - y1 + pad * 2);
    const bg = getComputedStyle(live.closest(".canvas-wrap") ?? live).backgroundColor || "#ffffff";
    const title = st.circuit.title.replace(/[<&>]/g, "");
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${x} ${y} ${w} ${h}">` +
      `<title>${title}</title>` +
      `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${bg === "rgba(0, 0, 0, 0)" ? "#ffffff" : bg}"/>` +
      new XMLSerializer().serializeToString(clone) +
      `</svg>`;
    return { svg, w, h, name: fileBase(st.circuit.title) };
  } finally {
    st.set(sel);
  }
}

function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Download a picture as an SVG (vector) or a PNG at 2× for sharp text. */
export async function savePicture(img: { svg: string; w: number; h: number; name: string }, format: "svg" | "png") {
  if (format === "svg") return save(new Blob([img.svg], { type: "image/svg+xml" }), `${img.name}.svg`);
  const scale = 2;
  const el = new Image();
  const url = URL.createObjectURL(new Blob([img.svg], { type: "image/svg+xml" }));
  try {
    await new Promise<void>((ok, fail) => {
      el.onload = () => ok();
      el.onerror = () => fail(new Error("could not draw the picture"));
      el.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = img.w * scale;
    canvas.height = img.h * scale;
    const ctx = canvas.getContext("2d")!;
    ctx.scale(scale, scale);
    ctx.drawImage(el, 0, 0, img.w, img.h);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/png"));
    if (!blob) throw new Error("could not encode the PNG");
    save(blob, `${img.name}.png`);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Download the schematic. */
export async function exportImage(format: "svg" | "png") {
  const st = useStore.getState();
  const img = await schematicSvg();
  if (!img) return st.showToast("Nothing to export: the circuit is empty.");
  try {
    await savePicture(img, format);
  } catch (e) {
    st.showToast(`Image export failed: ${(e as Error).message}`);
  }
}

/** Size of link-preview pictures (what social sites and chat apps show). */
export const PREVIEW = { w: 1200, h: 630 };

/**
 * A link-preview picture of the schematic: the circuit fitted into 1200×630 on its background, as a
 * JPEG small enough to upload (every site that shows link previews reads JPEG). Null for an empty
 * board or when the browser can't draw it.
 */
export async function previewImage(maxBytes = 300 * 1024): Promise<Blob | null> {
  const img = await schematicSvg();
  if (!img) return null;
  const el = new Image();
  const url = URL.createObjectURL(new Blob([img.svg], { type: "image/svg+xml" }));
  try {
    await new Promise<void>((ok, fail) => {
      el.onload = () => ok();
      el.onerror = () => fail(new Error("could not draw the schematic"));
      el.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = PREVIEW.w;
    canvas.height = PREVIEW.h;
    const ctx = canvas.getContext("2d")!;
    // the schematic's own background colour (its first rect), around it too
    ctx.fillStyle = /<rect[^>]*fill="([^"]+)"/.exec(img.svg)?.[1] ?? "#ffffff";
    ctx.fillRect(0, 0, PREVIEW.w, PREVIEW.h);
    // fit with a margin; small circuits are enlarged, but not so much that they look blurry or cartoonish
    const pad = 40;
    const k = Math.min((PREVIEW.w - pad * 2) / img.w, (PREVIEW.h - pad * 2) / img.h, 2.5);
    const w = img.w * k;
    const h = img.h * k;
    ctx.drawImage(el, (PREVIEW.w - w) / 2, (PREVIEW.h - h) / 2, w, h);
    for (const q of [0.85, 0.7, 0.55]) {
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", q));
      if (blob && blob.size <= maxBytes) return blob;
    }
    return null;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}
