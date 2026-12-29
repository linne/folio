import { useEffect, useRef, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import type { Book } from "../shared/model";
import { Modal, Rating } from "../shared/ui";
import { api, message, type Status } from "./api";

export function BookScore({
  initial,
  update,
}: {
  initial: Book;
  update: (s: Status) => void;
}) {
  const [b, setBook] = useState(initial);
  const [open, setOpen] = useState(false);
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState("");
  const manual = !b.goodreads && !b.isbn;
  const search = !b.goodreads && !!b.isbn && !link.trim();

  const inFlight = useRef<AbortController | null>(null);
  useEffect(() => () => inFlight.current?.abort(), []);
  async function save() {
    if (inFlight.current) return;
    const controller = new AbortController();
    inFlight.current = controller;
    setBusy(true);
    fail("");
    try {
      const result = await api<{ book: Book; status: Status }>(
        "books/" + b.id + "/rating",
        "POST",
        {
          revision: b.lookupRevision,
          link: link.trim() || undefined,
        },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setBook(result.book);
      update(result.status);
      setOpen(false);
    } catch (e) {
      if (!controller.signal.aborted) fail(message(e));
    } finally {
      inFlight.current = null;
      setBusy(false);
    }
  }

  return (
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
              encodeURIComponent(b.isbn || b.title + " " + b.authors.join(" ")))
        }
      >
        <span className="sr">
          <Rating book={b} />
        </span>
        {b.rating ? "View on Goodreads" : "Look up on Goodreads"}
        {b.ratingCount != null && (
          <span>{b.ratingCount.toLocaleString("en-US")} ratings</span>
        )}
        <ArrowUpRight size={16} />
      </a>
      {b.source && b.observed && (
        <p className="source">
          From {b.source === "Calibre" ? "your library" : b.source}　·　Checked{" "}
          {new Date(b.observed).toLocaleDateString("en-US", {
            month: "short",
            day: "numeric",
            year: "numeric",
          })}
        </p>
      )}
      {b.lookupRevision && (
        <button
          className="link"
          onClick={() => {
            fail("");
            setOpen(true);
          }}
        >
          Get rating via API.SH
        </button>
      )}
      {open && (
        <Modal
          label="Get Goodreads rating"
          close={() => {
            inFlight.current?.abort();
            setOpen(false);
          }}
        >
          <p>{b.title}</p>
          {!b.goodreads && (
            <label>
              Goodreads book link or ID{!manual && " (optional)"}
              <input
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                maxLength={1024}
                disabled={busy}
                placeholder="https://www.goodreads.com/book/show/…"
                value={link}
                onChange={(e) => {
                  setLink(e.target.value);
                  fail("");
                }}
              />
            </label>
          )}
          <p>
            {search
              ? "Send this book’s ISBN to API.SH to find and check one edition. This can use up to 2 credits."
              : "Send only the Goodreads book ID to API.SH. This can use 1 credit."}
          </p>
          <p>
            API.SH may retain the request and response. Folio saves verified
            ratings locally. A failed match can still cost credits.
          </p>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <button
            className="primary"
            disabled={busy || (manual && !link.trim())}
            onClick={save}
          >
            {busy ? "Checking edition…" : "Check and save rating"}
          </button>
        </Modal>
      )}
    </>
  );
}
