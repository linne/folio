import { createRoot } from "react-dom/client";
import { useEffect, useCallback, useRef, useState } from "react";
import { Problem } from "../shared/ui";
import {
  api,
  message,
  RequestError,
  setToken,
  type Status,
  type Session,
} from "./api";
import { useIntegrations } from "./Discover";
import { Workspace } from "./Workspace";
import { SignIn, Connect } from "./Login";
import "./private.css";

function Private({ initial, lock }: { initial: Session; lock: () => void }) {
  const [s, update] = useState<Status>(initial),
    [error, fail] = useState("");
  const tools = useIntegrations(!!s.integrations && s.connected);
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
      if (event.data === "downloads")
        window.dispatchEvent(new Event("folio-activity"));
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
  return (
    <Workspace
      status={s}
      tools={tools}
      error={error}
      refresh={() => refresh()}
      logout={logout}
      update={(state) => {
        version.current++;
        update(state);
      }}
      disconnect={() => {
        lock();
        new BroadcastChannel("folio-session").postMessage("logout");
      }}
      upgrade={
        pending
          ? () => {
              navigator.serviceWorker.ready.then((r) =>
                r.waiting?.postMessage("update"),
              );
              navigator.serviceWorker.addEventListener(
                "controllerchange",
                () => location.reload(),
                { once: true },
              );
            }
          : undefined
      }
    />
  );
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
