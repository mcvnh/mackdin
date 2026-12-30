/**
 * The page sent for a share link (/s/<id>), a shared circuit (/c/<id>) or an embed (/e/<id>): the app's own index.html, with the
 * title, description, preview picture and robots rules of that link. Link previews (chat apps,
 * social sites) don't run JavaScript, so these tags must be in the HTML itself.
 *
 * A plain string change on the known shape of index.html, so it runs (and is tested) anywhere.
 */
import type { ShareMeta } from "./shares";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export const defaultDescription = (title: string) => `“${title}”: a circuit you can open, change and simulate in your browser with MackDin.`;

/**
 * `share` null means the link doesn't exist (any more): the page still loads the app, which says so,
 * but nothing about it is indexed.
 */
export function sharePage(html: string, share: ShareMeta | null, origin: string, mode: "open" | "embed", kind: "share" | "circuit" = "share"): string {
  const circuit = kind === "circuit";
  // a circuit that isn't shared may still be its owner's own board: don't call it missing
  const title = share ? `${share.title} · MackDin` : circuit ? "MackDin — circuit simulator in your browser" : "Link not found · MackDin";
  const description = share
    ? share.description || defaultDescription(share.title)
    : circuit
      ? "Draw a circuit, run it and watch it work, in your browser."
      : "This share link doesn't exist or was deleted by its owner.";
  const url = share ? `${origin}/${circuit ? "c" : "s"}/${share.id}` : origin;
  const image = share && `${origin}/api/${circuit ? "circuits" : "shares"}/${share.id}/image`;
  // embeds and missing links are never indexed; a link is listed only if its owner chose to
  const index = !!share && share.listed && mode === "open";
  const tags = [
    `<meta name="robots" content="${index ? "index, follow" : "noindex"}" />`,
    ...(share
      ? [
          `<link rel="canonical" href="${esc(url)}" />`,
          `<meta property="og:type" content="website" />`,
          `<meta property="og:site_name" content="MackDin" />`,
          `<meta property="og:title" content="${esc(share.title)}" />`,
          `<meta property="og:description" content="${esc(description)}" />`,
          `<meta property="og:url" content="${esc(url)}" />`,
          ...(share.image
            ? [
                `<meta property="og:image" content="${esc(image!)}" />`,
                `<meta property="og:image:width" content="1200" />`,
                `<meta property="og:image:height" content="630" />`,
                `<meta property="og:image:alt" content="${esc(`Schematic of ${share.title}`)}" />`,
                `<meta name="twitter:card" content="summary_large_image" />`,
              ]
            : [`<meta name="twitter:card" content="summary" />`]),
        ]
      : []),
  ];
  return html
    // functions, not strings: in a replacement string, $' and $& in someone's title would paste in parts of the page
    // the home page's own canonical and preview tags: this page has its own (or none)
    .replace(/\s*<!-- site-meta[\s\S]*?<!-- \/site-meta -->/, "")
    // and its text
    .replace(/<!-- home -->[\s\S]*?<!-- \/home -->/, "")
    .replace(/<title>[\s\S]*?<\/title>/, () => `<title>${esc(title)}</title>`)
    .replace(/<meta name="description"[^>]*>/, () => `<meta name="description" content="${esc(description)}" />`)
    .replace("</head>", () => `    ${tags.join("\n    ")}\n  </head>`);
}
