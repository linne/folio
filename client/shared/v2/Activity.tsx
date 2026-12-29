import { useRef } from "react";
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
import { buildHumanLabel } from "./ranker";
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
  const visible = !!first || !!ready || (desktop && !!jobs.length);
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
                {ready.autoSendToKindle && (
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
                      ? "Kindle preview failed"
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
        ) : (
          desktop &&
          !ready &&
          !!jobs.length && (
            <button className="line" onClick={showActivity}>
              <Check />
              Activity
              <ChevronRight className="end" />
            </button>
          )
        )}
      </div>
    </div>
  );
}
function TaskRow({ j }: { j: Task }) {
  const { state, prefs, get, setPanel, open } = useFolio();
  const v = j.volume;
  function retry(how: "same" | "next" | "send") {
    get(v, { retry: how, jobKey: j.key });
  }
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
            Open
          </button>
        )}
      </div>
      {state.live && j.explanation && <p>{j.explanation}</p>}
      {state.live && j.phase === "failed" && j.canRetry && (
        <button className="primary" onClick={() => retry("next")}>
          Try Another Edition
        </button>
      )}
      {state.live && failed(j) && !j.quiet && (
        <button className="link" onClick={() => state.remove(j.key!)}>
          Dismiss alert
        </button>
      )}
      {!state.live && failed(j) && (
        <>
          {j.phase === "failed" ? (
            <>
              <p>
                Download unavailable. The selected{" "}
                {j.edition.format.toUpperCase()} edition didn’t respond.
              </p>
              {fallback(j, prefs) ? (
                <button className="primary" onClick={() => retry("next")}>
                  Try Another Edition
                </button>
              ) : (
                <p>No other editions are currently available for this book.</p>
              )}
            </>
          ) : (
            <p>
              The book is in your library. The Kindle preview couldn’t finish.
            </p>
          )}
          <div className="recovery">
            <button
              className="link"
              onClick={() => retry(j.phase === "failed" ? "same" : "send")}
            >
              {j.phase === "failed" ? "Retry" : "Retry Send"}
            </button>
            <button className="link" onClick={() => state.remove(v.id)}>
              Dismiss
            </button>
          </div>
          <details>
            <summary>Error details</summary>
            <p>
              {j.phase === "failed"
                ? "Demo transfer timed out for " + j.edition.rawFilename
                : "Simulated delivery interruption. Your library copy is safe."}
            </p>
          </details>
        </>
      )}
    </div>
  );
}
export function Activity() {
  const { state } = useFolio();
  const recent = state.jobs.filter((j) => j.phase === "ready"),
    busy = state.jobs.filter((j) => j.phase !== "ready");
  return (
    <Sheet title="Activity">
      {state.live ? (
        <button className="link" onClick={state.live.refresh}>
          Refresh activity
        </button>
      ) : (
        <p>Demo only. Downloads, imports and delivery are simulated.</p>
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
      {!busy.length && !recent.length && <p>Books you add will appear here.</p>}
    </Sheet>
  );
}
