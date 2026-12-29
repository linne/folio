import { useCallback, useEffect, useRef, useState } from "react";
import { api, message, RequestError } from "./api";
import type { Preferences, Integrations } from "./types";
const language = (v: string) =>
  v === "en" ? "English" : v === "de" ? "German" : v.toUpperCase();
export function useIntegrations(enabled: boolean) {
  const [state, set] = useState<Integrations>(),
    [fail, error] = useState("");
  const version = useRef(0);
  const update = useCallback((data: Integrations) => {
    version.current++;
    set((old) => (JSON.stringify(old) === JSON.stringify(data) ? old : data));
    error("");
  }, []);
  const load = useCallback(async () => {
    if (!enabled || document.hidden) return;
    const ticket = ++version.current;
    try {
      const data = await api<Integrations>("integrations");
      if (ticket === version.current) update(data);
    } catch (e) {
      if (ticket === version.current) error(message(e));
    }
  }, [enabled, update]);
  useEffect(() => {
    if (!enabled) return;
    load();
    const poll = setInterval(load, 6000);
    document.addEventListener("visibilitychange", load);
    return () => {
      clearInterval(poll);
      document.removeEventListener("visibilitychange", load);
      version.current++;
    };
  }, [enabled, load]);
  return { state, update, load, fail };
}
export function IntegrationSettings({
  data,
  update,
}: {
  data: Integrations;
  update: (d: Integrations) => void;
}) {
  const [busy, set] = useState(false),
    [error, fail] = useState("");
  const p = data.prefs;
  async function save(action: () => Promise<Integrations>) {
    set(true);
    fail("");
    try {
      update(await action());
    } catch (e) {
      fail(
        e instanceof RequestError
          ? message(e)
          : "Couldn’t save this choice. Check the connection and notification permission.",
      );
    } finally {
      set(false);
    }
  }
  const change = (patch: Partial<Preferences>) =>
    save(() => api("integrations", "PATCH", { ...p, ...patch }));
  const supported =
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window;
  async function alerts() {
    if (data.subscribed) {
      const state = await api<Integrations>("notifications", "DELETE");
      if (supported)
        try {
          await (
            await (
              await navigator.serviceWorker.ready
            ).pushManager.getSubscription()
          )?.unsubscribe();
        } catch {}
      return state;
    }
    if ((await Notification.requestPermission()) !== "granted") throw Error();
    const key = Uint8Array.from(
      atob(data.key.replace(/-/g, "+").replace(/_/g, "/")),
      (c) => c.charCodeAt(0),
    );
    const registration = await navigator.serviceWorker.ready;
    const sub = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: key,
    });
    return api<Integrations>("notifications", "POST", sub.toJSON());
  }
  return (
    <div className="integrationPrefs">
      <h3>Library & downloads</h3>
      {data.available?.audio !== false && (
        <label className="check">
          <input
            type="checkbox"
            disabled={busy}
            checked={p.audio}
            onChange={() => change({ audio: !p.audio })}
          />
          Audiobookshelf
        </label>
      )}
      {p.audio && (
        <p>
          {data.audioError
            ? "Couldn’t refresh audio."
            : data.syncing
              ? "Refreshing…"
              : data.count + " recordings · Read only"}
        </p>
      )}
      {data.available?.find !== false && (
        <label className="check">
          <input
            type="checkbox"
            disabled={busy}
            checked={p.find}
            onChange={() => change({ find: !p.find })}
          />
          Find more with Shelfmark
        </label>
      )}
      {p.find && (
        <>
          <p>
            {data.shelfError
              ? "Shelfmark unavailable"
              : "Search checks your library first, then sends the query to Shelfmark after a short pause. Track downloads in Activity."}
          </p>
          {(["language", "ebook", "audiobook"] as const).map((k) =>
            k === "audiobook" && !p.audio ? null : (
              <label className="prefRow" key={k}>
                {
                  {
                    language: "Preferred language",
                    ebook: "Ebook format",
                    audiobook: "Audio format",
                  }[k]
                }
                <select
                  disabled={busy}
                  value={p[k]}
                  onChange={(e) => change({ [k]: e.target.value })}
                >
                  {(k === "language"
                    ? ["en", "de", "any"]
                    : k === "ebook"
                      ? ["epub", "pdf"]
                      : ["m4b", "mp3"]
                  ).map((x) => (
                    <option value={x} key={x}>
                      {x === "any" ? "Any" : language(x)}
                    </option>
                  ))}
                </select>
              </label>
            ),
          )}
          <h3>Download alerts</h3>
          <p>
            Get a private alert when your request arrives or needs attention.
            Titles stay in Folio.
          </p>
          {supported || data.subscribed ? (
            <button
              className="link"
              disabled={busy}
              onClick={() => save(alerts)}
            >
              {data.subscribed
                ? "Turn off alerts"
                : "Enable alerts on this device"}
            </button>
          ) : (
            <p>On iPhone, open Folio from your Home Screen to enable alerts.</p>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </div>
  );
}
