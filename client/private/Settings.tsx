import { useState } from "react";
import { Modal, Rating, Cover } from "../shared/ui";
import { api, type Preview, type Status, message } from "./api";
import { csvMax, minimize } from "./csv";
export function Settings({
  s,
  update,
  close,
  disconnect,
}: {
  s: Status;
  update: (v: Status) => void;
  close: () => void;
  disconnect: () => void;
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
              : "Clear imported ratings?"}
          </h2>
          <p>
            {confirm === "disconnect"
              ? "This removes local credentials, the saved library and ratings, and signs out all devices. Calibre stays unchanged."
              : "Folio will keep ratings from Calibre."}
          </p>
          <button
            className="primary"
            disabled={busy}
            onClick={() =>
              work(async () => {
                if (confirm === "disconnect") {
                  await api("connection", "DELETE", { confirm: true });
                  disconnect();
                } else {
                  update(await api("ratings/import", "DELETE"));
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
          <h2>Settings</h2>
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
