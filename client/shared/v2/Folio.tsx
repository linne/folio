import {
  useState,
  useMemo,
  useEffect,
  useRef,
  useLayoutEffect,
  type ReactNode,
} from "react";
import {
  BookOpen,
  LibraryBig,
  Compass,
  Search,
  Headphones,
  Bookmark,
  Heart,
  Settings as Gear,
} from "lucide-react";
import { context, type Panel } from "./common";
import {
  defaults,
  filterWorks,
  groupWorks,
  shelves,
  type Method,
  type Shelf,
  type Volume,
  type Scope,
  type Session,
  type Prefs,
  type Tab,
  type StartOptions,
} from "./domain";
import { Heading, SearchDock, Library, Discover, Results } from "./Browse";
import { Editions, Options, Detail } from "./Detail";
import { Activity, ActivityPill } from "./Activity";
import { SortSheet, Settings, Help } from "./Settings";
import "./tokens.css";
import "./folio.css";

function preferences(saved: string) {
  try {
    const p = JSON.parse(localStorage.getItem(saved) || "null");
    if (
      p &&
      ["newest", "rating", "title", "author"].includes(p.sort) &&
      ["want", "favourite", "read"].every((k) => Array.isArray(p[k]))
    )
      return { ...defaults, ...p } as Prefs;
    const last = localStorage.getItem("folio.library.sort");
    if (last === "rating" || last === "author" || last === "title")
      return { ...defaults, sort: last } as Prefs;
  } catch {}
  return defaults;
}
function parse() {
  const hash = location.hash;
  const id = hash.match(/^#\/book\/([\w-]+)$/)?.[1];
  const tab: Tab =
    hash === "#/discover" || hash === "#/find"
      ? "discover"
      : hash === "#/search"
        ? "search"
        : id && ["discover", "search"].includes(history.state?.source)
          ? history.state.source
          : "library";
  return { tab, id };
}
const tabs = { library: LibraryBig, discover: Compass, search: Search };
const icons = {
  all: LibraryBig,
  ebook: BookOpen,
  audiobook: Headphones,
  want: Bookmark,
  favourite: Heart,
};

function useViewport() {
  useEffect(() => {
    const vv = window.visualViewport;
    const root = document.documentElement;
    const fit = () => {
      if (!vv || vv.scale !== 1) return;
      root.style.setProperty("--vh", vv.height + "px");
      root.style.setProperty("--top", vv.offsetTop + "px");
      root.classList.toggle("keyboard", innerHeight - vv.height > 95);
    };
    fit();
    vv?.addEventListener("resize", fit);
    vv?.addEventListener("scroll", fit);
    return () => {
      vv?.removeEventListener("resize", fit);
      vv?.removeEventListener("scroll", fit);
    };
  }, []);
}

export function Folio({ session: state }: { session: Session }) {
  useViewport();
  const [{ tab, id }, route] = useState(parse);
  const live = state.live;
  const saved = live ? "folio.library.v2" : "folio.demo.v2";
  const [localPrefs, update] = useState<Prefs>(() => preferences(saved));
  const prefs = useMemo(
    () => ({ ...localPrefs, ...live?.preferences }),
    [localPrefs, live?.preferences],
  );
  const [scope, choose] = useState<Shelf>("all");
  useEffect(() => {
    if (live?.audio === false && scope === "audiobook") choose("all");
  }, [live?.audio, scope]);
  const [q, type] = useState(""),
    [searchScope, narrow] = useState<Scope>("all"),
    [recent, save] = useState<string[]>([]);
  useEffect(() => {
    if (live?.audio === false && searchScope === "audiobook") narrow("all");
  }, [live?.audio, searchScope]);
  const [panel, setPanel] = useState<Panel>(null),
    [notice, notify] = useState(""),
    [chosen, pick] = useState<Record<string, string>>({});
  const input = useRef<HTMLInputElement>(null),
    previous = useRef<HTMLElement | null>(null),
    previousTab = useRef(""),
    lastFocus = useRef<HTMLElement | null>(null);
  const shelf = useRef<HTMLElement>(null),
    searchPage = useRef<HTMLElement>(null);
  const volumes = state.volumes;
  const works = useMemo(
    () => groupWorks(volumes.filter((x) => x.added)),
    [volumes],
  );
  const inspect = live?.inspect;
  useEffect(() => {
    inspect?.(id);
  }, [id, inspect]);
  const v = volumes.find((b) => b.id === id);
  const tasks = state.jobs.some((j) => !j.quiet && j.phase !== "ready");
  const setPrefs = (patch: Partial<Prefs>) =>
    update((p) => ({ ...p, ...patch }));
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = prefs.theme;
    const scheme = matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      document
        .querySelector('meta[name="theme-color"]')
        ?.setAttribute(
          "content",
          prefs.theme === "dark" || (prefs.theme === "system" && scheme.matches)
            ? "#0e0e10"
            : "#faf9f7",
        );
    };
    apply();
    scheme.addEventListener("change", apply);
    try {
      localStorage.setItem(saved, JSON.stringify(localPrefs));
      if (live) localStorage.setItem("folio.library.sort", localPrefs.sort);
    } catch {}
    return () => scheme.removeEventListener("change", apply);
  }, [localPrefs, saved]);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => notify(""), 3600);
    return () => clearTimeout(t);
  }, [notice]);
  useEffect(() => {
    const change = () => {
      setPanel(null);
      route(parse());
    };
    window.addEventListener("hashchange", change);
    window.addEventListener("popstate", change);
    return () => {
      window.removeEventListener("hashchange", change);
      window.removeEventListener("popstate", change);
    };
  }, []);
  function navigate(path: string, source: Tab, replace = false) {
    const next = "#/" + path;
    if (location.hash !== next)
      history[replace ? "replaceState" : "pushState"]({ source }, "", next);
    route(parse());
    setPanel(null);
  }
  function close() {
    if (id && history.state?.source) history.back();
    else navigate(tab === "library" ? "" : tab, tab, true);
  }
  function open(b: Volume) {
    if (!id) previous.current = document.activeElement as HTMLElement;
    input.current?.blur();
    navigate("book/" + b.id, tab, !!id);
  }
  function to(t: Tab) {
    if (t === "search" && tab !== "search") {
      previousTab.current = tab;
      lastFocus.current = document.activeElement as HTMLElement;
    }
    if (tab === t && !id) {
      if (t === "search") input.current?.focus();
      else document.querySelector("main:not([hidden])")?.scrollTo(0, 0);
      return;
    }
    navigate(t === "library" ? "" : t, t, !!id);
  }
  function search(query: string, scope: Scope = "all") {
    type(query);
    narrow(scope);
    to("search");
  }
  function edit(value: string) {
    type(value);
    searchPage.current?.scrollTo(0, 0);
  }
  function remember() {
    const term = q.trim();
    if (term)
      save((old) => [term, ...old.filter((x) => x !== term)].slice(0, 4));
  }
  function changeScope(s: Shelf) {
    choose(s);
    if (tab !== "library" || id) to("library");
    shelf.current?.scrollTo(0, 0);
  }
  useLayoutEffect(() => {
    if (
      !id &&
      tab === "search" &&
      (!previous.current || !previous.current.isConnected)
    )
      input.current?.focus({ preventScroll: true });
    if (!id && previous.current) {
      if (
        previous.current.isConnected &&
        previous.current.getClientRects().length
      )
        previous.current.focus({ preventScroll: true });
      previous.current = null;
    }
  }, [tab, id]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (panel || document.querySelector("dialog[open]")) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        to("search");
        requestAnimationFrame(() => input.current?.select());
      }
      if (e.key === "Escape") {
        e.preventDefault();
        if (id) close();
        else if (tab === "search") {
          to(previousTab.current === "discover" ? "discover" : "library");
          requestAnimationFrame(() =>
            lastFocus.current?.focus({ preventScroll: true }),
          );
        }
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  useEffect(() => {
    const show = () => setPanel("activity");
    if (live && location.hash === "#/activity") show();
    addEventListener("folio-activity", show);
    return () => removeEventListener("folio-activity", show);
  }, []);
  const showActivity = () => {
    input.current?.blur();
    setPanel("activity");
  };
  function get(b: Volume, options: StartOptions = {}) {
    setPanel(null);
    input.current?.blur();
    state.add(b, options, prefs);
    if (id) close();
  }
  function file(b: Volume) {
    return (
      chosen[b.id] ||
      (!live && state.jobs.find((j) => j.volume.id === b.id)?.edition.format) ||
      b.formats.find((f) => f.format === "epub")?.format ||
      b.formats[0]?.format ||
      "epub"
    );
  }
  function play(b: Volume, method: Method = prefs.method) {
    setPanel(null);
    state.dismiss();
    if (live) {
      if (b.kind === "ebook") live.deliver(b, file(b));
      else open(b);
      return;
    }
    if (b.kind === "audiobook") {
      notify("Listening preview · No audio in this demo");
      return;
    }
    if (state.failNext === "send") {
      state.simulate(undefined);
      notify("Kindle preview failed. Your book is still in the library.");
      return;
    }
    notify(
      "Kindle preview · " +
        file(b).toUpperCase() +
        " via " +
        method +
        " · Nothing sent",
    );
  }
  const page = (key: Tab, content: ReactNode) => (
    <main
      key={key}
      ref={key === "library" ? shelf : key === "search" ? searchPage : null}
      className={"page " + key}
      hidden={tab !== key}
      onScroll={(e) =>
        e.currentTarget.classList.toggle(
          "compact",
          e.currentTarget.scrollTop > 45,
        )
      }
    >
      {content}
    </main>
  );
  return (
    <context.Provider
      value={{
        state,
        prefs,
        open,
        close,
        search,
        works,
        setPrefs,
        setPanel,
        tell: notify,
        play,
        get,
        file,
        showActivity,
      }}
    >
      <div
        onClickCapture={(event) => {
          // Safari does not focus buttons on pointer activation. Keep a real focus
          // target for the dialog or detail inspector to restore on dismissal.
          const button = (event.target as Element).closest("button");
          if (
            button &&
            !button.closest("dialog") &&
            button !== document.activeElement
          )
            button.focus({ preventScroll: true });
        }}
        className={[
          "app",
          "at-" + tab,
          id ? "inspecting" : "",
          tasks || state.ready ? "working" : "",
          state.ready ? "finishing" : "",
        ].join(" ")}
      >
        <aside className="sidebar">
          <div className="brand">
            <span>
              <LibraryBig size={20} />
            </span>
            Folio {!live && <small>Demo</small>}
          </div>
          <button
            className="trigger"
            aria-label="Search"
            aria-current={tab === "search" ? "page" : undefined}
            onClick={() => to("search")}
          >
            <Search size={17} />
            Search books<kbd>⌘K</kbd>
          </button>
          <nav aria-label="Library">
            <h2>Library</h2>
            {(Object.keys(shelves) as Shelf[])
              .filter((s) => live?.audio !== false || s !== "audiobook")
              .map((s) => {
                const Icon = icons[s],
                  count = filterWorks(works, s, prefs, volumes).length;
                return (
                  <button
                    key={s}
                    aria-current={
                      scope === s && tab === "library" ? "page" : undefined
                    }
                    onClick={() => changeScope(s)}
                  >
                    <Icon />
                    {s === "all" ? "All Books" : shelves[s]}{" "}
                    <small className="end">{count}</small>
                  </button>
                );
              })}
            {live?.find !== false && (
              <>
                <h2>Explore</h2>
                <button
                  aria-current={tab === "discover" ? "page" : undefined}
                  onClick={() => to("discover")}
                >
                  <Compass />
                  Discover
                </button>
              </>
            )}
          </nav>
          <div className="side-foot">
            <ActivityPill desktop />
            <button className="line" onClick={() => setPanel("settings")}>
              <Gear />
              Settings
            </button>
          </div>
        </aside>
        <div className="stage">
          <div className="pages" inert={!!id}>
            {page("library", <Library scope={scope} choose={changeScope} />)}
            {page("discover", <Discover />)}
            {page(
              "search",
              <>
                <Heading title="Search" />
                <Results
                  q={q}
                  scope={searchScope}
                  recent={recent}
                  setRecent={save}
                  edit={edit}
                  remember={remember}
                  shortcut=""
                />
              </>,
            )}
            {tab === "search" && (
              <SearchDock
                input={input}
                q={q}
                scope={searchScope}
                choose={narrow}
                edit={edit}
                remember={remember}
              />
            )}
          </div>
          {id && (
            <>
              <div className="veil" onClick={close} />
              {v ? (
                <Detail key={v.id} v={v} />
              ) : (
                <article className="detail empty">
                  <h2>
                    {live?.detailError ||
                      (live?.loading ? "Opening book…" : "Book unavailable")}
                  </h2>
                  {live?.detailError && (
                    <button className="link" onClick={live.retryDetail}>
                      Retry
                    </button>
                  )}
                  <button className="link" onClick={close}>
                    Back to library
                  </button>
                </article>
              )}
            </>
          )}
          <div className="mobile-bottom">
            <ActivityPill />
            <nav className="tabbar" aria-label="Primary navigation">
              {(Object.keys(tabs) as Tab[])
                .filter((t) => live?.find !== false || t !== "discover")
                .map((t) => {
                  const Icon = tabs[t];
                  return (
                    <button
                      key={t}
                      aria-current={tab === t ? "page" : undefined}
                      onClick={() => to(t)}
                    >
                      <Icon />
                      {t[0].toUpperCase() + t.slice(1)}
                    </button>
                  );
                })}
            </nav>
          </div>
        </div>
        {(notice || live?.issue) && (
          <div className="notice" role="status">
            {notice || live?.issue}
          </div>
        )}
        {panel === "settings" &&
          (live ? live.settings(() => setPanel(null)) : <Settings />)}
        {panel === "activity" && <Activity />}
        {panel === "help" && <Help />}
        {panel === "sort" && <SortSheet />}
        {panel === "editions" && v && v.editions.length > 0 && (
          <Editions v={v} />
        )}
        {panel === "options" && v && (
          <Options v={v} setFile={(s) => pick({ ...chosen, [v.id]: s })} />
        )}
      </div>
    </context.Provider>
  );
}
