import {
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  type ComponentType,
  type ReactNode,
} from "react";
import {
  Check,
  ChevronDown,
  ChevronLeft,
  Ellipsis,
  Link,
  RotateCw,
  Search,
  Send,
  SlidersHorizontal,
  X,
} from "lucide-react";
import type { Book, Format, Page, Sort } from "./model";
import {
  Brand,
  Cover,
  Demo,
  Mark,
  Modal,
  Problem,
  Rating,
  type DeliveryProps,
} from "./ui";
export type Provider = {
  demo?: boolean;
  revision: string;
  newest: boolean;
  page: (q: string, sort: Sort, after?: string) => Promise<Page>;
  detail: (id: string) => Promise<Book | null>;
  Delivery: ComponentType<DeliveryProps>;
  Download: ComponentType<{ book: Book; format: Format; primary?: boolean }>;
  score: (book: Book) => ReactNode;
  menu: (close: () => void) => ReactNode;
  refresh?: () => void;
  notice?: ReactNode;
  indexing?: boolean;
  incomplete?: boolean;
};
const route = () =>
  location.hash.match(/^#\/book\/([\w-]{1,100})$/)?.[1] ??
  (location.hash.length > 2 ? "missing" : "");
function useViewport() {
  useEffect(() => {
    const view = window.visualViewport;
    if (!view) return;
    function fit() {
      if (view!.scale !== 1) return;
      const root = document.documentElement;
      root.style.setProperty("--vh", view!.height + "px");
      root.style.setProperty("--top", view!.offsetTop + "px");
      root.classList.toggle("short", view!.height < 300);
      root.classList.toggle(
        "large",
        parseFloat(getComputedStyle(root).fontSize) * 22 > view!.width &&
          parseFloat(getComputedStyle(root).fontSize) > 19,
      );
      const field = document.querySelector<HTMLInputElement>(".field input");
      if (field)
        field.placeholder = root.classList.contains("large")
          ? "Search"
          : "Search by title or author";
    }
    const observer = new ResizeObserver(fit);
    const heading = document.querySelector(".heading h1");
    if (heading) observer.observe(heading);
    fit();
    view.addEventListener("resize", fit);
    view.addEventListener("scroll", fit);
    return () => {
      observer.disconnect();
      view.removeEventListener("resize", fit);
      view.removeEventListener("scroll", fit);
    };
  }, []);
}
export function Library({ provider: p }: { provider: Provider }) {
  useViewport();
  const [id, setId] = useState(route),
    [q, setQ] = useState(""),
    [sort, setSort] = useState<Sort>("newest");
  const [panel, setPanel] = useState<"" | "more" | "sort">("");
  const [page, setPage] = useState<Page>(),
    [error, setError] = useState(""),
    [reload, setReload] = useState(0);
  const [focus, setFocus] = useState(false);
  const input = useRef<HTMLInputElement>(null),
    shelf = useRef<HTMLDivElement>(null),
    end = useRef<HTMLButtonElement>(null);
  const source = useRef(p);
  source.current = p;
  const was = useRef({ q: "", sort, offset: 0, focus: "", loaded: 0 });
  const pending = useRef<{ id: string; top: number } | null>(null);
  const generation = useRef(0);
  const [busy, setBusy] = useState(false);
  const searching = !!q.trim();
  const [rev, setRev] = useState(p.revision);
  const sinceTouch = useRef(0);
  useEffect(() => {
    if (id || panel || rev === p.revision) return;
    const timer = setInterval(() => {
      if (Date.now() - sinceTouch.current > 500) {
        setRev(p.revision);
        clearInterval(timer);
      }
    }, 180);
    return () => clearInterval(timer);
  }, [p.revision, id, rev, panel]);
  useEffect(() => {
    const go = () => {
      setPanel("");
      setFocus(false);
      setId(route());
    };
    window.addEventListener("hashchange", go);
    window.addEventListener("popstate", go);
    return () => {
      window.removeEventListener("hashchange", go);
      window.removeEventListener("popstate", go);
    };
  }, []);
  useLayoutEffect(() => {
    if (!id && was.current.focus) {
      const el = document.getElementById(was.current.focus);
      el?.focus({ preventScroll: true });
      if (
        el &&
        (el.getBoundingClientRect().top < 0 ||
          el.getBoundingClientRect().top > innerHeight - 100)
      )
        el.scrollIntoView({ block: "center" });
    }
  }, [id]);
  useEffect(() => {
    const token = ++generation.current,
      el = shelf.current!,
      prev = was.current;
    const changed = prev.q !== q || prev.sort !== sort;
    if (!prev.q.trim() && searching) {
      prev.offset = el.scrollTop;
      prev.loaded = page?.books.length || 0;
    }
    const restore = !!prev.q.trim() && !searching;
    const anchor =
      !changed && !id
        ? [...el.querySelectorAll<HTMLElement>(".book")].find(
            (a) => a.getBoundingClientRect().bottom > 0,
          )
        : null;
    const oldTop = anchor?.getBoundingClientRect().top ?? 0;
    const count = restore
      ? prev.loaded
      : !changed
        ? (page?.books.length ?? 0)
        : 0;
    prev.q = q;
    prev.sort = sort;
    setBusy(true);
    setError("");
    async function run() {
      let result = await source.current.page(q, sort);
      while (
        result.next &&
        token === generation.current &&
        result.books.length < count
      ) {
        const next = await source.current.page(q, sort, result.next);
        result = { ...next, books: [...result.books, ...next.books] };
      }
      if (token !== generation.current) return;
      pending.current = anchor
        ? { id: anchor.id, top: oldTop }
        : { id: "", top: restore ? prev.offset : 0 };
      setPage(result);
    }
    run()
      .catch((e) => {
        if (token === generation.current) setError(e.message);
      })
      .finally(() => {
        if (token === generation.current) setBusy(false);
      });
    return () => {
      generation.current++;
    };
  }, [q, sort, rev, reload]);
  useLayoutEffect(() => {
    const target = pending.current,
      el = shelf.current;
    if (!target || !el) return;
    const book = target.id && document.getElementById(target.id);
    if (book) el.scrollTop += book.getBoundingClientRect().top - target.top;
    else if (!target.id) el.scrollTop = target.top;
    pending.current = null;
  }, [page]);
  function more() {
    if (!page?.next || busy) return;
    const token = generation.current;
    setBusy(true);
    p.page(q, sort, page.next)
      .then((next) => {
        if (token === generation.current)
          setPage({ ...next, books: [...page.books, ...next.books] });
      })
      .catch((e) => {
        if (token === generation.current) setError(e.message);
      })
      .finally(() => {
        if (token === generation.current) setBusy(false);
      });
  }
  useEffect(() => {
    if (!end.current || !page?.next || busy || id || error) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting) more();
      },
      { root: shelf.current, rootMargin: "450px" },
    );
    io.observe(end.current);
    return () => io.disconnect();
  }, [page, busy, id, error]);
  function open(b: Book) {
    was.current.focus = "book-" + b.id;
    input.current?.blur();
    setFocus(false);
    history.pushState({ fromShelf: true }, "", "#/book/" + b.id);
    setId(b.id);
  }
  function back() {
    if (history.state?.fromShelf) history.back();
    else {
      history.replaceState(null, "", location.pathname);
      setId("");
    }
  }
  function clear() {
    setQ("");
    input.current?.focus();
  }
  const options: Record<Sort, string> = {
    newest: p.newest ? "Recently added" : "Library order",
    title: "Title",
    author: "Author",
    rating: "Rating",
  };
  const sortChoices = (Object.keys(options) as Sort[]).map((k) => (
    <button
      key={k}
      role="menuitemradio"
      aria-checked={k === sort}
      onClick={() => {
        setSort(k);
        setPanel("");
      }}
    >
      {options[k]}
      {sort === k && <Check />}
    </button>
  ));
  const books = page?.books ?? [];
  return (
    <>
      <div
        className={
          "shelf " + (searching ? "searching " : "") + (focus ? "editing" : "")
        }
        hidden={!!id}
        ref={shelf}
        onPointerDown={() => (sinceTouch.current = Date.now())}
        onScroll={() => (sinceTouch.current = Date.now())}
      >
        <header className="wrap">
          <div className="desktopbar">
            <Brand />
            {p.demo && <Demo />}
          </div>
          <div className="search" role="search">
            <div className="field">
              <Search />
              <input
                ref={input}
                type="search"
                inputMode="search"
                value={q}
                maxLength={160}
                placeholder="Search by title or author"
                autoComplete="off"
                autoCapitalize="off"
                spellCheck="false"
                aria-label="Search by title or author"
                onFocus={() => setFocus(true)}
                onBlur={() => setFocus(false)}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.preventDefault();
                    setQ("");
                    input.current?.blur();
                  }
                  if (e.key === "Enter") input.current?.blur();
                }}
              />
              {q && (
                <button
                  className="icon clear"
                  aria-label="Clear search"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={clear}
                >
                  <X />
                </button>
              )}
            </div>
            <button
              className="cancel"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setQ("");
                setFocus(false);
                input.current?.blur();
              }}
            >
              Cancel
            </button>
          </div>
          <div className="heading">
            <h1>
              <span className="mobileMark">
                <Mark />
              </span>
              <span className="libraryTitle">Library</span>
              <span className="searchTitle">Search</span>
            </h1>
            {p.demo && <Demo />}
            <span className="count" role="status">
              {page
                ? page.total + " " + (page.total === 1 ? "book" : "books")
                : ""}
            </span>
            <button
              className="sort"
              aria-label={"Sort by " + options[sort]}
              onClick={() => setPanel("sort")}
            >
              <span className="wide">{options[sort]}</span>
              <span className="narrow">
                {sort === "newest" && p.newest ? "Newest" : options[sort]}
              </span>
              <ChevronDown size={17} />
            </button>
          </div>
          <div className="actions">
            {p.refresh && (
              <button
                className="icon wide"
                aria-label="Refresh"
                onClick={p.refresh}
              >
                <RotateCw />
              </button>
            )}
            <button
              className="icon menu"
              aria-label="More options"
              onClick={() => setPanel("more")}
            >
              <Ellipsis className="narrow" />
              <SlidersHorizontal className="wide" />
            </button>
          </div>
        </header>
        <main className="wrap">
          {p.notice}
          {p.indexing && (
            <p role="status" className="muted">
              {searching ? "Searching indexed books" : "Indexing your library…"}
            </p>
          )}
          {!page && !error && <p role="status">Loading books…</p>}
          {error && (
            <Problem message={error} retry={() => setReload((x) => x + 1)} />
          )}
          {page &&
            !error &&
            !books.length &&
            !busy &&
            !p.indexing &&
            !p.incomplete && (
              <Problem
                message={
                  searching
                    ? "No books found for ‘" + q + "’"
                    : "Your library is empty"
                }
                label={searching ? "Clear search" : "Refresh"}
                retry={
                  searching
                    ? clear
                    : (p.refresh ?? (() => setReload((x) => x + 1)))
                }
              />
            )}
          <div
            className="books"
            aria-busy={busy}
            aria-label={searching ? "Search results" : "Library books"}
            role="region"
          >
            {books.map((b, i) => (
              <a
                className="book"
                id={"book-" + b.id}
                key={b.id}
                href={"#/book/" + b.id}
                onClick={(e) => {
                  if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
                    e.preventDefault();
                    open(b);
                  }
                }}
              >
                <Cover book={b} priority={i < 4} />
                <div className="metadata">
                  <strong>{b.title}</strong>
                  <div className="byline">
                    <span className="authors">{b.authors.join(", ")}</span>
                    <Rating book={b} demo={p.demo} />
                  </div>
                </div>
              </a>
            ))}
          </div>
          {page?.next && (
            <button
              ref={end}
              disabled={busy}
              className="link load"
              onClick={more}
            >
              {busy ? "Loading…" : "More books"}
            </button>
          )}
        </main>
      </div>
      {panel && (
        <Modal
          label={panel === "sort" ? "Sort by" : "Library menu"}
          close={() => setPanel("")}
          kind="options"
        >
          <h2>{panel === "sort" ? "Sort by" : "Library"}</h2>
          {panel === "more" && p.menu(() => setPanel(""))}
          <div
            role="menu"
            aria-label="Sort by"
            className={panel === "sort" ? "" : "miniSort"}
          >
            {panel === "more" && <strong>Sort by</strong>}
            {sortChoices}
          </div>
        </Modal>
      )}
      {id && <Detail key={id} id={id} p={p} back={back} />}
    </>
  );
}
function Detail({
  id,
  p,
  back,
}: {
  id: string;
  p: Provider;
  back: () => void;
}) {
  const [book, setBook] = useState<Book | null>(),
    [error, setError] = useState(""),
    [retry, setRetry] = useState(0);
  const [selected, select] = useState(""),
    [sheet, show] = useState(false),
    [copied, copy] = useState("");
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    let ok = true;
    setError("");
    p.detail(id)
      .then((b) => {
        if (ok) setBook(b);
      })
      .catch((e) => {
        if (ok) setError(e.message);
      });
    return () => {
      ok = false;
    };
  }, [id, retry]);
  useEffect(() => {
    title.current?.focus({ preventScroll: true });
  }, [book]);
  const format =
    book?.formats.find((f) => f.format === selected) ||
    book?.formats.find((f) => f.format === "epub") ||
    book?.formats[0];
  const canSend =
    format &&
    ["epub", "pdf"].includes(format.format) &&
    (!format.size || format.size <= 200000000);
  async function shareLink() {
    try {
      await navigator.clipboard.writeText(
        location.origin + location.pathname + "#/book/" + id,
      );
      copy("Link copied");
      setTimeout(() => copy(""), 2000);
    } catch {
      copy("manual");
    }
  }
  return (
    <div className="detail">
      <div className="detailInner">
        <nav>
          <button className="icon" aria-label="Back to library" onClick={back}>
            <ChevronLeft />
          </button>
          {p.demo && <Demo />}
          {book && (
            <button
              className="icon"
              aria-label="Copy book link"
              onClick={shareLink}
            >
              <Link size={20} />
            </button>
          )}
        </nav>
        {copied === "manual" ? (
          <Modal label="Book link" close={() => copy("")}>
            <h2>Copy book link</h2>
            <input
              aria-label="Book link"
              readOnly
              onFocus={(e) => e.target.select()}
              value={location.origin + location.pathname + "#/book/" + id}
            />
          </Modal>
        ) : (
          copied && (
            <span className="toast" role="status">
              {copied}
            </span>
          )
        )}
        {error ? (
          <Problem message={error} retry={() => setRetry((x) => x + 1)} />
        ) : book === null ? (
          <Problem
            message="This book is no longer in your library"
            label="Library"
            retry={back}
          />
        ) : !book ? (
          <p className="problem" role="status">
            Loading book…
          </p>
        ) : (
          <main>
            <div className="hero">
              <Cover hero book={book} />
            </div>
            <div className="info">
              <h1 ref={title} tabIndex={-1}>
                {book.title}
              </h1>
              <p className="author">{book.authors.join(", ")}</p>
              {p.score(book)}
              {book.summary && <Summary text={book.summary} />}
            </div>
            <div className="handoff">
              {format ? (
                <>
                  <div className="formats">
                    <span>Format</span>
                    {book.formats.length === 1 ? (
                      <strong>{format.format.toUpperCase()}</strong>
                    ) : (
                      <div
                        className="segments"
                        role="group"
                        aria-label="Choose format"
                      >
                        {book.formats.map((f) => (
                          <button
                            key={f.format}
                            aria-pressed={format === f}
                            onClick={() => select(f.format)}
                          >
                            {f.format.toUpperCase()}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  {canSend && (
                    <button className="primary" onClick={() => show(true)}>
                      <Send size={20} />
                      {p.demo ? "Preview Send to Kindle" : "Send to Kindle"}
                    </button>
                  )}
                  <p.Download book={book} format={format} primary={!canSend} />
                  {sheet && (
                    <p.Delivery
                      book={book}
                      format={format}
                      close={() => show(false)}
                    />
                  )}
                </>
              ) : (
                <p className="muted">
                  No downloadable file. Check permissions or available formats
                  in Calibre.
                </p>
              )}
            </div>
          </main>
        )}
      </div>
    </div>
  );
}
function Summary({ text }: { text: string }) {
  const [full, toggle] = useState(false);
  return (
    <div className="summary">
      {text.length > 310 && !full
        ? text.slice(0, 300).replace(/\s+\S*$/, "") + "…"
        : text}
      {text.length > 310 && (
        <button className="link" onClick={() => toggle(!full)}>
          {full ? "Show less" : "Read more"}
        </button>
      )}
    </div>
  );
}
