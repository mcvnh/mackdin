/**
 * The owner's dashboard at /admin: accounts, boards, links, components, feature requests and blog posts. Nothing in
 * the app links to it. The Worker decides who may use it (accounts without limits, worker/admin.ts);
 * for anyone else its API doesn't exist, and this page sends them on to the editor.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { LIMITS } from "../io/limits";
import { askConfirm, ConfirmDialog } from "../ui/ConfirmDialog";
import { Icon } from "../ui/Icon";
import { change, getOverview, getPage, NoAccess, PAGE, remove, signOutUser, type BoardRow, type ComponentRow, type Overview, type Page, type PostRow, type RequestRow, type UserRow } from "./api";
import "./admin.css";

const TABS = { overview: "Overview", users: "Users", circuits: "Boards", shares: "Snapshot links", components: "Components", requests: "Requests", posts: "Blog" } as const;
type Tab = keyof typeof TABS;
/** Only one account's things: set from its row in Users. */
type Owner = { id: string; email: string };

const LEVEL = { beginner: "Beginner", intermediate: "Intermediate", advanced: "Advanced" } as const;
const STATUS = { open: "Open", planned: "Planned", done: "Done", declined: "Declined" } as const;

const num = (n: number) => n.toLocaleString();
const plural = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;
const size = (b: number) => (b < 1024 ? `${b} B` : b < 1024 * 1024 ? `${(b / 1024).toFixed(1)} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`);
const Time = ({ t }: { t: number | null }) => (t ? <time title={new Date(t).toLocaleString()}>{new Date(t).toLocaleDateString()}</time> : <span className="muted">–</span>);

const tabInHash = (): Tab => {
  const t = location.hash.slice(1);
  return Object.hasOwn(TABS, t) ? (t as Tab) : "overview";
};

const leave = () => location.replace("/app");

export default function Admin() {
  const [allowed, setAllowed] = useState(false);
  const [first, setFirst] = useState<Overview | null>(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<Tab>(tabInHash);
  const [owner, setOwner] = useState<Owner | null>(null);
  const [toast, setToast] = useState("");

  // nothing of the dashboard shows until the server has let this account in
  useEffect(() => {
    getOverview().then(
      (o) => {
        document.title = "Dashboard · MackDin";
        setFirst(o);
        setAllowed(true);
      },
      (e: Error) => (e instanceof NoAccess ? leave() : setError(e.message)),
    );
    const onHash = () => {
      setOwner(null);
      setTab(tabInHash());
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  if (!allowed) return error ? <p className="admin-wait error-text">{error}</p> : null;

  const go = (t: Tab, o: Owner | null = null) => {
    setOwner(o);
    setTab(t);
    history.pushState(null, "", `#${t}`);
  };
  const shared = { owner, clearOwner: () => setOwner(null), go, toast: setToast };

  return (
    <div className="admin">
      <header className="admin-head">
        <h1>Dashboard</h1>
        <nav aria-label="Dashboard sections">
          {(Object.keys(TABS) as Tab[]).map((t) => (
            <button key={t} className={tab === t ? "on" : ""} aria-current={tab === t ? "page" : undefined} onClick={() => go(t)}>
              {TABS[t]}
            </button>
          ))}
        </nav>
        <a className="icon-btn" href="/app" title="Back to the editor" aria-label="Back to the editor">
          <Icon name="close" />
        </a>
      </header>
      <main className="admin-main">
        {tab === "overview" && <OverviewTab first={first} go={go} />}
        {tab === "users" && <Users {...shared} />}
        {(tab === "circuits" || tab === "shares") && <Boards key={tab} area={tab} {...shared} />}
        {tab === "components" && <Components {...shared} />}
        {tab === "requests" && <Requests {...shared} />}
        {tab === "posts" && <Posts {...shared} />}
      </main>
      <ConfirmDialog />
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}

// ---------- overview ----------

function OverviewTab({ first, go }: { first: Overview | null; go: (t: Tab) => void }) {
  const [o, setO] = useState(first);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    getOverview().then(
      (x) => live && setO(x),
      (e: Error) => (e instanceof NoAccess ? leave() : live && setError(e.message)),
    );
    return () => {
      live = false;
    };
  }, []);
  if (!o) return <p className="muted">{error || "Loading…"}</p>;
  const { totals: t, site } = o;
  const tiles: [Tab, string, string, string][] = [
    ["users", "Users", num(t.users), `${num(t.active)} active in the last 7 days`],
    ["circuits", "Boards", num(t.circuits + t.outside.guest + t.outside.browser + t.outside.drive), `${num(t.circuits)} in accounts (${num(t.shared)} shared), ${num(t.outside.guest)} by guests, ${num(t.outside.browser)} kept in browsers, ${num(t.outside.drive)} in Drive`],
    ["shares", "Snapshot links", num(t.shares), "open to anyone with the link"],
    ["components", "Components", num(t.components), "in people's accounts"],
    ["requests", "Requests", num(t.requests), `${num(t.openRequests)} waiting for an answer`],
    ["posts", "Blog posts", num(t.posts), t.hiddenPosts ? `${num(t.hiddenPosts)} hidden` : "none hidden"],
  ];
  const setup: [string, ReactNode][] = [
    ["Sign-in", site.providers?.length ? site.providers.join(", ") : "no provider set up"],
    ["Feature request check (reCAPTCHA)", site.captcha ? "on" : "off"],
    ["Preview pictures", site.pictures ? "on" : "off"],
    ["Request rate limit", site.rateLimit ? "on" : "off"],
    ["Standard account", `${LIMITS.circuits} boards of ${LIMITS.parts} parts, ${LIMITS.components} components, ${LIMITS.shares} links, ${size(LIMITS.bytes)} each`],
    ["Stored in the database", `${size(t.bytes)} of boards, links and components`],
  ];
  return (
    <>
      {error && <p className="error-text">{error}</p>}
      {site.devLogin && <p className="admin-warn">Test sign-in (DEV_LOGIN) is on: anyone can make an account with any email address. Never leave it on for a public site.</p>}
      <div className="admin-tiles">
        {tiles.map(([to, label, n, note]) => (
          <button key={to} className="admin-tile" onClick={() => go(to)}>
            <span className="muted">{label}</span>
            <b>{n}</b>
            <span className="muted small">{note}</span>
          </button>
        ))}
      </div>
      <div className="admin-charts">
        <Days title="New users" days={o.perDay.users} since={o.since} />
        <Days title="New boards" days={o.perDay.circuits.map((n, i) => n + o.perDay.outside[i])} since={o.since} />
        <Days title="New snapshot links" days={o.perDay.shares} since={o.since} />
      </div>
      <p className="muted small">Per day (UTC) over the last {o.perDay.users.length} days. Things deleted since then aren't counted, except boards outside accounts: those are counted once by people's browsers, and again if they are later copied to an account. Only boards in accounts can be listed.</p>
      <h2>Site setup</h2>
      <dl className="admin-setup">
        {setup.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      <p className="muted small">These come from the Worker's settings and the code, so they change with a deploy, not here.</p>
    </>
  );
}

const CHART = { w: 300, h: 72 };

/** One small bar chart: a count per day. Point at a day (or move with the arrow keys) to read it. */
function Days({ title, days, since }: { title: string; days: number[]; since: number }) {
  const [at, setAt] = useState<number | null>(null);
  const max = Math.max(1, ...days);
  const total = days.reduce((a, b) => a + b, 0);
  const step = CHART.w / days.length;
  const day = (i: number) => new Date(since + i * 86400000).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
  const move = (d: number) => setAt((i) => Math.min(days.length - 1, Math.max(0, (i ?? days.length) + d)));
  return (
    <figure className="admin-chart">
      <figcaption>
        {title}
        <span className="num" aria-live="polite">
          {at === null ? `${num(total)} in all` : `${day(at)}: ${num(days[at])}`}
        </span>
      </figcaption>
      <svg
        viewBox={`0 0 ${CHART.w} ${CHART.h}`}
        role="img"
        aria-label={`${title}: ${num(total)} in ${days.length} days, at most ${num(Math.max(...days))} in a day. Use the arrow keys to read each day.`}
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
          e.preventDefault();
          move(e.key === "ArrowLeft" ? -1 : 1);
        }}
        onBlur={() => setAt(null)}
        onPointerLeave={() => setAt(null)}
      >
        {days.map((n, i) => {
          const h = n ? Math.max(3, (n / max) * (CHART.h - 4)) : 0;
          const x = i * step + 1;
          const w = step - 2;
          const r = Math.min(3, h);
          const y = CHART.h - h;
          return (
            <g key={i} onPointerEnter={() => setAt(i)}>
              {/* the whole column reacts, not only the bar */}
              <rect x={i * step} width={step} height={CHART.h} className={at === i ? "col on" : "col"} />
              {h > 0 && <path className="bar" d={`M${x} ${CHART.h}V${y + r}q0 ${-r} ${r} ${-r}h${w - 2 * r}q${r} 0 ${r} ${r}V${CHART.h}Z`} />}
            </g>
          );
        })}
        <line x1="0" x2={CHART.w} y1={CHART.h - 0.5} y2={CHART.h - 0.5} />
      </svg>
      <div className="admin-axis muted small">
        <span>{day(0)}</span>
        <span>busiest day: {num(Math.max(...days))}</span>
        <span>{day(days.length - 1)}</span>
      </div>
    </figure>
  );
}

// ---------- lists ----------

interface TabProps {
  owner: Owner | null;
  clearOwner(): void;
  go(t: Tab, owner?: Owner | null): void;
  toast(msg: string): void;
}

/** A searchable, sorted, paged list from the server, and running an action on one of its rows. */
function useList<T>(area: string, owner: Owner | null, sorts: Record<string, string>, toast: (msg: string) => void) {
  const [q, setQ] = useState("");
  const [asked, setAsked] = useState("");
  const [sort, setSort] = useState(Object.keys(sorts)[0]);
  const [filter, setFilter] = useState("");
  const [offset, setOffset] = useState(0);
  const [page, setPage] = useState<Page<T> | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [again, setAgain] = useState(0);
  const user = owner?.id ?? "";

  // wait for a pause in typing
  useEffect(() => {
    const t = setTimeout(() => setAsked(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);
  // a different list starts at its first page
  const what = [asked, sort, filter, user].join("\n");
  const was = useRef(what);
  useEffect(() => {
    if (was.current !== what && offset) {
      was.current = what;
      setOffset(0);
      return;
    }
    was.current = what;
    let live = true;
    const [name, value] = filter.split("=");
    getPage<T>(area, { q: asked, sort, user, offset, ...(filter ? { [name]: value } : {}) }).then(
      (p) => {
        if (!live) return;
        setError("");
        // the last row of the last page was deleted
        if (!p.items.length && offset) return setOffset(Math.max(0, offset - PAGE));
        setPage(p);
      },
      (e: Error) => (e instanceof NoAccess ? leave() : live && setError(e.message)),
    );
    return () => {
      live = false;
    };
  }, [area, what, offset, again]);

  /** Runs a change (after asking, if it needs that), says what happened, and loads the list again. */
  const act = useCallback(
    async (does: () => Promise<unknown>, said: string, ask?: { title: string; message: string; ok: string }) => {
      if (ask && !(await askConfirm({ ...ask, danger: true }))) return;
      setBusy(true);
      try {
        await does();
        toast(said);
      } catch (e) {
        toast((e as Error).message);
      } finally {
        setBusy(false);
        setAgain((n) => n + 1);
      }
    },
    [toast],
  );
  return { q, setQ, sort, setSort, sorts, filter, setFilter, offset, setOffset, page, error, busy, act };
}

type List = Omit<ReturnType<typeof useList>, "page"> & { page: Page<unknown> | null };

function ListFrame({ list, hint, owner, clearOwner, filters, head, children }: { list: List; hint: string; owner: Owner | null; clearOwner(): void; filters?: Record<string, string>; head: string[]; children: ReactNode }) {
  const { page, offset } = list;
  const last = page ? Math.min(offset + PAGE, page.total) : 0;
  return (
    <>
      <div className="admin-bar">
        <input className="input" type="search" placeholder={hint} aria-label={hint} value={list.q} onChange={(e) => list.setQ(e.target.value)} />
        {filters && (
          <select className="input" aria-label="Show" value={list.filter} onChange={(e) => list.setFilter(e.target.value)}>
            {Object.entries(filters).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        )}
        <select className="input" aria-label="Sort" value={list.sort} onChange={(e) => list.setSort(e.target.value)}>
          {Object.entries(list.sorts).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        {owner && (
          <span className="chip admin-owner">
            {owner.email}
            <button aria-label={`Show everyone's, not only ${owner.email}'s`} onClick={clearOwner}>
              ×
            </button>
          </span>
        )}
      </div>
      {list.error && <p className="error-text">{list.error}</p>}
      {!page ? (
        !list.error && <p className="muted">Loading…</p>
      ) : !page.total ? (
        <p className="muted admin-empty">Nothing found.</p>
      ) : (
        <>
          <div className="admin-scroll">
            <table className="admin-table">
              <thead>
                <tr>
                  {head.map((h) => (
                    <th key={h} scope="col">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>{children}</tbody>
            </table>
          </div>
          <div className="admin-pages">
            <span className="muted">
              {num(offset + 1)}–{num(last)} of {num(page.total)}
            </span>
            {page.total > PAGE && (
              <>
                <button className="btn small" disabled={!offset} onClick={() => list.setOffset(Math.max(0, offset - PAGE))}>
                  Previous
                </button>
                <button className="btn small" disabled={last >= page.total} onClick={() => list.setOffset(offset + PAGE)}>
                  Next
                </button>
              </>
            )}
          </div>
        </>
      )}
    </>
  );
}

function Users({ owner, clearOwner, go, toast }: TabProps) {
  const list = useList<UserRow>("users", owner, { new: "Newest first", seen: "Last seen", boards: "Most boards", storage: "Most storage" }, toast);
  const Count = ({ u, tab, n }: { u: UserRow; tab: Tab; n: number }) =>
    n ? (
      <button className="link-btn" onClick={() => go(tab, { id: u.id, email: u.email })}>
        {num(n)}
      </button>
    ) : (
      <span className="muted">0</span>
    );
  return (
    <ListFrame list={list} hint="Search names and emails" owner={owner} clearOwner={clearOwner} head={["User", "Joined", "Last seen", "Boards", "Links", "Components", "Requests", "Storage", "Actions"]}>
      {list.page?.items.map((u) => (
        <tr key={u.id}>
          <td className="admin-title">
            <b>{u.name}</b> {u.unlimited && <span className="chip">{u.me ? "You · no limits" : "No limits"}</span>}
            <div className="muted small">
              {u.email}
              {u.providers.length > 0 && ` · ${u.providers.join(", ")}`}
            </div>
          </td>
          <td>
            <Time t={u.created} />
          </td>
          <td>
            <Time t={u.seen} />
          </td>
          <td>
            <Count u={u} tab="circuits" n={u.circuits} />
          </td>
          <td>
            <Count u={u} tab="shares" n={u.shares} />
          </td>
          <td>
            <Count u={u} tab="components" n={u.components} />
          </td>
          <td>
            <Count u={u} tab="requests" n={u.requests} />
          </td>
          <td>{size(u.bytes)}</td>
          <td className="admin-actions">
            <button
              className="btn small"
              disabled={list.busy || !u.sessions}
              title={u.sessions ? `Signed in on ${plural(u.sessions, "device")}` : "Not signed in anywhere"}
              onClick={() =>
                list.act(() => signOutUser(u.id), `${u.email} is signed out everywhere.`, {
                  title: "Sign this account out?",
                  message: u.me ? "This is your own account: you'll have to sign in again to use the dashboard." : `${u.email} will be signed out on ${plural(u.sessions, "device")} and can sign in again. Nothing is deleted.`,
                  ok: "Sign out",
                })
              }
            >
              Sign out
            </button>
            {!u.unlimited && (
              <button
                className="btn small danger"
                disabled={list.busy}
                onClick={() =>
                  list.act(() => remove("users", u.id), `${u.email} was deleted.`, {
                    title: `Delete ${u.email}?`,
                    message: `This deletes the account with its ${plural(u.circuits, "board")}, ${plural(u.shares, "link")}, ${plural(u.components, "component")} and ${plural(u.requests, "feature request")}. It can't be undone. Shared pages can keep opening for up to 5 minutes, and the person can sign up again.`,
                    ok: "Delete account",
                  })
                }
              >
                Delete
              </button>
            )}
          </td>
        </tr>
      ))}
    </ListFrame>
  );
}

const OwnerCell = ({ r, go }: { r: { userId: string; email: string }; go: TabProps["go"] }) => (
  <td>
    <button className="link-btn" onClick={() => go("users", { id: r.userId, email: r.email })}>
      {r.email}
    </button>
  </td>
);

function Boards({ area, owner, clearOwner, go, toast }: TabProps & { area: "circuits" | "shares" }) {
  const board = area === "circuits";
  const list = useList<BoardRow>(area, owner, { new: board ? "Last changed" : "Newest first", size: "Largest first" }, toast);
  return (
    <ListFrame
      list={list}
      hint="Search titles, ids and owners"
      owner={owner}
      clearOwner={clearOwner}
      filters={board ? { "": "All boards", "public=1": "Shared only" } : undefined}
      head={[board ? "Board" : "Link", "Owner", board ? "Changed" : "Made", "Size", "Visible to", "Actions"]}
    >
      {list.page?.items.map((r) => (
        <tr key={r.id}>
          <td className="admin-title">
            {r.shared ? (
              <a href={`/${board ? "c" : "s"}/${r.id}`} target="_blank" rel="noreferrer">
                {r.title}
              </a>
            ) : (
              <b>{r.title}</b>
            )}
            {r.description && <div className="muted small">{r.description}</div>}
          </td>
          <OwnerCell r={r} go={go} />
          <td>
            <Time t={r.updated} />
          </td>
          <td>
            {size(r.bytes)}
            {r.parts !== null && <div className="muted small">{plural(r.parts, "part")}</div>}
          </td>
          <td>{!r.shared ? <span className="muted">Owner only</span> : r.listed ? "Anyone, and search engines" : "Anyone with the link"}</td>
          <td className="admin-actions">
            {r.shared && r.listed && (
              <button className="btn small" disabled={list.busy} onClick={() => list.act(() => change(area, r.id, { listed: false }), "Search engines are now asked not to list it.")}>
                Unlist
              </button>
            )}
            {board && r.shared && (
              <button
                className="btn small"
                disabled={list.busy}
                onClick={() =>
                  list.act(() => change(area, r.id, { shared: false }), "Sharing is off.", {
                    title: "Stop sharing this board?",
                    message: `“${r.title}” will only open for its owner, who can turn sharing on again.`,
                    ok: "Stop sharing",
                  })
                }
              >
                Stop sharing
              </button>
            )}
            <button
              className="btn small danger"
              disabled={list.busy}
              onClick={() =>
                list.act(() => remove(area, r.id), "Deleted.", {
                  title: board ? "Delete this board?" : "Delete this link?",
                  message: board ? `“${r.title}” will be deleted from ${r.email}'s account. It can't be undone.` : `The link to “${r.title}” by ${r.email} will stop working within 5 minutes. It can't be undone.`,
                  ok: "Delete",
                })
              }
            >
              Delete
            </button>
          </td>
        </tr>
      ))}
    </ListFrame>
  );
}

function Components({ owner, clearOwner, go, toast }: TabProps) {
  const list = useList<ComponentRow>("components", owner, { new: "Last changed", size: "Largest first" }, toast);
  return (
    <ListFrame list={list} hint="Search names and owners" owner={owner} clearOwner={clearOwner} head={["Component", "Owner", "Changed", "Version", "Size", "Actions"]}>
      {list.page?.items.map((r) => (
        <tr key={`${r.userId}/${r.id}`}>
          <td className="admin-title">
            <b>{r.title}</b>
          </td>
          <OwnerCell r={r} go={go} />
          <td>
            <Time t={r.updated} />
          </td>
          <td>{r.rev}</td>
          <td>{size(r.bytes)}</td>
          <td className="admin-actions">
            <button
              className="btn small danger"
              disabled={list.busy}
              onClick={() =>
                list.act(() => remove("components", r.userId, r.id), "Deleted.", {
                  title: "Delete this component?",
                  message: `“${r.title}” will be deleted from ${r.email}'s account. Boards that use it keep their own copy. If it's also in their browser, it comes back the next time the app syncs.`,
                  ok: "Delete",
                })
              }
            >
              Delete
            </button>
          </td>
        </tr>
      ))}
    </ListFrame>
  );
}

function Requests({ owner, clearOwner, go, toast }: TabProps) {
  const list = useList<RequestRow>("requests", owner, { new: "Newest first", top: "Most wanted" }, toast);
  return (
    <ListFrame
      list={list}
      hint="Search requests and authors"
      owner={owner}
      clearOwner={clearOwner}
      filters={{ "": "Any status", ...Object.fromEntries(Object.entries(STATUS).map(([k, v]) => [`status=${k}`, v])) }}
      head={["Request", "From", "Made", "Votes", "Status", "Actions"]}
    >
      {list.page?.items.map((r) => (
        <tr key={r.id}>
          <td className="admin-title">
            <a href={`/app#/requests/${encodeURIComponent(r.id)}`} target="_blank" rel="noreferrer">
              {r.title}
            </a>
            {r.body && <p className="admin-body">{r.body}</p>}
          </td>
          <OwnerCell r={r} go={go} />
          <td>
            <Time t={r.created} />
          </td>
          <td>
            {r.up - r.down}
            <div className="muted small">
              {r.up} up, {r.down} down
            </div>
          </td>
          <td>
            <select
              className="input small"
              aria-label={`Status of ${r.title}`}
              value={r.status}
              disabled={list.busy}
              onChange={(e) => {
                const status = e.target.value as RequestRow["status"];
                void list.act(() => change("requests", r.id, { status }), `Marked as ${STATUS[status].toLowerCase()}.`);
              }}
            >
              {Object.entries(STATUS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </td>
          <td className="admin-actions">
            <button
              className="btn small danger"
              disabled={list.busy}
              onClick={() => list.act(() => remove("requests", r.id), "Deleted.", { title: "Delete this request?", message: `“${r.title}” and its votes will be deleted. It can't be undone.`, ok: "Delete" })}
            >
              Delete
            </button>
          </td>
        </tr>
      ))}
    </ListFrame>
  );
}

/** Posts are written and published with `pnpm blog`; here they are hidden, shown again or deleted. */
function Posts({ owner, clearOwner, toast }: TabProps) {
  const list = useList<PostRow>("posts", owner, { new: "Newest first", old: "Oldest first", title: "By title" }, toast);
  return (
    <ListFrame
      list={list}
      hint="Search titles, descriptions and addresses"
      owner={owner}
      clearOwner={clearOwner}
      filters={{ "": "All posts", "hidden=0": "Public only", "hidden=1": "Hidden only", ...Object.fromEntries(Object.entries(LEVEL).map(([k, v]) => [`level=${k}`, v])) }}
      head={["Post", "Level", "Published", "Length", "Visible to", "Actions"]}
    >
      {list.page?.items.map((r) => (
        <tr key={r.id}>
          <td className="admin-title">
            {r.hidden ? (
              <b>{r.title}</b>
            ) : (
              <a href={`/blog/${r.id}`} target="_blank" rel="noreferrer">
                {r.title}
              </a>
            )}
            <div className="muted small">{r.description}</div>
          </td>
          <td>{LEVEL[r.level]}</td>
          <td>
            {/* a day, not a moment: the same one in every time zone */}
            <time dateTime={r.date}>{new Date(r.date).toLocaleDateString(undefined, { timeZone: "UTC" })}</time>
          </td>
          <td>{r.minutes} min</td>
          <td>{r.hidden ? <span className="muted">Nobody</span> : "Everyone"}</td>
          <td className="admin-actions">
            {r.hidden ? (
              <button className="btn small" disabled={list.busy} onClick={() => list.act(() => change("posts", r.id, { hidden: false }), "The post is public again. It can take 5 minutes to show everywhere.")}>
                Show
              </button>
            ) : (
              <button
                className="btn small"
                disabled={list.busy}
                onClick={() =>
                  list.act(() => change("posts", r.id, { hidden: true }), "The post is hidden. It can take 5 minutes to disappear everywhere.", {
                    title: "Hide this post?",
                    message: `“${r.title}” will leave the blog, and its address will say there is no article. You can show it again at any time.`,
                    ok: "Hide",
                  })
                }
              >
                Hide
              </button>
            )}
            <button
              className="btn small danger"
              disabled={list.busy}
              onClick={() =>
                list.act(() => remove("posts", r.id), "Deleted.", {
                  title: "Delete this post?",
                  message: `“${r.title}” will be deleted with its pictures and the files it was made from. Posts aren't kept in git, so only a copy on your computer would be left. It can't be undone. To take it down for now, hide it instead.`,
                  ok: "Delete",
                })
              }
            >
              Delete
            </button>
          </td>
        </tr>
      ))}
    </ListFrame>
  );
}
