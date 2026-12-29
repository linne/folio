import { DatabaseSync } from "node:sqlite";
import {
  type Book,
  type DeliveryIssue,
  fold,
  type Sort,
} from "../client/shared/model.ts";
import {
  type Config,
  base,
  errorText,
  Fault,
  hash,
  seal,
  token,
  unseal,
} from "./security.ts";
import {
  type Connection,
  discover,
  scan,
  verifyLogin,
  type Entry,
} from "./catalog.ts";
import {
  type Import,
  type Layer,
  type Enriched,
  type Snapshots,
  enrich,
  metadata,
  validateRows,
} from "./ratings.ts";
import type { Audio } from "./audio.ts";
import { lookup } from "./apish.ts";
import { cover } from "./files.ts";
import type { Credentials } from "./upstream.ts";

const orders = {
  newest: "pos",
  title: "title,id",
  author: "author,title,id",
  rating: "rating desc,title,id",
};
export class LibraryIndex {
  c: Config;
  db: DatabaseSync;
  controller = new AbortController();
  job?: Promise<void>;
  connecting = false;
  lookingUp = false;
  audio?: Audio;
  partial: Entry[] = [];
  preview?: { id: string; session: string; revision: string; imported: Import };
  covers = new Map<string, { data: Buffer; type: string }>();
  slots = 0;
  queue: Array<() => void> = [];
  retryAt = 0;
  failures = 0;
  constructor(c: Config) {
    this.c = c;
    const db = (this.db = new DatabaseSync(c.store));
    db.exec(`PRAGMA journal_mode=WAL; PRAGMA secure_delete=ON; PRAGMA busy_timeout=5000;
  CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY,v TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY, csrf TEXT, expires INTEGER);
  CREATE TABLE IF NOT EXISTS books(id TEXT PRIMARY KEY,pos INTEGER,title TEXT,author TEXT,search TEXT,rating REAL,record TEXT);
  CREATE INDEX IF NOT EXISTS ordered ON books(pos);
  CREATE INDEX IF NOT EXISTS titles ON books(title,id);
  CREATE INDEX IF NOT EXISTS authors ON books(author,title,id);
  CREATE INDEX IF NOT EXISTS scores ON books(rating DESC,title,id);
  CREATE TABLE IF NOT EXISTS operations (id TEXT PRIMARY KEY,active INTEGER,record TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS attempts(intent TEXT PRIMARY KEY,binding TEXT,state TEXT,created INTEGER);
  UPDATE attempts SET state='unknown' WHERE state='submitting';`);
    if (this.value("scanning", false)) {
      this.set("scanning", false);
      this.set("error", "Indexing was interrupted. Try again.");
    }
    if (this.value("pin", "") && this.value<string>("pin", "") !== hash(c.pin))
      throw Error("Disconnect the old Calibre source before changing it.");
  }
  value<T>(key: string, fallback: T): T {
    const row = this.db.prepare("SELECT v FROM kv WHERE k=?").get(key);
    return row ? JSON.parse(String(row.v)) : fallback;
  }
  set(k: string, v: unknown) {
    this.db
      .prepare("INSERT OR REPLACE INTO kv VALUES(?,?)")
      .run(k, JSON.stringify(v));
  }
  transaction(fn: () => void) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      fn();
      this.db.exec("COMMIT");
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
  get connection(): Connection {
    const encrypted = this.value("connection", "");
    if (!encrypted) throw new Fault("Connect Calibre first.", 409);
    const saved: Connection = unseal(this.c.key, encrypted);
    if (this.c.calibre) {
      if (saved.cred.user !== this.c.calibre.user)
        throw Error(
          "Disconnect the previous catalog account before changing CALIBRE_USERNAME.",
        );
      saved.cred.pass = this.c.calibre.pass;
    }
    return saved;
  }
  get count() {
    return Number(this.db.prepare("SELECT count(*) n FROM books").get()?.n);
  }
  get checked() {
    return this.value("checked", 0);
  }
  get revision() {
    return (
      this.value("revision", "none") + (this.partial.length ? "-preview" : "")
    );
  }
  get imported(): Import {
    return this.value("import", { date: 0, rows: [] });
  }
  get snapshots(): Snapshots {
    return this.value("apish", {});
  }
  get opdsUrl() {
    return (this.c.opdsAlias || this.c.pin) + "/opds";
  }
  status() {
    const connected = !!this.value("connection", "");
    const cfg = this.c;
    return {
      connected,
      managed: !!cfg.calibre,
      deliveryIssues: this.value<DeliveryIssue[]>("deliveryIssues", []),
      integrations: !!cfg.relay,
      pin: cfg.pin,
      opdsUrl: this.opdsUrl,
      catalogName: this.value("catalogName", "Calibre"),
      revision: this.revision,
      newest: connected && this.connection.newest,
      checked: this.checked,
      scanning: !!this.job,
      error: this.value("error", ""),
      warning: this.value("warning", ""),
      count: this.count,
      ...(this.audio && this.value("integrations", { audio: true }).audio
        ? {
            audioCount: this.audio.count,
            audioRevision: this.audio.revision,
            audioError: this.value("audioError", false),
            audioScanning: !!this.audio.pending,
          }
        : {}),
      importCount: this.imported.rows.length,
      lookupCount: Object.keys(this.snapshots).length,
      mail: cfg.mail
        ? cfg.mail.to.slice(0, 1) + "•••@" + cfg.mail.to.split("@")[1]
        : undefined,
      preferMail: this.value("preferMail", false),
      storefront: cfg.storefront,
    };
  }
  async connect(
    payload: {
      url: string;
      name?: string;
      username?: string;
      password?: string;
      choices?: string[];
    },
    login = false,
  ) {
    if (this.connecting)
      throw new Fault("Already connected or connecting.", 409);
    try {
      if (typeof payload.url !== "string") throw Error();
      const supplied = base(payload.url);
      if (supplied !== this.c.pin && supplied !== this.c.opdsAlias)
        throw Error();
    } catch {
      throw new Fault("Use the server configured for this installation.");
    }
    const name =
      payload.name === undefined
        ? "Calibre"
        : typeof payload.name === "string"
          ? payload.name.trim()
          : "";
    if (!name || name.length > 80 || /[\x00-\x1f]/.test(name))
      throw new Fault("Enter a catalog name of up to 80 characters.");
    if (
      payload.choices !== undefined &&
      (!Array.isArray(payload.choices) ||
        payload.choices.length > 6 ||
        payload.choices.some((id) => typeof id !== "string"))
    )
      throw new Fault("Choose a library from the list.");
    const cred: Credentials = {
      user:
        typeof payload.username === "string"
          ? payload.username.trim()
          : (payload.username ?? ""),
      pass: payload.password ?? "",
    };
    if (
      typeof cred.user !== "string" ||
      typeof cred.pass !== "string" ||
      cred.user.length > 256 ||
      cred.pass.length > 1024 ||
      (!cred.user && cred.pass)
    )
      throw new Fault("Check your Calibre sign-in.");
    if (this.c.calibre && !login) Object.assign(cred, this.c.calibre);
    if (this.c.apiKey && this.c.apiKey === cred.pass)
      throw new Fault("Set a separate Folio API key.", 403);
    const previous = this.value("connection", "") ? this.connection : undefined;
    if (!login && (this.job || previous))
      throw new Fault("Already connected or connecting.", 409);
    if (
      login &&
      (!this.c.loginUser ||
        cred.user !== this.c.loginUser ||
        !cred.pass ||
        (previous && previous.cred.user !== cred.user))
    )
      throw new Fault("Check your Calibre username and password.", 403);
    this.connecting = true;
    const signal = this.controller.signal;
    try {
      if (previous) {
        // Validate against Calibre on every new session. Never use an old
        // password as an offline login, or replace an existing library.
        await verifyLogin(this.c, cred, signal);
        signal.throwIfAborted();
        if (
          previous.cred.pass !== cred.pass ||
          previous.cred.mode !== cred.mode
        ) {
          if (this.job)
            throw new Fault(
              "A refresh is running. Sign in again in a moment.",
              409,
            );
          this.set("connection", seal(this.c.key, { ...previous, cred }));
          this.db.exec("DELETE FROM sessions");
          this.start();
        }
        return this.status();
      }
      const result = await discover(
        this.c,
        cred,
        payload.choices || [],
        signal,
        login,
      );
      signal.throwIfAborted();
      if (result.choices) return result;
      this.transaction(() => {
        this.set(
          "connection",
          seal(this.c.key, {
            cred,
            source: token(),
            branch: result.branch,
            newest: result.newest,
          }),
        );
        this.set("pin", hash(this.c.pin));
        this.set("catalogName", name);
      });
      this.start();
      return this.status();
    } finally {
      this.connecting = false;
    }
  }
  disconnect() {
    this.controller.abort();
    this.controller = new AbortController();
    this.job = undefined;
    this.partial = [];
    this.preview = undefined;
    this.covers.clear();
    this.retryAt = this.failures = 0;
    this.transaction(() =>
      this.db.exec(
        "DELETE FROM books;DELETE FROM kv;DELETE FROM attempts;DELETE FROM operations;DELETE FROM sessions",
      ),
    );
    this.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  }
  start(auto = false) {
    if (auto && this.lookingUp) return;
    if (this.job) return this.job;
    if (
      auto &&
      (Date.now() - this.checked < 300000 || Date.now() < this.retryAt)
    )
      return;
    const signal = this.controller.signal,
      conn = this.connection,
      previous = this.count;
    this.set("scanning", true);
    this.set("error", "");
    const run = async () => {
      try {
        const entries = await scan(
          this.c,
          conn,
          signal,
          (books) => {
            if (!signal.aborted && !this.checked) this.partial = books;
          },
          previous,
        );
        signal.throwIfAborted();
        let layer: Layer = {},
          warning = "";
        if (this.c.metadata)
          try {
            layer = metadata(this.c.metadata);
          } catch {
            layer = this.value("layer", {});
            warning =
              "Couldn’t read the metadata export. Kept the previous ratings.";
          }
        const date = Date.now(),
          imported = this.imported;
        this.transaction(() => {
          this.set("layer", layer);
          this.set("warning", warning);
          this.set("checked", date);
          this.set("connection", seal(this.c.key, conn));
          this.replace(entries, layer, imported, date, conn.source);
        });
        this.failures = this.retryAt = 0;
        this.covers.clear();
      } catch (e) {
        if (!signal.aborted) {
          this.set("error", errorText(e));
          this.retryAt =
            Date.now() +
            Math.min(1800000, 15000 * 2 ** Math.min(7, this.failures++));
        }
      } finally {
        if (!signal.aborted) {
          this.job = undefined;
          this.set("scanning", false);
          this.partial = [];
        }
      }
    };
    this.job = run();
    return this.job;
  }
  replace(
    entries: Entry[],
    layer: Layer,
    imported: Import,
    date: number,
    source: string,
  ) {
    const { books } = enrich(entries, layer, imported, date, this.snapshots);
    this.db.exec("DELETE FROM books");
    const ins = this.db.prepare("INSERT INTO books VALUES(?,?,?,?,?,?,?)");
    books.forEach((b, i) =>
      ins.run(
        hash(source + b.id).slice(0, 32),
        i,
        fold(b.title),
        fold(b.authors.join(" ")),
        fold([b.title, ...b.authors].join(" ")),
        b.rating,
        JSON.stringify(b),
      ),
    );
    this.audio?.reindexRatings(layer);
    this.set("revision", token());
  }
  public(b: Enriched, id: string, detail = false): Book {
    const {
      title,
      authors,
      summary,
      rating,
      ratingCount,
      observed,
      source,
      goodreads,
      isbn,
    } = b;
    const prefix = "/api/books/" + id;
    return {
      id,
      title,
      authors,
      rating,
      series: b.series,
      seriesIndex: b.seriesIndex,
      availableFormats: b.formats.map((f) => f.format),
      cover: b.cover ? prefix + "/cover?v=" + this.revision : undefined,
      formats: detail
        ? b.formats.map((f) => ({
            format: f.format,
            size: f.size,
            file: prefix + "/files/" + hash(id + f.format).slice(0, 20),
          }))
        : [],
      ...(detail
        ? {
            summary,
            ratingCount,
            observed,
            source,
            goodreads,
            isbn,
            lookupEligible: !!b.lookupKey && !rating,
            lookupRevision:
              this.c.apiShKey && b.lookupKey && !rating
                ? this.revision
                : undefined,
          }
        : {}),
    };
  }
  page(q: string = "", sort: Sort = "newest", after?: string) {
    if (typeof q !== "string" || q.length > 160 || !Object.hasOwn(orders, sort))
      throw new Fault("Invalid search.");
    const term = fold(q),
      binding = hash(JSON.stringify([this.revision, term, sort])).slice(0, 24);
    const offset = after ? Number(after.split(".")[1]) : 0;
    if (
      after &&
      (after !== binding + "." + offset ||
        !Number.isSafeInteger(offset) ||
        offset < 0)
    )
      throw new Fault("Library changed. Reload the results.", 409);
    if (this.partial.length) {
      const source = this.connection.source;
      const books = this.partial
        .filter((b) => fold([b.title, ...b.authors].join(" ")).includes(term))
        .slice(0, 48)
        .map((b) =>
          this.public({ ...b, rating: null }, hash(source + b.id).slice(0, 32)),
        );
      return { books, total: books.length, revision: this.revision };
    }
    const where = " WHERE instr(search,?)>0 ";
    const totals =
      sort === "rating"
        ? "SELECT count(*) n, count(rating) rated FROM books"
        : "SELECT count(*) n FROM books";
    const counts = this.db.prepare(totals + where).get(term)!;
    const total = Number(counts.n);
    const rows = this.db
      .prepare(
        "SELECT id,record FROM books" +
          where +
          "ORDER BY " +
          orders[sort] +
          " LIMIT 48 OFFSET ?",
      )
      .all(term, offset);
    return {
      books: rows.map((r) =>
        this.public(JSON.parse(String(r.record)), String(r.id)),
      ),
      total,
      rated: counts.rated == null ? undefined : Number(counts.rated),
      next: total > offset + 48 ? binding + "." + (offset + 48) : undefined,
      revision: this.revision,
    };
  }
  book(id: string): Enriched {
    const row = this.db.prepare("SELECT record FROM books WHERE id=?").get(id);
    if (row) return JSON.parse(String(row.record));
    if (this.partial.length) {
      const source = this.connection.source,
        b = this.partial.find((b) => hash(source + b.id).slice(0, 32) === id);
      if (b) return { ...b, rating: null };
    }
    throw new Fault("This book is no longer in your library.", 404);
  }
  async fetchRating(
    id: string,
    input: { revision?: string; link?: unknown } | undefined,
    session: string,
    signal: AbortSignal,
    audio?: Audio,
  ) {
    if (!this.c.apiShKey) throw new Fault("Rating lookup is disabled.", 404);
    const recordings = id.startsWith("a-") ? audio : undefined;
    const b = recordings ? recordings.entry(id) : this.book(id);
    const revision = () =>
      recordings ? this.revision + "-" + recordings.revision : this.revision;
    const rev = revision();
    if (
      !b.lookupKey ||
      b.rating ||
      rev !== input?.revision ||
      this.lookingUp ||
      this.job
    )
      throw new Fault(
        "Library changed or busy. Reopen this book and try again.",
        409,
      );
    this.lookingUp = true;
    try {
      const snapshot = await lookup(this.c.apiShKey, b, input.link, signal);
      signal.throwIfAborted();
      if (
        !this.db
          .prepare("SELECT 1 FROM sessions WHERE id=? AND expires>?")
          .get(session, Date.now())
      )
        throw new Fault("Unlock Folio to continue.", 401);
      if (
        revision() !== rev ||
        (recordings && !this.value("integrations", { audio: true }).audio)
      )
        throw new Fault("Library changed. Reopen this book.", 409);
      const updated = { ...b, ...snapshot, source: "API.SH" };
      const snapshots = { ...this.snapshots, [b.lookupKey]: snapshot };
      this.transaction(() => {
        this.set("apish", snapshots);
        if (recordings) recordings.saveRating(id, snapshot);
        else
          this.db
            .prepare("UPDATE books SET rating=?, record=? WHERE id=?")
            .run(snapshot.rating, JSON.stringify(updated), id);
        this.set("revision", token());
      });
      return {
        book: recordings
          ? recordings.public(id, recordings.read(id, true), true)
          : this.public(updated, id, true),
        status: this.status(),
      };
    } finally {
      this.lookingUp = false;
    }
  }
  clearLookups() {
    const source = this.connection.source;
    this.transaction(() => {
      this.set("apish", {});
      this.replace(
        this.entries(),
        this.value("layer", {}),
        this.imported,
        this.checked,
        source,
      );
    });
    return this.status();
  }
  format(id: string, formatId: string) {
    const b = this.book(id),
      f = b.formats.find((f) => hash(id + f.format).slice(0, 20) === formatId);
    if (!f) throw new Fault("No file available. Refresh your library.", 404);
    return { b, f };
  }
  async image(id: string, request: AbortSignal) {
    const cached = this.covers.get(id);
    if (cached) return cached;
    const signal = AbortSignal.any([request, this.controller.signal]),
      rev = this.revision;
    if (this.slots >= 5)
      await new Promise<void>((resolve) => this.queue.push(resolve));
    this.slots++;
    try {
      signal.throwIfAborted();
      const url = this.book(id).cover;
      if (!url) throw new Fault("No artwork.", 404);
      const result = await cover(this.c, this.connection.cred, url, signal);
      if (
        !signal.aborted &&
        rev === this.revision &&
        result.data.length < 400000
      ) {
        if (this.covers.size >= 96)
          this.covers.delete(this.covers.keys().next().value!);
        this.covers.set(id, result);
      }
      return result;
    } finally {
      this.slots--;
      this.queue.shift()?.();
    }
  }
  entries(): Entry[] {
    return this.db
      .prepare("SELECT record FROM books ORDER BY pos")
      .all()
      .map((r) => {
        const { id, title, authors, summary, cover, keys, formats, added } =
          JSON.parse(String(r.record));
        return { id, title, authors, summary, cover, keys, formats, added };
      });
  }
  previewRows(rows: unknown, session: string) {
    this.preview = undefined;
    const entries = this.entries(),
      date = Date.now();
    const { books, matched, conflict, unmatched } = enrich(
      entries,
      this.value("layer", {}),
      { rows: validateRows(rows), date },
      this.checked,
      this.snapshots,
    );
    const old = this.db
      .prepare("SELECT id,record FROM books ORDER BY pos")
      .all();
    let added = 0,
      removed = 0,
      changed = 0;
    const sample: Book[] = [];
    for (const [i, b] of books.entries()) {
      const prior: Enriched = JSON.parse(String(old[i].record));
      if (b.source === "Goodreads CSV") {
        if (!prior.rating) added++;
        else if (b.rating !== prior.rating) changed++;
        if (sample.length < 6) sample.push(this.public(b, String(old[i].id)));
      } else if (prior.source === "Goodreads CSV") removed++;
    }
    const id = token();
    if (matched.length)
      this.preview = {
        id,
        session,
        revision: this.revision,
        imported: { rows: matched, date },
      };
    return {
      id,
      added,
      removed,
      changed,
      conflict,
      unmatched,
      sample,
      total: matched.length,
      rated: books.filter((b) => b.rating).length,
    };
  }
  commit(session: string, id?: string, clear = false) {
    const p = this.preview;
    if (
      !clear &&
      (!p ||
        !id ||
        p.id !== id ||
        p.session !== session ||
        p.revision !== this.revision ||
        Date.now() - p.imported.date > 300000)
    )
      throw new Fault("Preview expired. Choose your CSV again.", 409);
    const imported: Import = clear ? { rows: [], date: 0 } : p!.imported;
    this.preview = undefined;
    if (JSON.stringify(imported.rows) !== JSON.stringify(this.imported.rows)) {
      this.transaction(() => {
        this.replace(
          this.entries(),
          this.value("layer", {}),
          imported,
          this.checked,
          this.connection.source,
        );
        this.set("import", imported);
      });
    }
    return this.status();
  }
}
