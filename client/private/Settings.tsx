import { useState } from "react";
import { Modal, Rating, Cover } from "../shared/ui";
import { api, type Preview, type Status, message } from "./api";
import { csvMax, minimize } from "./csv";
const names = {
  calibre_web: "Calibre / Calibre-Web",
  audiobookshelf: "Audiobookshelf",
  shelfmark: "Shelfmark",
  kindle_delivery: "Kindle email",
};
function Checks() {
  const [results, set] = useState<Record<string, string>>({});
  const status: Record<string, string> = {
    ok: "Connected",
    pending: "Checking…",
    invalid_credentials: "Check your credentials or token.",
    unreachable: "Check the server address, network and certificate.",
    timeout: "Timed out. Check the network and try again.",
  };
  async function test(k: string) {
    const show = (s: string) => set((old) => ({ ...old, [k]: s }));
    show("pending");
    try {
      const r = await api<{ status: string; reason?: string }>(
        "diagnostics/" + k,
        "POST",
      );
      show(r.reason || r.status);
    } catch {
      show("unreachable");
    }
  }
  return (
    <details className="checks">
      <summary>Test connections</summary>
      {Object.entries(names).map(([k, name]) => {
        const result = results[k];
        return (
          <div key={k}>
            <strong>{name}</strong>
            <button
              className="link"
              aria-label={"Test connection to " + name}
              disabled={result === "pending"}
              onClick={() => test(k)}
            >
              Test connection
            </button>
            {result && (
              <p role="status" data-state={result}>
                {status[result] ||
                  (k === "kindle_delivery"
                    ? "Configure SMTP and a Kindle address on the server."
                    : "Configure this service on the server first.")}
              </p>
            )}
          </div>
        );
      })}
      <p>Checks access only. No book or email is sent.</p>
    </details>
  );
}
export function Settings({
  s,
  update,
  close,
  disconnect,
  integrations,
  actions,
}: {
  s: Status;
  update: (v: Status) => void;
  close: () => void;
  disconnect: () => void;
  integrations?: React.ReactNode;
  actions: React.ReactNode;
}) {
  const [confirm, setConfirm] = useState(""),
    [preview, setPreview] = useState<Preview>(),
    [error, fail] = useState(""),
    [busy, setBusy] = useState(false);
  async function work(fn: () => Promise<void>) {
    fail("");
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      fail(
        e instanceof Error && !(e instanceof TypeError)
          ? e.message
          : message(e),
      );
    } finally {
      setBusy(false);
    }
  }
  function pick(file: File) {
    work(async () => {
      if (file.size > csvMax) throw Error("Choose a CSV under 20 MiB.");
      setPreview(
        await api<Preview>(
          "ratings/preview",
          "POST",
          minimize(await file.text()),
        ),
      );
    });
  }
  const standalone =
    matchMedia("(display-mode: standalone)").matches ||
    ("standalone" in navigator && navigator.standalone === true);
  return (
    <Modal label="Settings" close={close} kind="preferences">
      {confirm ? (
        <>
          <h2>
            {confirm === "disconnect"
              ? "Disconnect Calibre?"
              : confirm === "lookups"
                ? "Clear API.SH ratings?"
                : "Clear imported ratings?"}
          </h2>
          <p>
            {confirm === "disconnect"
              ? "This removes local credentials, the saved library and ratings, and signs out all devices. Calibre stays unchanged."
              : confirm === "lookups"
                ? "Folio will keep your Calibre and CSV ratings. This only clears local copies."
                : "Folio will keep Calibre and saved API.SH ratings."}
          </p>
          <button
            className="primary"
            disabled={busy}
            onClick={() =>
              work(async () => {
                if (confirm === "disconnect") {
                  await api("connection", "DELETE", { confirm: true });
                  try {
                    localStorage.removeItem("folio.library.v2");
                  } catch {}
                  disconnect();
                } else {
                  update(
                    await api(
                      confirm === "lookups"
                        ? "ratings/apish"
                        : "ratings/import",
                      "DELETE",
                    ),
                  );
                  setConfirm("");
                }
              })
            }
          >
            Confirm
          </button>
          <button className="link" onClick={() => setConfirm("")}>
            Cancel
          </button>
        </>
      ) : preview ? (
        <>
          <h2>Import ratings</h2>
          <p>
            Only community averages are imported. This replaces the previous
            CSV.
          </p>
          <h3>{preview.added} new matches</h3>
          <p>
            {preview.rated} of {s.count} books will have ratings.
          </p>
          <p>
            {preview.changed} changed · {preview.unmatched} unmatched or invalid
            · {preview.conflict} conflicts · {preview.removed} removed
          </p>
          {preview.sample.map((b) => (
            <div key={b.id} className="example">
              <Cover book={b} />
              <div>
                <strong>{b.title}</strong>
                <br />
                {b.authors.join(", ")}
              </div>
              <Rating book={b} />
            </div>
          ))}
          {preview.total > 0 && (
            <button
              className="primary"
              disabled={busy}
              onClick={() =>
                work(async () => {
                  update(
                    await api("ratings/import", "PUT", { id: preview.id }),
                  );
                  setPreview(undefined);
                })
              }
            >
              Import {preview.total} ratings
            </button>
          )}
          <button
            className="link"
            onClick={() => {
              fail("");
              setPreview(undefined);
            }}
          >
            Cancel
          </button>
        </>
      ) : (
        <>
          {actions}
          <h3 className="catalog-name">{s.catalogName}</h3>
          <p>
            {s.count} books ·{" "}
            {s.scanning
              ? "Indexing…"
              : s.checked
                ? "Checked " + new Date(s.checked).toLocaleString()
                : "Index pending"}
          </p>
          <p className="catalog-url">{s.opdsUrl}</p>
          {s.error && <p role="alert">{s.error}</p>}
          <Checks />
          {integrations}
          <h3>Goodreads</h3>
          <p>
            Import the average rating from your Goodreads export. Personal
            scores and reviews stay out of Folio.
          </p>
          <label className="upload">
            Import CSV
            <input
              aria-label="Import CSV"
              type="file"
              accept=".csv,text/csv"
              disabled={busy || !s.checked}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) pick(file);
                e.target.value = "";
              }}
            />
          </label>
          {s.importCount > 0 && (
            <button className="link" onClick={() => setConfirm("clear")}>
              Clear {s.importCount} imported ratings
            </button>
          )}
          {s.lookupCount > 0 && (
            <button className="link" onClick={() => setConfirm("lookups")}>
              Clear API.SH ratings ({s.lookupCount})
            </button>
          )}
          <h3>Kindle</h3>
          {s.mail ? (
            <label className="check">
              <input
                type="checkbox"
                checked={s.preferMail}
                onChange={(e) =>
                  work(async () =>
                    update(
                      await api("settings", "PATCH", {
                        preferMail: e.target.checked,
                      }),
                    ),
                  )
                }
              />
              Prefer email to {s.mail}
            </label>
          ) : (
            <p>
              Choose Kindle when sharing a file. To enable email, configure your
              server’s SMTP settings.
            </p>
          )}
          {!standalone && (
            <>
              <h3>Install on iPhone</h3>
              <p>
                In Safari, tap Share → Add to Home Screen. Turn on Open as Web
                App if offered, then tap Add. Unlock from the new icon.
              </p>
            </>
          )}
          <button
            className="link danger"
            onClick={() => setConfirm("disconnect")}
          >
            Disconnect Calibre
          </button>
        </>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </Modal>
  );
}
