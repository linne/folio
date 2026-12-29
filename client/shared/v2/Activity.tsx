import { useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  ChevronRight,
  Headphones,
  Send,
  X,
  LoaderCircle,
} from "lucide-react";
import {
  active,
  failed,
  completion,
  fallback,
  status,
  type Task,
} from "./domain";
import { buildHumanLabel, formatBytes } from "./ranker";
import { Cover, Ring, Sheet, useFolio } from "./common";

export function ActivityPill({ desktop = false }: { desktop?: boolean }) {
  const { state, showActivity, open, play } = useFolio();
  const x = useRef(0);
  const { jobs, ready, announcement } = state;
  const busy = jobs.filter((j) => !j.quiet && active(j));
  const problems = jobs.filter((j) => !j.quiet && failed(j));
  const first = busy[0] || problems[0];
  const many = busy.length > 1;
  const progress = Math.round(
    busy.reduce((n, j) => n + j.progress, 0) / Math.max(1, busy.length),
  );
  const v = ready?.volume;
  const visible = !!first || !!ready;
  return (
    <div
      className={
        "activity-wrap" +
        (visible ? " showing" : "") +
        (ready ? " has-ready" : "")
      }
      aria-live="polite"
      aria-atomic="false"
    >
      <span className="sr">{announcement}</span>
      <div aria-live="off">
        {ready && v && (
          <div
            role="group"
            aria-label="Completed"
            className="completion"
            onTouchStart={(e) => (x.current = e.touches[0].clientX)}
            onTouchEnd={(e) => {
              if (Math.abs(e.changedTouches[0].clientX - x.current) > 55)
                state.dismiss();
            }}
          >
            <div className="complete-text">
              <Cover v={v} />
              <strong>
                {!state.live && ready.autoSendToKindle && (
                  <small>Preview only · Nothing sent</small>
                )}
                {completion(ready)}
              </strong>
              <button
                aria-label="Dismiss notification"
                className="icon"
                onClick={state.dismiss}
              >
                <X size={17} />
              </button>
            </div>
            <div className="toast-actions">
              <button
                onClick={() => {
                  state.dismiss();
                  open(v);
                }}
              >
                Open
              </button>
              {!ready.autoSendToKindle &&
                !ready.deliveryOnly &&
                (!state.live || v.kind === "ebook") && (
                  <button onClick={() => play(v)}>
                    {v.kind === "ebook" ? (
                      <>
                        <Send size={15} />
                        Send to Kindle
                      </>
                    ) : (
                      <>
                        <Headphones size={15} />
                        Listen
                      </>
                    )}
                  </button>
                )}
            </div>
          </div>
        )}
        {first ? (
          <button
            className={"activity-pill" + (!busy.length ? " problem" : "")}
            onClick={showActivity}
          >
            <span className="sr">Activity</span>
            <span className="stack">
              {many && <Cover v={busy[1].volume} />}
              <Cover v={first.volume} />
            </span>
            <span className="pill-text">
              {many
                ? "Adding " +
                  busy.length +
                  " books" +
                  (busy.some((j) => j.indeterminate)
                    ? ""
                    : " · " + progress + "%")
                : first.phase === "failed" && first.label
                  ? first.label + " · " + first.volume.title
                  : first.phase === "failed"
                    ? "Couldn’t add " + first.volume.title
                    : first.phase === "sendFailed"
                      ? status(first)
                      : first.phase === "downloading"
                        ? "Downloading " + first.volume.title
                        : first.phase === "queued"
                          ? first.volume.title + " · Waiting…"
                          : status(first)}
              {failed(first) && <small>Tap to fix</small>}
            </span>
            {many ? (
              <LoaderCircle className="spin" />
            ) : failed(first) ? (
              <AlertCircle />
            ) : (
              <>
                <small>
                  {first.phase === "downloading" &&
                    !first.indeterminate &&
                    first.progress + "%"}
                </small>
                <Ring job={first} />
              </>
            )}
            {!!busy.length && !!problems.length && <i className="error-dot" />}
          </button>
        ) : null}
      </div>
    </div>
  );
}
export function Recovery({ j }: { j: Task }) {
  const { state, prefs, get, chooseEdition, setPanel } = useFolio();
  const [loading, setLoading] = useState(false);
  const [issue, problem] = useState("");
  const v = j.volume;
  const delivery = j.phase === "sendFailed";
  const next = fallback(j, prefs);
  const canRetry = !delivery && (j.canRetry ?? true);
  async function manual() {
    setLoading(true);
    problem("");
    try {
      const book = state.live ? await state.live.reloadOffer(j) : v;
      if (book?.editions.length) chooseEdition(book);
      else problem("No matching editions are available right now.");
    } catch {
      problem("Couldn’t refresh editions. Check your connection.");
    } finally {
      setLoading(false);
    }
  }
  return (
    <div className="recovery-panel">
      <p role="alert">
        {j.explanation ||
          (delivery
            ? "The Kindle preview stopped. Your library copy is safe."
            : "This edition didn’t finish downloading.")}
      </p>
      {delivery && j.canRetry !== false && (
        <button
          className="primary"
          onClick={() => {
            setPanel(null);
            if (state.live) state.live.deliver(v, j.edition.format);
            else get(v, { retry: "send" });
          }}
        >
          Retry Send
        </button>
      )}
      {canRetry && (
        <>
          {next && (
            <p className="next-choice">
              Next up · {buildHumanLabel(next)} · {formatBytes(next.sizeBytes)}
            </p>
          )}
          {next || !v.editions.length ? (
            <button
              className="primary"
              disabled={loading}
              onClick={() =>
                get(v, {
                  retry: "next",
                  jobKey: j.key,
                  autoSend: j.prepareKindle,
                })
              }
            >
              Try next best edition
            </button>
          ) : (
            <p>No untried editions are left.</p>
          )}
          <button className="link" disabled={loading} onClick={manual}>
            {loading ? "Checking editions…" : "Choose edition manually"}
          </button>
          {issue && <p role="alert">{issue}</p>}
        </>
      )}
      <details>
        <summary>Technical details</summary>
        <p>
          {j.technical ||
            (delivery
              ? "DEMO_SEND_FAILED · Simulated interruption"
              : "DEMO_TIMEOUT · " + j.edition.rawFilename)}
        </p>
      </details>
      <button className="link" onClick={() => state.remove(j.key ?? v.id)}>
        Dismiss
      </button>
    </div>
  );
}
function TaskRow({ j }: { j: Task }) {
  const { state, setPanel, open } = useFolio();
  const v = j.volume;
  return (
    <div className="task">
      <div className="task-line">
        <Cover v={v} square={v.kind === "audiobook"} />
        <div>
          <strong>{v.title}</strong>
          <small>
            {buildHumanLabel(j.edition)}
            {j.prepareKindle && active(j) && " · Prepare for Kindle"}
            {j.autoSendToKindle && " · " + j.method + " preview"}
          </small>
          <span className={failed(j) ? "bad" : "task-state"}>{status(j)}</span>
          {active(j) && (
            <progress
              aria-label={"Progress for " + v.title}
              value={j.indeterminate ? undefined : j.progress}
              max={100}
            />
          )}
        </div>
        {!state.live && active(j) && j.phase !== "sending" && (
          <button
            className="icon end"
            aria-label={"Cancel " + v.title}
            onClick={() => state.remove(v.id)}
          >
            <X />
          </button>
        )}
        {j.phase === "ready" && (
          <button
            className="link end"
            onClick={() => {
              setPanel(null);
              open(v);
            }}
          >
            Open book
          </button>
        )}
      </div>
      {failed(j) && !j.quiet && <Recovery j={j} />}
      {failed(j) && j.quiet && j.explanation && <p>{j.explanation}</p>}
    </div>
  );
}
export function Activity() {
  const { state } = useFolio();
  const recent = state.jobs.filter((j) => j.phase === "ready" || j.quiet),
    busy = state.jobs.filter((j) => active(j) && !j.quiet),
    problems = state.jobs.filter((j) => failed(j) && !j.quiet);
  return (
    <Sheet title="Activity">
      {state.live ? (
        <button className="link" onClick={state.live.refresh}>
          Refresh activity
        </button>
      ) : (
        <p>Demo only. Downloads, imports and delivery are simulated.</p>
      )}
      {!!problems.length && (
        <>
          <h3>Needs attention</h3>
          {problems.map((j) => (
            <TaskRow key={j.key ?? j.volume.id} j={j} />
          ))}
        </>
      )}
      {!!busy.length && (
        <>
          <h3>{state.live ? "Downloads" : "In Progress"}</h3>
          {busy.map((j) => (
            <TaskRow key={j.key ?? j.volume.id} j={j} />
          ))}
        </>
      )}
      {!!recent.length && (
        <>
          <h3>Recent</h3>
          {recent.map((j) => (
            <TaskRow key={j.key ?? j.volume.id} j={j} />
          ))}
        </>
      )}
      {!problems.length && !busy.length && !recent.length && (
        <p>Books you add will appear here.</p>
      )}
    </Sheet>
  );
}
