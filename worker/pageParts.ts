/**
 * Pieces shared by the site's pages that aren't the app: the help center (scripts/help-site.ts) and the
 * blog (worker/blogPages.ts). Plain strings, so they work in the Worker and in Node. public/site.js makes
 * the buttons work, and public/help.css styles them. public/privacy.html and public/terms.html are plain
 * files with copies of the bar and footer: change those too.
 */
export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export const icon = (path: string, size = 18) =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
export const CLOSE_ICON = icon('<path d="M6 6l12 12M18 6 6 18"/>', 20);
const THEME_ICONS =
  icon('<path d="M3 5h18v11H3zM8 20h8M12 16v4"/>').replace("<svg", '<svg data-for="system"') +
  icon('<path d="M12 4V2M12 22v-2M4 12H2M22 12h-2M5.6 5.6 4.2 4.2M19.8 19.8l-1.4-1.4M5.6 18.4l-1.4 1.4M19.8 4.2l-1.4 1.4M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10Z"/>').replace("<svg", '<svg data-for="light"') +
  icon('<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z"/>').replace("<svg", '<svg data-for="dark"');

export const BRAND = `<a class="brand" href="/" aria-label="MackDin home"><svg viewBox="0 0 32 32" width="26" height="26" aria-hidden="true"><rect width="32" height="32" rx="7" /><path d="M4 16h6l2-6 4 12 4-12 2 6h6" /></svg><span>MackDin</span></a>`;
export const THEME_BUTTON = `<button type="button" class="icon-btn theme" data-theme-button hidden>${THEME_ICONS}</button>`;
export const VIEWER = `<dialog class="viewer" id="viewer" aria-label="Picture"><button type="button" class="icon-btn" data-close aria-label="Close the picture">${CLOSE_ICON}</button><div><img alt="" /></div></dialog>`;
/** The home page's footer (src/ui/Landing.tsx); e2e/landing.spec.ts keeps the two the same. */
export const FOOTER = `<footer class="site-footer">
      ${BRAND}
      <span>MIT licensed · simulation by ngspice · built with help from Claude</span>
      <span class="footer-links"><a href="/help/">Help</a><a href="/blog/">Blog</a><a href="https://github.com/mcvnh/mackdin" target="_blank" rel="noreferrer">GitHub</a><a href="/privacy">Privacy</a><a href="/terms">Terms</a></span>
    </footer>`;
/** Applies the saved theme before the first paint. */
export const THEME_SCRIPT = `<script>
      try {
        var t = localStorage.getItem("mackdin:theme") || localStorage.getItem("opencircuit:theme");
        if (t !== "light" && t !== "dark") t = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
        document.documentElement.dataset.theme = t;
      } catch (e) {}
    </script>`;
