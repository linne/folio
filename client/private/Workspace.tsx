import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { History, LogOut, RefreshCw, Download as Update } from "lucide-react";
import { Folio } from "../shared/v2/Folio";
import { useFolio } from "../shared/v2/common";
import type {
  Prefs,
  StartOptions,
  Volume,
  Session,
  LiveLibrary,
  Task,
} from "../shared/v2/domain";
import type { Book, Format } from "../shared/model";
import { api, message, RequestError, type Status } from "./api";
import { BookScore } from "./BookScore";
import { Delivery, Download } from "./Delivery";
import { Settings } from "./Settings";
import { IntegrationSettings, type useIntegrations } from "./Discover";
import type { Edition, Job, Results } from "./types";
import { activities, remaining, results, sameTitle } from "./collection";
import { useCatalog } from "./useCatalog";

type Props = {
  status: Status;
  tools: ReturnType<typeof useIntegrations>;
  error: string;
  refresh: () => void;
  logout: () => void;
  update: (s: Status) => void;
  disconnect: () => void;
  upgrade?: () => void;
};
function Actions({
  refresh,
  logout,
  upgrade,
}: Pick<Props, "refresh" | "logout" | "upgrade">) {
  const { prefs, setPrefs, showActivity, setPanel, state } = useFolio();
  return (
    <>
      <button
        className="line"
        onClick={() => {
          setPanel(null);
          refresh();
        }}
      >
        <RefreshCw />
        Refresh
      </button>
      {(state.live?.find || state.jobs.length > 0) && (
        <button className="line" onClick={showActivity}>
          <History />
          Activity
        </button>
      )}
      {upgrade && (
        <button
          className="line"
          onClick={() => {
            setPanel(null);
            upgrade();
          }}
        >
          <Update />
          Update Folio
        </button>
      )}
      <button className="line" onClick={logout}>
        <LogOut />
        Sign out
      </button>
      <h3>Appearance</h3>
      <div className="switch">
        {(["system", "light", "dark"] as const).map((theme) => (
          <button
            key={theme}
            aria-pressed={prefs.theme === theme}
            onClick={() => setPrefs({ theme })}
          >
            {theme[0].toUpperCase() + theme.slice(1)}
          </button>
        ))}
      </div>
    </>
  );
}

export function Workspace({
  status: s,
  tools,
  error,
  refresh,
  logout,
  update,
  disconnect,
  upgrade,
}: Props) {
  const data = tools.state,
    integration = data?.prefs;
  const catalog = useCatalog(
    [
      s.revision,
      data?.revision,
      data?.audioRevision,
      integration?.audio,
      s.checked > 0,
    ].join(":"),
  );
  const enabled = !!integration?.find;
  const [remote, setRemote] = useState<{
    term: string;
    rows: Edition[];
    info: string;
    busy: boolean;
  }>({ term: "", rows: [], info: "", busy: false });
  const [optimistic, stage] = useState<Job[]>([]);
  const [dismissed, clear] = useState(new Set<string>());
  const [ready, announce] = useState<Task>();
  const [issue, alert] = useState("");
  const [delivery, show] = useState<{ book: Book; format: Format }>();
  const [handoffs, setHandoffs] = useState<Task[]>([]);
  const [saved, setSaved] = useState(s.deliveryIssues ?? []);
  const restored = useMemo(
    () =>
      saved.flatMap((issue): Task[] => {
        const volume = catalog.books.find(
          (b) => b.id === issue.book && b.kind === "ebook",
        );
        if (!volume || handoffs.some((t) => t.volume.id === issue.book))
          return [];
        const share =
          issue.code === "SHARE_UNAVAILABLE" ||
          issue.code === "FILE_PREPARATION_FAILED";
        const uncertain =
          issue.code === "unknown" || issue.code === "submitting";
        const label = share
          ? "Sharing failed. Download the original file instead."
          : uncertain
            ? "Email result unknown. Check Kindle before sending again."
            : "Email failed. Check your settings.";
        return [
          {
            key: "delivery-" + volume.id,
            volume,
            phase: "sendFailed",
            deliveryOnly: true,
            edition: {
              id: issue.format,
              format: issue.format,
              language: "",
              sizeBytes: 0,
              mediaType: "ebook",
            },
            updated: issue.updated,
            start: issue.updated,
            label,
            explanation: label,
            technical: issue.code,
            canRetry: !uncertain,
            method: share ? "Native Share" : "Email",
            autoSendToKindle: false,
            failedEditionIds: [],
            progress: 0,
          },
        ];
      }),
    [catalog.books, saved, handoffs],
  );
  const changes = useRef(Promise.resolve());
  const record = useCallback((book: string, code?: string, format?: string) => {
    setSaved((old) => old.filter((r) => r.book !== book));
    changes.current = changes.current
      .then(() => api<void>("delivery-issues", "POST", { book, code, format }))
      .catch(() =>
        alert(
          "Couldn’t save the latest delivery status. Check Activity before retrying.",
        ),
      );
  }, []);
  const report = useCallback(
    (t: Task) => {
      setHandoffs((old) => [
        t,
        ...old.filter((x) => x.volume.id !== t.volume.id),
      ]);
      if (t.phase === "ready") {
        announce(t);
        record(t.volume.id);
      } else if (t.phase === "sendFailed")
        record(t.volume.id, t.technical, t.edition.format);
    },
    [record],
  );
  const inFlight = useRef(new Set<string>()),
    prepare = useRef(new Set<string>());
  const previous = useRef<Map<string, string>>(new Map()),
    mounted = useRef(true);
  const searchId = useRef(0);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      searchId.current++;
    };
  }, []);
  useEffect(() => {
    if (enabled) return;
    searchId.current++;
    setRemote({ term: "", rows: [], info: "", busy: false });
    stage([]);
    prepare.current.clear();
    announce(undefined);
  }, [enabled]);
  useEffect(() => {
    if (issue) {
      const t = setTimeout(() => alert(""), 7000);
      return () => clearTimeout(t);
    }
  }, [issue]);
  useEffect(() => {
    if (ready) {
      const t = setTimeout(() => announce(undefined), 6500);
      return () => clearTimeout(t);
    }
  }, [ready]);
  const offers = useMemo(
    () => results(remote.rows, catalog.books),
    [remote.rows, catalog.books],
  );
  const preferences = useMemo(
    () =>
      integration
        ? {
            preferredLanguage: integration.language,
            preferredEbookFormat: integration.ebook,
            preferredAudioFormat: integration.audiobook,
          }
        : {},
    [integration],
  );
  const jobs = useMemo(
    () => [
      ...optimistic.filter((x) => !data?.jobs.some((j) => j.id === x.id)),
      ...(data?.jobs ?? []),
    ],
    [optimistic, data],
  );
  useEffect(() => {
    if (data)
      stage((list) =>
        list.some((x) => data.jobs.some((j) => j.id === x.id))
          ? list.filter((x) => !data.jobs.some((j) => j.id === x.id))
          : list,
      );
  }, [data]);
  const tasks = useMemo(
    () => activities(jobs, catalog.books, offers, dismissed, prepare.current),
    [jobs, catalog.books, offers, dismissed],
  );
  const volumes = useMemo(
    () => [...catalog.volumes, ...offers],
    [catalog.volumes, offers],
  );
  const deliver = useCallback(async (v: Volume, format?: string) => {
    if (!v.added || v.kind !== "ebook") return;
    try {
      const b = v.detailLoaded ? v : await api<Book>("books/" + v.id);
      if (!mounted.current) return;
      const file =
        b.formats.find((f) => f.format === format) ??
        b.formats.find((f) => f.format === "epub") ??
        b.formats[0];
      if (
        !file ||
        !["epub", "pdf"].includes(file.format) ||
        (file.size && file.size > 200000000)
      ) {
        alert("Open the book to download its original file.");
        return;
      }
      // Preparation opens the real share or confirmation sheet. Never send on a poll.
      show((current) => current ?? { book: b, format: file });
    } catch (e) {
      if (mounted.current) alert(message(e));
    }
  }, []);
  useEffect(() => {
    const before = previous.current;
    for (const t of tasks) {
      const key = t.key!;
      if (
        t.phase === "ready" &&
        before.has(key) &&
        before.get(key) !== "ready" &&
        jobs.find((j) => j.id === key)?.mine
      ) {
        announce(t);
        if (prepare.current.delete(key)) void deliver(t.volume);
      }
    }
    // A verified receipt may precede the final catalog page. Ignore existing
    // completions on sign-in, and wait for the local record for new ones.
    previous.current = new Map(
      tasks.map((t) => {
        const key = t.key!;
        return [
          key,
          jobs.find((j) => j.id === key)?.phase === "ready" &&
          t.phase !== "ready"
            ? (before.get(key) ?? "ready")
            : t.phase,
        ];
      }),
    );
  }, [tasks, deliver, jobs]);
  async function lookup(term: string) {
    if (!enabled || remote.busy || term.length < 2) return;
    const ticket = ++searchId.current;
    setRemote({ term, rows: [], busy: true, info: "" });
    try {
      const res = await api<Results>("find", "POST", { q: term });
      if (ticket === searchId.current)
        setRemote({
          term,
          rows: res.rows,
          busy: false,
          info: res.partial
            ? "Some sources didn’t respond. Showing available results."
            : "",
        });
    } catch (e) {
      if (ticket === searchId.current)
        setRemote({
          term,
          rows: [],
          busy: false,
          info:
            e instanceof RequestError && e.status === 409
              ? "Another search is running. Try again shortly."
              : "Couldn’t finish this search. Try again shortly.",
        });
    }
  }
  async function reloadOffer(j: Task) {
    const ticket = ++searchId.current;
    const term = j.volume.title.slice(0, 140);
    const prior = jobs.find((o) => o.id === j.key);
    if (!prior) return;
    const current = await api<Results>("find", "POST", { q: term });
    if (!mounted.current || ticket !== searchId.current) return;
    const rows = current.rows.filter((x) => sameTitle(x, prior));
    setRemote({ term, rows: current.rows, info: "", busy: false });
    return results(rows, catalog.books)[0];
  }
  async function add(v: Volume, options: StartOptions, p: Prefs) {
    if (!enabled || v.added || inFlight.current.has(v.id)) return;
    inFlight.current.add(v.id);
    let offered: Volume | undefined = v,
      rows = remote.rows;
    const prior = jobs.find((j) => j.id === options.jobKey);
    try {
      if (options.retry && !options.edition) {
        if (!prior || prior.phase !== "failed") return;
        const current = await api<Results>("find", "POST", {
          q: prior.title.slice(0, 140),
        });
        if (!mounted.current) return;
        rows = current.rows.filter((x) => sameTitle(x, prior));
        offered = results(rows, catalog.books)[0];
      }
      const selected =
        options.edition ?? (offered && remaining(offered, jobs, p));
      const row = selected && rows.find((x) => x.id === selected.id);
      if (!row) {
        alert("No other matching edition is available. Try a new search.");
        return;
      }
      if (
        jobs.some(
          (j) => j.id === row.id || (sameTitle(j, row) && j.phase !== "failed"),
        )
      ) {
        alert("Already requested. Check Activity.");
        return;
      }
      const now = Date.now();
      const pending: Job = {
        id: row.id,
        media: row.media,
        title: row.title,
        author: row.author,
        format: row.format,
        phase: "checking",
        mine: true,
        created: now,
        updated: now,
      };
      const retryingSend = prior && prepare.current.delete(prior.id);
      if (options.autoSend || retryingSend || prior?.prepareKindle)
        prepare.current.add(row.id);
      stage((old) => [pending, ...old]);
      try {
        const result = await api<Job>("downloads", "POST", {
          handle: row.handle,
          confirm: true,
          prepareKindle: prepare.current.has(row.id),
        });
        stage((old) => old.map((j) => (j.id === row.id ? result : j)));
      } catch (e) {
        const rejected = e instanceof RequestError && e.status < 500;
        if (rejected) prepare.current.delete(row.id);
        stage((old) =>
          rejected
            ? old.filter((x) => x.id !== row.id)
            : old.map((x) =>
                x.id === row.id ? { ...x, phase: "unknown" } : x,
              ),
        );
        alert(
          rejected
            ? message(e)
            : "Request unconfirmed. Check Activity before trying again.",
        );
      }
      if (mounted.current) void tools.load();
    } catch {
      alert("Couldn’t check other editions. Try another search.");
    } finally {
      inFlight.current.delete(v.id);
    }
  }
  const warning =
    error ||
    catalog.error ||
    tools.fail ||
    (s.error
      ? s.checked
        ? "Showing saved library"
        : "Indexing incomplete"
      : s.warning) ||
    (data?.audioError
      ? "Couldn’t refresh audiobooks."
      : data?.shelfError
        ? "Download status may be out of date."
        : "");
  const refreshAll = () => {
    refresh();
    void tools.load();
    catalog.refresh();
  };
  const live: LiveLibrary = {
    audio: !!integration?.audio,
    find: enabled,
    preferences,
    inspect: catalog.inspect,
    detailError: catalog.detailError,
    retryDetail: catalog.retryDetail,
    loading: catalog.loading || (!s.checked && s.scanning),
    offers,
    lookup,
    reloadOffer,
    issue,
    term: remote.term,
    busy: remote.busy,
    info: remote.info,
    refresh: refreshAll,
    deliver,
    settings: (close) => (
      <Settings
        s={s}
        update={update}
        close={close}
        disconnect={disconnect}
        actions={
          <Actions refresh={refreshAll} logout={logout} upgrade={upgrade} />
        }
        integrations={
          data && <IntegrationSettings data={data} update={tools.update} />
        }
      />
    ),
    score: (b) => (
      <BookScore
        key={b.id}
        book={b}
        update={(status, book) => {
          catalog.applyRating(book);
          update(status);
        }}
      />
    ),
    download: (format, primary) => (
      <Download format={format} primary={primary} />
    ),
    notice: warning ? (
      <div className="warning" role="status">
        {warning}
        <button className="link" onClick={refreshAll}>
          Retry
        </button>
      </div>
    ) : s.scanning ? (
      <p className="warning" role="status">
        Refreshing…
      </p>
    ) : null,
  };
  const session: Session = {
    live,
    volumes,
    jobs: [
      ...handoffs,
      ...restored,
      ...tasks.filter(
        (t) =>
          !t.prepareKindle ||
          ![...handoffs, ...restored].some((d) => d.volume.id === t.volume.id),
      ),
    ],
    ready,
    announcement: ready?.volume.title ?? "",
    add,
    remove: (key) => {
      if (key.startsWith("delivery-")) {
        record(key.slice("delivery-".length));
        setHandoffs((old) => old.filter((j) => j.key !== key));
        return;
      }
      clear((old) => new Set(old).add(key));
      void api("downloads/" + key + "/dismiss", "POST").catch(() => {
        clear((old) => {
          const n = new Set(old);
          n.delete(key);
          return n;
        });
        alert("Couldn’t dismiss this job.");
      });
    },
    dismiss: () => announce(undefined),
    simulate: () => {},
  };
  return (
    <>
      <Folio session={session} />
      {delivery && (
        <Delivery
          {...delivery}
          report={report}
          status={s}
          close={() => show(undefined)}
        />
      )}
    </>
  );
}
