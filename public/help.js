/* The help center's behaviour (/help): search, theme, larger pictures and the "On this page"
   highlight. Pages are built by scripts/help-site.ts and work without this file; the buttons
   that need it start hidden. */
(() => {
  const $ = (sel, el = document) => el.querySelector(sel);
  const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
  for (const el of $$("[data-search][hidden], [data-theme-button], [data-try]")) el.hidden = false;

  /* ---------- theme: the same setting and order as the editor (src/ui/theme.ts) ---------- */
  const KEY = "mackdin:theme";
  const NEXT = { system: "light", light: "dark", dark: "system" };
  const LABEL = { system: "System theme", light: "Light theme", dark: "Dark theme" };
  const darkMedia = matchMedia("(prefers-color-scheme: dark)");
  const themeButton = $("[data-theme-button]");
  let pref = "system";
  try {
    const saved = localStorage.getItem(KEY) || localStorage.getItem("opencircuit:theme");
    if (saved === "light" || saved === "dark") pref = saved;
  } catch {}
  const showTheme = () => {
    document.documentElement.dataset.theme = pref === "system" ? (darkMedia.matches ? "dark" : "light") : pref;
    themeButton.dataset.pref = pref;
    themeButton.title = `${LABEL[pref]}. Switch to ${LABEL[NEXT[pref]]}`;
    themeButton.setAttribute("aria-label", `Theme: ${themeButton.title}`);
  };
  themeButton.addEventListener("click", () => {
    pref = NEXT[pref];
    try {
      localStorage.removeItem("opencircuit:theme");
      if (pref === "system") localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, pref);
    } catch {}
    showTheme();
  });
  darkMedia.addEventListener("change", showTheme);
  showTheme();

  /* ---------- dialogs ---------- */
  for (const d of $$("dialog"))
    d.addEventListener("click", (e) => {
      // a click on the dialog itself is a click on its backdrop
      if (e.target === d || e.target.closest("[data-close]")) d.close();
    });

  /* ---------- search ---------- */
  const dialog = $("#search");
  const input = $("input", dialog);
  const list = $("#search-results");
  const note = $(".search-note", dialog);
  const suggestions = $(".search-try", dialog);
  const FILLER = new Set("a an and are can do does for how i in is it my of on or the to what why with".split(" "));
  // same length as the text, so a match's position holds in the original
  const fold = (s) => s.toLowerCase().replace(/[−–]/g, "-").replace(/[‘’]/g, "'");
  let index;
  let failed = false;
  let active = -1;

  const load = () => {
    failed = false;
    index ??= fetch("/help/search.json")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.statusText))))
      .then((all) => all.map((e) => ({ ...e, ft: fold(e.t), fp: fold(e.p), fx: fold(e.x) })))
      .catch(() => {
        index = undefined;
        failed = true;
        return [];
      });
    return index;
  };

  const termsOf = (query) => {
    const all = fold(query).replace(/(\p{L})-(?=\p{L})/gu, "$1 ").split(/[\s"“”?!,;…]+/).filter(Boolean);
    const useful = all.filter((w) => !FILLER.has(w));
    // "fuses" also finds "fuse"
    return (useful.length ? useful : all).map((w) => (w.length > 3 ? w.replace(/s$/, "") : w));
  };
  const LETTER = /[\p{L}\p{N}]/u;
  /** How well a term fits a text: a whole word (3), the start of one (2) or its middle (1). Short terms must be whole words. */
  const fit = (text, term) => {
    let best = 0;
    for (let at = text.indexOf(term); at >= 0; at = text.indexOf(term, at + 1)) {
      const starts = at === 0 || !LETTER.test(text[at - 1]);
      const rest = text.slice(at + term.length, at + term.length + 2);
      if (starts && (!LETTER.test(rest[0] ?? "") || /^s(?![\p{L}\p{N}])/u.test(rest))) return 3;
      if (term.length > 2) best = Math.max(best, starts ? 2 : 1);
    }
    return best;
  };
  const find = (all, query) => {
    const terms = termsOf(query);
    const phrase = fold(query).trim();
    const scored = all.map((e) => {
      let score = 0;
      let hits = 0;
      for (const t of terms) {
        const s = fit(e.ft, t) * 6 + fit(e.fp, t) * 2 + fit(e.fx, t);
        if (s) hits++;
        score += s;
      }
      if (hits && e.ft.includes(phrase)) score += e.ft === phrase ? 40 : 20;
      if (hits && e.fx.includes(phrase)) score += 8;
      if (hits && !e.u.includes("#")) score += 2;
      return { e, hits, score };
    });
    // sections with every word; if there are none, those with the most
    const most = Math.max(0, ...scored.map((r) => r.hits));
    return { terms, results: most ? scored.filter((r) => r.hits === most).sort((a, b) => b.score - a.score).slice(0, 12).map((r) => r.e) : [] };
  };

  /** Text with the terms marked. Built from nodes: the query never becomes HTML. */
  const marked = (text, terms) => {
    const out = document.createDocumentFragment();
    const folded = fold(text);
    let from = 0;
    while (from < text.length) {
      let at = -1;
      let len = 0;
      for (const t of terms) {
        let i = folded.indexOf(t, from);
        while (i >= 0 && t.length < 3 && (LETTER.test(folded[i - 1] ?? "") || LETTER.test(folded[i + t.length] ?? ""))) i = folded.indexOf(t, i + 1);
        if (i >= 0 && (at < 0 || i < at || (i === at && t.length > len))) [at, len] = [i, t.length];
      }
      if (at < 0) break;
      const m = document.createElement("mark");
      m.textContent = text.slice(at, at + len);
      out.append(text.slice(from, at), m);
      from = at + len;
    }
    out.append(text.slice(from));
    return out;
  };
  const snippet = (e, query, terms) => {
    let at = e.fx.indexOf(fold(query).trim());
    if (at < 0) at = Math.min(...terms.map((t) => e.fx.indexOf(t)).filter((i) => i >= 0));
    if (!Number.isFinite(at)) at = 0;
    const from = at < 50 ? 0 : e.x.indexOf(" ", at - 40) + 1;
    return (from ? "… " : "") + e.x.slice(from, from + 150) + (from + 150 < e.x.length ? " …" : "");
  };

  const activate = (i) => {
    const options = $$("[role=option]", list);
    active = options.length ? (i + options.length) % options.length : -1;
    options.forEach((o, n) => o.setAttribute("aria-selected", String(n === active)));
    if (active >= 0) {
      input.setAttribute("aria-activedescendant", options[active].id);
      options[active].scrollIntoView({ block: "nearest" });
    } else input.removeAttribute("aria-activedescendant");
  };

  const update = async () => {
    const query = input.value;
    const all = await load();
    if (query !== input.value) return; // typed on while loading
    const empty = !query.trim();
    const { terms, results } = empty ? { terms: [], results: [] } : find(all, query);
    list.replaceChildren(
      ...results.map((e, i) => {
        const a = document.createElement("a");
        a.href = e.u;
        a.id = `result-${i}`;
        a.tabIndex = -1;
        a.setAttribute("role", "option");
        const title = document.createElement("strong");
        title.append(marked(e.t, terms));
        const where = document.createElement("small");
        where.textContent = e.p;
        const text = document.createElement("span");
        text.append(marked(snippet(e, query, terms), terms));
        a.append(title, where, text);
        return a;
      }),
    );
    list.scrollTop = 0;
    suggestions.hidden = !empty && results.length > 0;
    note.textContent = failed
      ? "Search couldn't load. Check your connection and type again."
      : empty
        ? "For example"
        : results.length
          ? `${results.length === 12 ? "Best 12" : results.length} result${results.length === 1 ? "" : "s"}`
          : `Nothing matches “${query.trim()}”. Try fewer words, or one of these:`;
    activate(0);
  };

  const openSearch = (query) => {
    if (query !== undefined) input.value = query;
    if (!dialog.open) dialog.showModal();
    input.focus();
    input.select();
    update();
  };
  for (const b of $$("[data-search]")) b.addEventListener("click", () => openSearch(b.dataset.search || undefined));
  input.addEventListener("input", update);
  input.addEventListener("keydown", (e) => {
    if (e.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      activate(active + (e.key === "ArrowDown" ? 1 : -1));
    } else if (e.key === "Enter") $$("[role=option]", list)[active]?.click();
  });
  // a result on this very page only moves the page
  list.addEventListener("click", (e) => {
    if (e.target.closest("a") && !e.metaKey && !e.ctrlKey && !e.shiftKey) dialog.close();
  });
  document.addEventListener("keydown", (e) => {
    const typing = e.target.closest?.("input, textarea, select, [contenteditable]");
    const k = e.key.toLowerCase();
    if ((k === "/" && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) || (k === "k" && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey)) {
      if ($("dialog[open]") && !dialog.open) return;
      e.preventDefault();
      openSearch();
    }
  });

  /* ---------- pictures: open larger, on the page ---------- */
  const viewer = $("#viewer");
  document.addEventListener("click", (e) => {
    const shot = e.target.closest?.("a.shot");
    if (!shot || e.button || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    const small = $("img", shot);
    const big = $("img", viewer);
    big.src = shot.href;
    big.alt = small.alt;
    big.width = small.getAttribute("width");
    big.height = small.getAttribute("height");
    viewer.showModal();
  });

  /* ---------- on this page ---------- */
  const links = $$(".toc a");
  if (links.length) {
    const targets = links.map((a) => document.getElementById(decodeURIComponent(a.hash.slice(1))));
    let queued = false;
    const mark = () => {
      queued = false;
      const atEnd = innerHeight + scrollY >= document.documentElement.scrollHeight - 2;
      let at = targets.findLastIndex((h) => h.getBoundingClientRect().top < 110);
      // the last sections may be too short to reach the top
      if (atEnd && scrollY > 0) at = targets.length - 1;
      links.forEach((a, i) => (i === at ? a.setAttribute("aria-current", "true") : a.removeAttribute("aria-current")));
      const top = links[at]?.closest(".toc > ul > li");
      for (const li of $$(".toc > ul > li")) li.classList.toggle("here", li === top);
      const toc = $(".toc");
      if (at >= 0 && toc.scrollHeight > toc.clientHeight) {
        const y = links[at].offsetTop;
        if (y < toc.scrollTop + 40 || y > toc.scrollTop + toc.clientHeight - 60) toc.scrollTop = y - toc.clientHeight / 3;
      }
    };
    const queue = () => {
      if (!queued) requestAnimationFrame(mark);
      queued = true;
    };
    addEventListener("scroll", queue, { passive: true });
    addEventListener("resize", queue);
    mark();
  }

  // a long menu starts at the current article
  const here = $(".menu [aria-current=page]");
  const menu = $(".menu");
  if (here && menu.scrollHeight > menu.clientHeight) menu.scrollTop = here.offsetTop - menu.clientHeight / 2;
  // the phone's contents list folds away once it has been used
  const inline = $(".toc-inline");
  inline?.addEventListener("click", (e) => e.target.closest("a") && (inline.open = false));
})();
