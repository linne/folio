import { randomUUID } from "node:crypto";
import { Fault, hash } from "./security.ts";
import { send } from "./mail.ts";
import type { LibraryIndex } from "./index.ts";
import type { Integrations } from "./integrations.ts";
import type { JobStatus } from "./contract.ts";
import type { Job } from "../client/shared/types.ts";
import { selectBestEdition } from "../client/shared/v2/ranker.ts";

type Operation = {
  public: JobStatus;
  release?: string;
  exclude: string[];
  binding?: string;
};
const stamp = () => new Date().toISOString();
export function preferences(i: Integrations) {
  const p = i.prefs;
  return {
    preferredLanguage: p.language,
    preferredEbookFormat: p.ebook,
    preferredAudioFormat: p.audiobook,
  };
}
export function fileFor(lib: LibraryIndex, id: string, format?: string) {
  if (id.startsWith("a-"))
    throw new Fault("Kindle delivery is only available for ebooks.", 422);
  const files = lib.public(lib.book(id), id, true).formats;
  const f = format
    ? files.find((f) => f.format === format.toLowerCase())
    : (files.find((f) => f.format === "epub") ??
      files.find((f) => f.format === "pdf"));
  if (!f || !["epub", "pdf"].includes(f.format))
    throw new Fault("Choose an available EPUB or PDF.", 422);
  return f.file.split("/").at(-1)!;
}
export function requireMail(lib: LibraryIndex, device?: string) {
  if (device && device !== "default")
    throw new Fault("Choose the configured default device.", 422);
  if (!lib.c.mail) throw new Fault("Kindle email is not configured.", 422);
}

// Public jobs have separate IDs from provider releases. No handles, recipient
// addresses, credentials or raw network failures are included in job responses.
export class Operations {
  lib: LibraryIndex;
  integrations?: Integrations;
  pending = new Set<Promise<void>>();
  constructor(lib: LibraryIndex, i?: Integrations) {
    this.lib = lib;
    this.integrations = i;
    for (const op of this.active()) {
      if (op.public.status === "delivering") {
        const state = lib.db
          .prepare("SELECT state FROM attempts WHERE intent=?")
          .get(op.public.job_id)?.state;
        if (state === "accepted") this.completed(op, "Email accepted by SMTP");
        else
          this.fail(
            op,
            "delivery_unknown",
            "Submission interrupted. Check Kindle before sending again.",
          );
      }
    }
    if (i) i.changed = () => this.reconcile();
    this.reconcile();
  }
  active(): Operation[] {
    return this.lib.db
      .prepare("SELECT record FROM operations WHERE active=1")
      .all()
      .map((row) => JSON.parse(String(row.record)));
  }
  get(id: string): JobStatus {
    const row = this.lib.db
      .prepare("SELECT record FROM operations WHERE id=?")
      .get(id);
    if (!row) throw new Fault("Job not found.", 404);
    return JSON.parse(String(row.record)).public;
  }
  save(op: Operation) {
    op.public.updated_at = stamp();
    const active = Number(!["completed", "failed"].includes(op.public.status));
    this.lib.db
      .prepare("INSERT OR REPLACE INTO operations VALUES(?,?,?)")
      .run(op.public.job_id, active, JSON.stringify(op));
  }
  create(
    type: JobStatus["type"],
    book_id: string,
    release?: string,
    exclude: string[] = [],
  ) {
    const op: Operation = {
      release,
      exclude,
      public: {
        job_id: randomUUID(),
        type,
        book_id,
        status: "queued",
        progress_percent: 0,
        stage_label: "Queued",
        updated_at: stamp(),
        resulting_library_book_id: null,
        error: null,
      },
    };
    if (type === "acquire_and_send") op.binding = this.destination();
    this.save(op);
    return op;
  }
  destination() {
    const { mail, apiKey } = this.lib.c;
    return mail && apiKey
      ? hash(JSON.stringify([mail.to, mail.from, apiKey]))
      : undefined;
  }
  fail(
    op: Operation,
    code: string,
    message: string,
    failed: string | null = null,
    next: string | null = null,
  ) {
    Object.assign(op.public, {
      status: "failed",
      stage_label: message,
      error: {
        code,
        message,
        failed_edition_id: failed,
        next_recommended_edition_id: next,
      },
    });
    this.save(op);
  }
  completed(op: Operation, label: string) {
    Object.assign(op.public, {
      status: "completed",
      progress_percent: 100,
      stage_label: label,
    });
    this.save(op);
  }
  deliver(op: Operation, id: string, formatId: string) {
    const signal = this.lib.controller.signal;
    Object.assign(op.public, {
      resulting_library_book_id: id,
      status: "delivering",
      progress_percent: null,
      stage_label: "Sending to Kindle…",
    });
    // Persist intent before I/O. Never replay after timeout, disconnect or restart.
    this.save(op);
    const work = send(this.lib, {
      intent: op.public.job_id,
      book: id,
      format: formatId,
      confirm: true,
    })
      .then(({ state }) => {
        if (signal.aborted) return;
        if (state === "accepted") this.completed(op, "Email accepted by SMTP");
        else if (state === "failed")
          this.fail(
            op,
            "delivery_failed",
            "Email submission failed. Check SMTP settings.",
          );
        else
          this.fail(
            op,
            "delivery_unknown",
            "Check Kindle before sending again.",
          );
      })
      .catch((e) => {
        if (!signal.aborted)
          this.fail(
            op,
            e instanceof Fault && e.status === 409
              ? "duplicate_send"
              : "delivery_failed",
            e instanceof Fault
              ? e.message
              : "Email submission could not be verified. Check Kindle.",
          );
      });
    this.pending.add(work);
    void work.finally(() => this.pending.delete(work));
  }
  reconcile() {
    const i = this.integrations;
    if (!i || this.lib.controller.signal.aborted) return;
    const active = this.active();
    if (!active.length) return;
    const all = i.jobs(),
      byId = new Map(all.map((j) => [j.id, j]));
    for (const op of active) {
      if (!op.release || op.public.status === "delivering") continue;
      const j = byId.get(op.release);
      if (!j) {
        this.fail(
          op,
          "receipt_missing",
          "Check Shelfmark before requesting again.",
        );
        continue;
      }
      this.update(op, j, all);
    }
  }
  update(op: Operation, j: Job, all: Job[]) {
    const s = op.public;
    switch (j.phase) {
      case "ready": {
        if (!j.book) return;
        s.resulting_library_book_id = j.book;
        if (s.type === "acquire") this.completed(op, "Added to library");
        else if (!op.binding || op.binding !== this.destination())
          this.fail(
            op,
            "configuration_changed",
            "Delivery settings changed. Confirm a new send.",
          );
        else {
          try {
            this.deliver(
              op,
              j.book,
              fileFor(this.lib, j.book, j.format || undefined),
            );
          } catch {
            this.fail(
              op,
              "format_unavailable",
              "The imported format is unavailable for Kindle.",
            );
          }
        }
        return;
      }
      case "failed": {
        const skip = [
          ...op.exclude,
          ...all.filter((x) => x.phase === "failed").map((x) => x.id),
        ];
        const next = selectBestEdition(
          j.alternatives || [],
          preferences(this.integrations!),
          skip,
        )?.edition.id;
        this.fail(
          op,
          j.code || "download_failed",
          j.reason || "Download failed.",
          j.id,
          next || null,
        );
        return;
      }
      case "unknown":
      case "unverified":
      case "attention":
        this.fail(
          op,
          "unconfirmed",
          "Check Shelfmark and the library before requesting again.",
        );
        return;
    }
    const stage =
      j.phase === "transfer" || j.phase === "importing"
        ? "importing"
        : j.phase === "downloading"
          ? "downloading"
          : "queued";
    const percent =
      stage === "queued"
        ? 0
        : stage === "downloading"
          ? (j.progress ?? null)
          : null;
    if (s.status === stage && s.progress_percent === percent) return;
    s.status = stage;
    s.progress_percent = percent;
    s.stage_label =
      stage === "importing"
        ? "Adding to library…"
        : stage === "queued"
          ? "Queued"
          : "Downloading " + j.format.toUpperCase() + "…";
    this.save(op);
  }
  async close() {
    await Promise.allSettled(this.pending);
  }
}
