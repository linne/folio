import { useEffect, useRef, useState, type RefObject } from "react";
import {
  Search,
  X,
  Clock3,
  ChevronRight,
  Star,
  Settings,
  ChevronDown,
  History,
  ArrowUpRight,
  BookOpen,
} from "lucide-react";
import {
  scopes,
  sorted,
  shelves,
  filterWorks,
  sortLabels,
  matches,
  mediaLabel,
  byline,
  duration,
  active,
  failed,
  type Volume,
  type Scope,
  type Shelf,
} from "./domain";
import {
  useFolio,
  Scopes,
  BookCard,
  Rating,
  Rail,
  Cover,
  Ring,
} from "./common";

export function Heading({
  title,
  library = false,
}: {
  title: string;
  library?: boolean;
}) {
  const { setPanel, prefs, state } = useFolio();
  return (
    <header className="heading">
      <h1>{title}</h1>
      {!state.live && (
        <button
          className="demo-label"
          aria-label="Demo settings"
          onClick={() => setPanel("settings")}
        >
          <span>Demo</span>
        </button>
      )}
      {library && (
        <>
          <button
            className="sort-btn"
            aria-label={"Sort by " + sortLabels[prefs.sort]}
            onClick={() => setPanel("sort")}
          >
            {sortLabels[prefs.sort]}
            <ChevronDown size={15} />
          </button>
          <button
            className="icon gear"
            aria-label="Settings"
            onClick={() => setPanel("settings")}
          >
            <Settings size={19} />
          </button>
        </>
      )}
    </header>
  );
}
export function Library({
  scope,
  choose,
}: {
  scope: Shelf;
  choose: (s: Shelf) => void;
}) {
  const { prefs, works, search, state } = useFolio();
  const [limit, more] = useState(72);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!end.current) return;
    const watch = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting) more((i) => i + 72);
      },
      { rootMargin: "600px" },
    );
    watch.observe(end.current);
    return () => watch.disconnect();
  }, [limit, scope, works.length, prefs.sort, prefs.density]);
  const list = sorted(
    filterWorks(works, scope, prefs, state.volumes),
    prefs.sort,
  );
  return (
    <>
      <Heading title="Library" library />
      {state.live?.notice}
      <div
        className="filters library-filter"
        role="group"
        aria-label="Library filters"
      >
        {(Object.keys(shelves) as Shelf[])
          .filter((s) => state.live?.audio !== false || s !== "audiobook")
          .map((s) => (
            <button
              key={s}
              aria-pressed={s === scope}
              onClick={() => choose(s)}
            >
              {shelves[s]}
              {s === "all" && " (" + works.length + ")"}
            </button>
          ))}
      </div>
      {list.length ? (
        <div
          role="region"
          aria-label="Library books"
          className={"grid " + prefs.density}
        >
          {list.slice(0, limit).map(({ item, versions }) => (
            <BookCard
              v={item}
              key={item.workId}
              audioView={scope === "audiobook"}
              dual={versions.length > 1}
              rated={!!state.live || prefs.sort === "rating"}
              showGet={prefs.density === "list"}
            />
          ))}
          {limit < list.length && (
            <div ref={end}>
              <button className="link" onClick={() => more((i) => i + 72)}>
                Show more
              </button>
            </div>
          )}
        </div>
      ) : state.live && !["want", "favourite"].includes(scope) ? (
        <div className="empty" role="status">
          <BookOpen size={30} />
          <h2>
            {state.live.loading ? "Opening your library…" : "No books here yet"}
          </h2>
          {!state.live.loading && (
            <button className="link" onClick={state.live.refresh}>
              Refresh
            </button>
          )}
        </div>
      ) : (
        <div className="empty">
          <BookOpen size={30} />
          <h2>
            {scope === "favourite"
              ? "No favourites yet"
              : "Your reading list is empty"}
          </h2>
          <p>
            Open a book and select{" "}
            {scope === "favourite" ? "Favourite" : "Want to Read"} to save it
            here.
          </p>
          <button className="link" onClick={() => search("")}>
            Find a book
          </button>
        </div>
      )}
    </>
  );
}
export function Discover() {
  const { state, works, search, showActivity } = useFolio();
  const [scope, setScope] = useState<Scope>("all");
  const authors = new Set(works.flatMap((w) => w.item.authors));
  const owned = new Set(works.map((w) => w.item.workId));
  if (state.live) {
    const live = state.live;
    const top = works
      .flatMap((w) =>
        w.versions.filter((v) =>
          scope === "all" ? w.item === v : scope === v.kind,
        ),
      )
      .sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0));
    const names = [...new Set(top.flatMap((v) => v.authors))]
      .filter(Boolean)
      .slice(0, 6);
    return (
      <>
        <Heading title="Discover" />
        {live.find ? (
          <>
            <Scopes value={scope} choose={setScope} />
            <button className="look-for" onClick={() => search("", scope)}>
              <Search size={19} />
              Find a title or author
            </button>
            <button className="line" onClick={showActivity}>
              <History size={19} />
              Activity <ChevronRight className="end" />
            </button>
            <Rail
              title="Top rated in your library"
              list={top.filter((v) => v.rating).slice(0, 10)}
            />
            {names.length > 0 && (
              <section className="suggest">
                <h2>Explore authors you own</h2>
                {names.map((name) => (
                  <button key={name} onClick={() => search(name, scope)}>
                    {name}
                    <ArrowUpRight className="end" />
                  </button>
                ))}
              </section>
            )}
          </>
        ) : (
          <p className="empty">
            Enable discovery in Settings to find more books.
          </p>
        )}
      </>
    );
  }
  const titles = state.volumes.filter(
    (x) => scope === "all" || x.kind === scope,
  );
  const picks = titles.filter(
    (v) => v.kind === (scope === "audiobook" ? "audiobook" : "ebook"),
  );
  const featured = picks.sort(
    (a, b) =>
      Number(owned.has(a.workId)) - Number(owned.has(b.workId)) ||
      Number(!!a.added) - Number(!!b.added) ||
      (scope === "audiobook"
        ? (b.duration ?? 0) - (a.duration ?? 0)
        : (b.rating ?? 0) - (a.rating ?? 0)),
  );
  const companions = titles
    .filter((v) => !v.added && owned.has(v.workId))
    .sort(
      (a, b) => Number(b.kind === "audiobook") - Number(a.kind === "audiobook"),
    );
  const familiar = titles.filter(
    (v) => v.authors.some((a) => authors.has(a)) && !owned.has(v.workId),
  );
  const favourites = titles
    .filter((v) => v.added && (scope !== "all" || v.kind === "ebook"))
    .sort((a, b) => (b.rating || 0) - (a.rating || 0));
  return (
    <>
      <Heading title="Discover" />
      <Scopes value={scope} choose={setScope} />
      <Rail title="Featured & Popular" list={featured} />
      <Rail title="Complete Your Collection" list={companions} />
      <Rail
        title="More by Authors You Own"
        list={[...familiar, ...favourites].slice(0, 7)}
      />
    </>
  );
}

export function SearchDock({
  input,
  q,
  edit,
  scope,
  choose,
  remember,
}: {
  input: RefObject<HTMLInputElement | null>;
  q: string;
  edit: (s: string) => void;
  scope: Scope;
  choose: (s: Scope) => void;
  remember: () => void;
}) {
  const { state } = useFolio();
  const prompt =
    state.live && !state.live.find
      ? "Search by title or author"
      : "Search your library or find new books";
  return (
    <div className="dock">
      <Scopes value={scope} choose={choose} />
      <form
        role="search"
        className="searchbox"
        onSubmit={(e) => {
          e.preventDefault();
          remember();
          input.current?.blur();
        }}
      >
        <Search size={20} />
        <input
          ref={input}
          type="search"
          aria-label={prompt}
          placeholder={prompt}
          value={q}
          onChange={(e) => edit(e.target.value)}
          enterKeyHint="search"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          maxLength={140}
        />
        {q && (
          <button
            type="button"
            className="icon"
            aria-label="Clear search"
            onClick={() => {
              edit("");
              input.current?.focus();
            }}
          >
            <X size={18} />
          </button>
        )}
      </form>
    </div>
  );
}
function Result({
  v,
  remember,
  owned = false,
}: {
  v: Volume;
  remember: () => void;
  owned?: boolean;
}) {
  const { state, get, open, showActivity } = useFolio();
  const job = state.jobs.find((j) => j.volume.id === v.id),
    audio = v.kind === "audiobook";
  const view = () => {
    remember();
    open(v);
  };
  return (
    <div className={"result" + (owned ? " local" : "")}>
      <button className="hit" onClick={view}>
        <Cover v={v} square={audio} />
        <span className="row-info">
          <strong>{v.title}</strong>
          <span>{byline(v)}</span>
          <span className="meta">
            <Rating v={v} />
            <span>
              {audio
                ? v.duration
                  ? duration(v) + " · Audio"
                  : "Audiobook"
                : v.pages
                  ? "Ebook · " + v.pages + " pp"
                  : "Ebook"}
            </span>
          </span>
          {audio && v.narrator && <span>Read by {v.narrator}</span>}
        </span>
      </button>
      {owned ? (
        <button className="quiet badge-btn" onClick={view}>
          In Library
        </button>
      ) : job && (active(job) || failed(job)) ? (
        <button
          className="get"
          aria-label={"Activity for " + v.title}
          onClick={showActivity}
        >
          {failed(job) ? "Fix" : <Ring job={job} />}
        </button>
      ) : (
        <button
          className="get"
          aria-label={"Get " + v.title + " " + mediaLabel(v).toLowerCase()}
          onClick={() => {
            remember();
            get(v);
          }}
        >
          Get
        </button>
      )}
    </div>
  );
}
export function Results({
  q,
  scope,
  recent,
  setRecent,
  edit,
  remember,
  shortcut,
}: {
  q: string;
  scope: Scope;
  recent: string[];
  setRecent: (s: string[]) => void;
  edit: (s: string) => void;
  remember: () => void;
  shortcut: "" | "rated" | "new";
}) {
  const { state, prefs, works } = useFolio();
  const [available, setAvailable] = useState("");
  useEffect(() => {
    setAvailable("");
    if (!q.trim()) return;
    const timer = setTimeout(() => setAvailable(q), 300);
    return () => clearTimeout(timer);
  }, [q, scope]);
  const [quick, choose] = useState(shortcut);
  const [limit, more] = useState(64);
  useEffect(() => more(64), [q, scope]);
  useEffect(() => {
    if (q) choose("");
  }, [q]);
  if (!q.trim() && !quick)
    return (
      <section className="suggest">
        {recent.length > 0 && (
          <>
            <h2>Recent</h2>
            {recent.map((x) => (
              <div className="recent" key={x}>
                <button onClick={() => edit(x)}>
                  <Clock3 />
                  {x}
                </button>
                <button
                  className="icon"
                  aria-label={"Remove " + x}
                  onClick={() => setRecent(recent.filter((y) => y !== x))}
                >
                  <X />
                </button>
              </div>
            ))}
          </>
        )}
        <h2>Shortcuts</h2>
        <button onClick={() => choose("rated")}>
          <Star />
          Top rated unread
          <ChevronRight className="end" />
        </button>
        <button onClick={() => choose("new")}>
          <History />
          Recently added
          <ChevronRight className="end" />
        </button>
      </section>
    );
  const local = sorted(
    filterWorks(works, scope, prefs).filter(
      (w) =>
        matches(w.item, q) &&
        (!quick ||
          quick === "new" ||
          (w.item.rating && !prefs.read.includes(w.item.workId))),
    ),
    quick ? (quick === "rated" ? "rating" : "newest") : prefs.sort,
  );
  const live = state.live;
  const searched = live?.term === q.trim();
  const ready = live
    ? !live.find || !q.trim() || (searched && !live.busy)
    : q === available;
  const extra = sorted(
    (ready && q.trim() ? (live ? live.offers : state.volumes) : [])
      .filter(
        (v) =>
          !v.added &&
          (scope === "all" || scope === v.kind) &&
          (live || matches(v, q)),
      )
      .map((item) => ({ item, added: 0 })),
    prefs.sort,
  );
  return (
    <div className="results">
      {quick && (
        <button className="link" onClick={() => choose("")}>
          {quick === "rated" ? "Top rated unread" : "Recently added"}{" "}
          <X size={16} />
        </button>
      )}
      {live?.find && q.trim() && (
        <div className="more-query">
          <button
            className="line"
            disabled={live.busy || q.trim().length < 2}
            onClick={() => {
              remember();
              live.lookup(q.trim());
            }}
          >
            <Search size={18} />
            {live.busy
              ? "Finding books…"
              : searched
                ? "Search again"
                : "Find more books"}
            <ChevronRight className="end" />
          </button>
          <p role="status">
            {searched && live.info
              ? live.info
              : !searched && !live.busy
                ? "Search outside your library by title or author."
                : ""}
          </p>
        </div>
      )}
      {local.length > 0 && (
        <section>
          <h2>
            In Your Library <span>({local.length})</span>
          </h2>
          {local.slice(0, limit).map(({ item }) => (
            <Result key={item.id} v={item} remember={remember} owned />
          ))}
          {limit < local.length && (
            <button className="link" onClick={() => more(limit + 64)}>
              Show more results
            </button>
          )}
        </section>
      )}
      {!!extra.length && (
        <section>
          <h2>
            Available to Add <span>({extra.length})</span>
          </h2>
          {extra.map(({ item }) => (
            <Result key={item.id} v={item} remember={remember} />
          ))}
        </section>
      )}
      {ready && !local.length && !extra.length && !live?.info && (
        <div role="status" className="empty">
          <Search />
          <h2>No matches</h2>
          <p>Try a shorter title, another author or a different format.</p>
          {!live && (
            <button
              className="link"
              onClick={() => {
                choose("");
                edit("Drift Atlas");
              }}
            >
              Try Drift Atlas <ArrowUpRight size={16} />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
