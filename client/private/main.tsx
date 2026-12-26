import { createRoot } from "react-dom/client";
import {
  createContext,
  useContext,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { ArrowUpRight } from "lucide-react";
import { Library, type Provider } from "../shared/Library";
import { Problem, Rating, type DeliveryProps } from "../shared/ui";
import {
  api,
  message,
  RequestError,
  setToken,
  type Status,
  type Session,
} from "./api";
import { Delivery, Download } from "./Delivery";
import { Settings } from "./Settings";
import "./private.css";

import { SignIn, Connect } from "./Login";

function Private({ initial, lock }: { initial: Session; lock: () => void }) {
  const [s, update] = useState<Status>(initial),
    [settings, setSettings] = useState(false),
    [error, fail] = useState("");
  const [pending, setPending] = useState(false);
  useEffect(() => {
    update(initial);
  }, [initial]);
  const version = useRef(0),
    last = useRef(s);
  last.current = s;
  const refresh = useCallback(async (auto = false) => {
    if (!last.current.connected || document.hidden) return;
    const ticket = ++version.current;
    try {
      const result = await api<Status>("refresh", "POST", { auto });
      if (ticket === version.current) {
        fail("");
        update(result);
      }
    } catch (e) {
      fail(message(e));
    }
  }, []);
  useEffect(() => {
    if (!s.connected) return;
    if (!s.scanning && Date.now() - s.checked >= 300000) refresh(true);
    const poll = setInterval(() => refresh(true), 300000);
    return () => clearInterval(poll);
  }, [s.connected, refresh]);
  useEffect(() => {
    if (!s.scanning) return;
    const timer = setInterval(async () => {
      if (document.hidden) return;
      const ticket = ++version.current;
      try {
        const status = await api<Status>("library");
        if (ticket === version.current) {
          update(status);
          fail("");
        }
      } catch (e) {
        fail(message(e));
      }
    }, 750);
    return () => clearInterval(timer);
  }, [s.scanning]);
  useEffect(() => {
    const show = () => {
      if (!document.hidden && Date.now() - last.current.checked >= 300000)
        refresh(true);
    };
    document.addEventListener("visibilitychange", show);
    return () => document.removeEventListener("visibilitychange", show);
  }, [refresh]);
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const waiting = () => setPending(true);
    const blocked = (event: MessageEvent) => {
      if (event.data === "close-others")
        fail("Close other Folio windows before updating.");
    };
    navigator.serviceWorker.addEventListener("message", blocked);
    navigator.serviceWorker.ready.then((reg) => {
      if (reg.waiting) waiting();
      reg.addEventListener("updatefound", () =>
        reg.installing?.addEventListener("statechange", () => {
          if (reg.waiting) waiting();
        }),
      );
    });
    return () =>
      navigator.serviceWorker.removeEventListener("message", blocked);
  }, []);
  async function logout() {
    try {
      await api("session", "DELETE");
      lock();
      new BroadcastChannel("folio-session").postMessage("logout");
    } catch (e) {
      fail(message(e));
    }
  }
  if (!s.connected) return <Connect active={s} done={update} />;
  const provider: Provider = {
    revision: s.revision,
    newest: s.newest,
    indexing: s.scanning && !s.checked,
    incomplete: !s.checked,
    page: (q, sort, after) =>
      api(
        "books?" +
          new URLSearchParams({ q, sort, ...(after ? { after } : {}) }),
      ),
    detail: (id) =>
      api<Awaited<ReturnType<Provider["detail"]>>>("books/" + id).catch((e) => {
        if (e.status === 404) return null;
        throw e;
      }),
    score: (b) => (
      <>
        <a
          className="score"
          rel="noopener noreferrer"
          target="_blank"
          href={
            "https://www.goodreads.com/" +
            (b.goodreads
              ? "book/show/" + b.goodreads
              : "search?q=" +
                encodeURIComponent(
                  b.isbn || b.title + " " + b.authors.join(" "),
                ))
          }
        >
          <Rating book={b} />
          {b.rating ? "Goodreads" : "Look up on Goodreads"}
          {b.ratingCount != null && (
            <span>{b.ratingCount.toLocaleString("en-US")} ratings</span>
          )}
          <ArrowUpRight size={16} />
        </a>
        {b.source && b.observed && (
          <p className="source">
            From {b.source}　·　Checked{" "}
            {new Date(b.observed).toLocaleDateString("en-US", {
              month: "short",
              day: "numeric",
              year: "numeric",
            })}
          </p>
        )}
      </>
    ),
    Download,
    Delivery: PrivateDelivery,
    refresh: () => refresh(),
    menu: (close) => (
      <>
        <button
          className="narrow"
          onClick={() => {
            close();
            refresh();
          }}
        >
          Refresh
        </button>
        <button
          onClick={() => {
            close();
            setSettings(true);
          }}
        >
          Settings
        </button>
        <button
          onClick={() => {
            close();
            logout();
          }}
        >
          Sign out
        </button>
        {pending && (
          <button
            onClick={() => {
              close();
              navigator.serviceWorker.ready.then((r) => {
                r.waiting?.postMessage("update");
              });
              navigator.serviceWorker.addEventListener(
                "controllerchange",
                () => location.reload(),
                { once: true },
              );
            }}
          >
            Update Folio
          </button>
        )}
      </>
    ),
    notice:
      error || s.error || s.warning ? (
        <div className="notice" role="status">
          <span>
            <strong>
              {error ||
                (s.error
                  ? s.checked
                    ? "Showing saved library"
                    : "Indexing incomplete"
                  : s.warning)}
            </strong>
            <small>
              {s.checked
                ? "Last updated " + new Date(s.checked).toLocaleString()
                : s.error}
            </small>
          </span>
          <button className="link" onClick={() => refresh()}>
            Retry
          </button>
        </div>
      ) : s.scanning && s.checked ? (
        <p role="status" className="muted">
          Refreshing…
        </p>
      ) : null,
  };
  return (
    <Current.Provider value={s}>
      <Library provider={provider} />
      {settings && (
        <Settings
          s={s}
          update={(state) => {
            version.current++;
            update(state);
          }}
          close={() => setSettings(false)}
          disconnect={() => {
            lock();
            new BroadcastChannel("folio-session").postMessage("logout");
          }}
        />
      )}
    </Current.Provider>
  );
}

const Current = createContext<Status | null>(null);
function PrivateDelivery(props: DeliveryProps) {
  return <Delivery {...props} status={useContext(Current)!} />;
}
function App() {
  const [session, setSession] = useState<Session | null>(),
    [offline, setOffline] = useState(false);
  const generation = useRef(0);
  const lock = useCallback(() => {
    window.dispatchEvent(new Event("folio-cleanup"));
    generation.current++;
    setToken("");
    setSession(null);
    setOffline(false);
    document.body.classList.remove("checking");
  }, []);
  const enter = useCallback((s: Session) => {
    setToken(s.csrf);
    setSession(s);
    setOffline(false);
  }, []);
  const resume = useCallback(async () => {
    const ticket = ++generation.current;
    try {
      const s = await api<Session>("session");
      if (ticket === generation.current) enter(s);
    } catch (e) {
      if (ticket !== generation.current) return;
      if (e instanceof RequestError && e.status === 401) lock();
      else {
        setOffline(true);
        setSession(undefined);
      }
    } finally {
      if (ticket === generation.current)
        document.body.classList.remove("checking");
    }
  }, [enter, lock]);
  useEffect(() => {
    const hide = () => {
      document.body.classList.add("checking");
    };
    const show = () => {
      if (document.hidden) hide();
      else resume();
    };
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) resume();
    };
    const channel = new BroadcastChannel("folio-session");
    channel.onmessage = lock;
    resume();
    addEventListener("folio-locked", lock);
    addEventListener("pagehide", hide);
    addEventListener("pageshow", restored);
    document.addEventListener("visibilitychange", show);
    return () => {
      channel.close();
      removeEventListener("folio-locked", lock);
      removeEventListener("pagehide", hide);
      removeEventListener("pageshow", restored);
      document.removeEventListener("visibilitychange", show);
    };
  }, [resume, lock]);
  useEffect(() => {
    if (!session) return;
    const timer = setTimeout(
      () => {
        if (session.expires <= Date.now()) lock();
        else resume();
      },
      Math.min(2147483647, session.expires - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [session, lock, resume]);
  if (offline)
    return (
      <Problem
        message="Can’t reach Folio. Check Wi-Fi or VPN."
        retry={resume}
      />
    );
  if (session === undefined)
    return (
      <p role="status" className="problem">
        Opening Folio…
      </p>
    );
  return session ? (
    <Private key={session.csrf} initial={session} lock={lock} />
  ) : (
    <SignIn done={enter} />
  );
}
if ("serviceWorker" in navigator)
  navigator.serviceWorker
    .register("/sw.js", { updateViaCache: "none" })
    .catch(() => {});
createRoot(document.getElementById("root")!).render(<App />);
