import { useState, useRef, useLayoutEffect, type ReactNode } from "react";
import {
  Bookmark,
  Check,
  ChevronLeft,
  Ellipsis,
  Heart,
  Link2,
  Download,
  Headphones,
  BookOpen,
  Send,
  Play,
  ChevronRight,
} from "lucide-react";
import { Cover, Sheet, Rating, Rail, useFolio } from "./common";
import {
  byline,
  duration,
  mediaLabel,
  failed,
  active,
  status,
  type Volume,
  type Method,
} from "./domain";
import { rankEditions, formatBytes, type EditionCandidate } from "./ranker";
const lang = (e: EditionCandidate) =>
  e.language === "en"
    ? "English"
    : e.language?.toUpperCase() || "Unknown language";

function Synopsis({ text }: { text: string }) {
  const [full, toggle] = useState(false),
    [long, expand] = useState(false);
  const ref = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    const observer = new ResizeObserver(() => {
      if (!full) expand(el.scrollHeight > el.clientHeight + 1);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [full]);
  return (
    <>
      <p className={full ? "" : "clamp"} ref={ref}>
        {text}
      </p>
      {long && (
        <button
          className="link"
          aria-expanded={full}
          onClick={() => toggle(!full)}
        >
          {full ? "Show less" : "Read more"}
        </button>
      )}
    </>
  );
}

export function Detail({ v }: { v: Volume }) {
  const {
    prefs,
    state,
    open,
    close,
    setPanel,
    setPrefs,
    get,
    play,
    search,
    showActivity,
    file,
  } = useFolio();
  const top = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    top.current?.focus({ preventScroll: true });
  }, []);
  const own = !!v.added,
    audio = v.kind === "audiobook",
    other = state.volumes.find(
      (b) => b.workId === v.workId && b.kind !== v.kind,
    );
  const dual = own && other?.added;
  const live = state.live;
  const format = v.formats.find((x) => x.format === file(v));
  const sendable =
    format &&
    ["epub", "pdf"].includes(format.format) &&
    (!format.size || format.size <= 200000000);
  const ranked = rankEditions(v.editions, prefs),
    best = ranked[0];
  const job = state.jobs.find((j) => j.volume.id === v.id);
  const triage = (
    field: "want" | "favourite",
    label: string,
    icon: ReactNode,
  ) => {
    const saved = prefs[field].includes(v.workId);
    return (
      <button
        aria-pressed={saved}
        onClick={() =>
          setPrefs({
            [field]: saved
              ? prefs[field].filter((i) => i !== v.workId)
              : [...prefs[field], v.workId],
          })
        }
      >
        {icon}
        {label}
      </button>
    );
  };
  const more = state.volumes.filter(
    (x) =>
      x.kind === v.kind &&
      x.workId !== v.workId &&
      x.authors.some((a) => v.authors.includes(a)),
  );
  return (
    <article className="detail" aria-label={"Details for " + v.title}>
      <div className="detail-head">
        <button ref={top} className="back" onClick={close}>
          <ChevronLeft size={18} />
          Back
        </button>
        {!live && <span className="demo-tag">Demo</span>}
        {own ? (
          <button
            className="icon"
            onClick={() => setPanel("options")}
            aria-label="More options"
          >
            <Ellipsis />
          </button>
        ) : (
          <span className="available">Available to Add</span>
        )}
      </div>
      <div className="hero">
        <Cover v={v} square={audio} hero />
        <h1>{v.title}</h1>
        <button className="author-link" onClick={() => search(byline(v))}>
          {byline(v)}
        </button>
        {audio && v.narrator && <p className="reader">Read by {v.narrator}</p>}
        <div className="stats">
          {!live && v.rating != null && (
            <span
              title={
                v.ratingCount
                  ? v.ratingCount.toLocaleString("en-US") + " sample ratings"
                  : "Sample rating"
              }
            >
              <Rating v={v} /> Goodreads
            </span>
          )}
          {live ? (
            <>
              {v.rating != null && (
                <span>
                  <Rating v={v} /> Goodreads
                </span>
              )}
              {audio && !!v.duration && <span>{duration(v)}</span>}
              {audio ? (
                <span>Audiobook</span>
              ) : format ? (
                <span>{format.format.toUpperCase()}</span>
              ) : null}
            </>
          ) : (
            <>
              <span>{audio ? duration(v) : v.pages + " pp"}</span>
              <span>
                {audio ? "Unabridged" : own ? file(v).toUpperCase() : "English"}
              </span>
            </>
          )}
        </div>
      </div>
      <div className="actions">
        {!!dual && (
          <div className="switch" role="group" aria-label="Book format">
            {[v, other!]
              .sort(
                (a, b) =>
                  Number(a.kind === "audiobook") -
                  Number(b.kind === "audiobook"),
              )
              .map((x) => (
                <button
                  key={x.id}
                  aria-pressed={x.id === v.id}
                  onClick={() => x.id !== v.id && open(x)}
                >
                  {x.kind === "ebook" ? (
                    <BookOpen size={16} />
                  ) : (
                    <Headphones size={16} />
                  )}
                  {mediaLabel(x)}
                </button>
              ))}
          </div>
        )}
        {!own && !!other?.added && (
          <button className="other-owned" onClick={() => open(other)}>
            <Check size={15} />
            You already own the {mediaLabel(other).toLowerCase()} edition.
            <ChevronRight size={16} />
          </button>
        )}
        {job && (active(job) || failed(job)) ? (
          <button className="primary" onClick={showActivity}>
            {failed(job) ? "View activity" : status(job)}
          </button>
        ) : live && own && !v.detailLoaded ? (
          <p role="status">
            {live.detailError || "Opening details…"}{" "}
            {live.detailError && (
              <button className="link" onClick={live.retryDetail}>
                Retry
              </button>
            )}
          </p>
        ) : live && own && audio ? null : live && own && !sendable ? (
          format ? (
            live.download(format, true)
          ) : (
            <p className="preview-hint">No downloadable file is available.</p>
          )
        ) : own ? (
          <button className="primary" onClick={() => play(v)}>
            {audio ? (
              <>
                <Play size={18} />
                Listen
              </>
            ) : (
              <>
                <Send size={18} />
                Send to Kindle
              </>
            )}
          </button>
        ) : (
          <>
            <button className="primary" onClick={() => get(v)}>
              {audio ? "Get Audiobook" : "Get Book"}
            </button>
            {!audio &&
              (!live || ["pdf", "epub"].includes(best?.edition.format)) && (
                <button
                  className="secondary"
                  onClick={() => get(v, { autoSend: true })}
                >
                  Get &amp; Send to Kindle
                </button>
              )}
            {live &&
              !audio &&
              ["pdf", "epub"].includes(best?.edition.format) && (
                <p className="preview-hint">
                  After import, confirm sharing or email in this window.
                </p>
              )}
            {best && (
              <div className="recommend">
                Recommended: {best.displayLabel} ·{" "}
                {audio && v.duration
                  ? duration(v)
                  : lang(best.edition) +
                    " · " +
                    formatBytes(best.edition.sizeBytes)}
                <button className="link" onClick={() => setPanel("editions")}>
                  Change edition ({ranked.length})
                </button>
              </div>
            )}
          </>
        )}
        {own && !live && (
          <p className="preview-hint">
            {audio
              ? "Listening preview only"
              : "Demo only · Nothing will be sent"}
          </p>
        )}
      </div>
      <div className="synopsis">
        {v.summary && <Synopsis text={v.summary} />}
        {live && v.detailLoaded && (
          <div className="real-score">{live.score(v)}</div>
        )}
        <div className="triage">
          {triage("want", "Want to Read", <Bookmark size={17} />)}
          {triage("favourite", "Favourite", <Heart size={17} />)}
        </div>
        {other && !dual && !other.added && own && (
          <button className="companion" onClick={() => open(other)}>
            {audio ? <BookOpen /> : <Headphones />}View{" "}
            {mediaLabel(other).toLowerCase()} edition
            <ChevronRight className="end" />
          </button>
        )}
        {more.length > 0 && (
          <Rail title={"More by " + byline(v)} list={more.slice(0, 12)} />
        )}
      </div>
    </article>
  );
}

export function Editions({ v }: { v: Volume }) {
  const { prefs, get, state } = useFolio();
  const editions = rankEditions(v.editions, prefs);
  const [choice, pick] = useState(0);
  const picked = (editions[choice] ?? editions[0]).edition;
  return (
    <Sheet title="Choose Edition">
      <div
        className="editions"
        role="radiogroup"
        aria-label="Available editions"
      >
        {editions.map(
          ({ edition: e, isRecommended, displayLabel, displayReason }, i) => (
            <label key={e.id}>
              <input
                type="radio"
                name="format"
                checked={i === choice}
                onChange={() => pick(i)}
              />
              <span>
                {isRecommended && <small>Recommended</small>}
                <strong>{displayLabel}</strong>
                <span>
                  {lang(e)} · {formatBytes(e.sizeBytes)} · {displayReason}
                </span>
              </span>
            </label>
          ),
        )}
      </div>
      <details>
        <summary>Show technical details</summary>
        {state.live ? (
          <p>
            {picked.rawSource || "Unknown source"} ·{" "}
            {picked.format.toUpperCase()}
          </p>
        ) : (
          <p>{picked.rawFilename} · Fictional sample</p>
        )}
      </details>
      <button className="primary" onClick={() => get(v, { edition: picked })}>
        Download Selected Edition
      </button>
    </Sheet>
  );
}

export const methods: Method[] = ["Email", "Native Share", "Download"];
export function Options({
  v,
  setFile,
}: {
  v: Volume;
  setFile: (s: string) => void;
}) {
  const { file, setPanel, play, tell, prefs, setPrefs, state } = useFolio();
  const type = file(v),
    fmt = v.formats.find((f) => f.format === type);
  const read = prefs.read.includes(v.workId);
  return (
    <Sheet title="More options">
      {v.kind === "ebook" && (
        <>
          {v.formats.length > 1 && (
            <>
              <h3>File format</h3>
              <div className="switch">
                {v.formats.map((f) => (
                  <button
                    key={f.format}
                    aria-pressed={f.format === type}
                    onClick={() => setFile(f.format)}
                  >
                    {f.format.toUpperCase()}
                  </button>
                ))}
              </div>
            </>
          )}
          {state.live ? (
            fmt ? (
              <>
                {state.live.download(fmt)}
                {["epub", "pdf"].includes(type) &&
                  (!fmt.size || fmt.size <= 200000000) && (
                    <button className="line" onClick={() => play(v)}>
                      <Send /> Send to Kindle
                    </button>
                  )}
              </>
            ) : null
          ) : (
            <>
              <h3>Preview Kindle delivery</h3>
              {methods.map((method) => (
                <button
                  key={method}
                  className="line"
                  onClick={() => play(v, method)}
                >
                  <Send />
                  {method}
                  {prefs.method === method && (
                    <small className="end">Default</small>
                  )}
                </button>
              ))}
              {fmt && (
                <a className="line" href={fmt.file} download>
                  <Download />
                  Download sample {type.toUpperCase()}
                </a>
              )}
              {!fmt &&
                v.formats.map((f) => (
                  <a key={f.file} className="line" download href={f.file}>
                    <Download />
                    Download sample {f.format.toUpperCase()}
                  </a>
                ))}
            </>
          )}
        </>
      )}
      <button
        className="line"
        onClick={() => {
          setPrefs({
            read: read
              ? prefs.read.filter((x) => x !== v.workId)
              : [...prefs.read, v.workId],
          });
          setPanel(null);
          tell(read ? "Marked unread" : "Marked as read");
        }}
      >
        <Check />
        {read ? "Mark unread" : "Mark as read"}
      </button>
      <button
        className="line"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(
              location.origin + "/#/book/" + v.id,
            );
            setPanel(null);
            tell("Link copied");
          } catch {
            tell("Select the book link in your browser to copy it.");
            setPanel(null);
          }
        }}
      >
        <Link2 />
        Copy book link
      </button>
    </Sheet>
  );
}
