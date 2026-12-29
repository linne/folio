import type { LibraryIndex } from "./index.ts";
import type { Filter } from "../client/private/types.ts";
import { type Book, type Sort, fold } from "../client/shared/model.ts";
import { enrich, type Layer, type Enriched, type Snapshot } from "./ratings.ts";
import { call } from "./bridge.ts";
import { Fault, hash } from "./security.ts";
type Recording = {
  key: string;
  added: number;
  album: string;
  title: string;
  author: string;
  summary: string;
  narrator: string;
  format?: string;
  series?: string;
  seriesIndex?: number;
  duration: number;
  cover: boolean;
  score?: Partial<Snapshot> & {
    isbn?: string;
    source?: string;
    lookupKey?: string;
  };
};
const order = {
  newest: "added DESC, pos, id",
  title: "title,id",
  author: "author,title,id",
  rating: "rating desc,title,id",
};

export class Audio {
  lib: LibraryIndex;
  pending?: Promise<void>;
  attempted = 0;
  constructor(lib: LibraryIndex) {
    this.lib = lib;
    lib.audio = this;
    lib.db.exec(
      "CREATE TABLE IF NOT EXISTS audio(id TEXT PRIMARY KEY,pos INTEGER,title TEXT,author TEXT,search TEXT,rating REAL,record TEXT,added INTEGER,album TEXT)",
    );
  }
  get count() {
    return Number(this.lib.db.prepare("SELECT count(*) n FROM audio").get()?.n);
  }
  get revision() {
    return this.lib.value("audioRevision", "empty");
  }
  sync(force = false) {
    const lib = this.lib,
      signal = lib.controller.signal;
    if (this.pending || (!force && Date.now() - this.attempted < 300000))
      return this.pending;
    this.attempted = Date.now();
    this.pending = call<Recording[]>(lib.c.relay!, "audio", {}, signal)
      .then((list) => {
        signal.throwIfAborted();
        if (!Array.isArray(list) || (!list.length && this.count)) throw Error();
        const revision = hash(JSON.stringify(list)).slice(0, 24);
        lib.transaction(() => {
          if (revision !== this.revision) {
            lib.db.exec("DELETE FROM audio");
            const insert = lib.db.prepare(
              "INSERT INTO audio VALUES(?,?,?,?,?,NULL,?,?,?)",
            );
            const source = lib.connection.source;
            list.forEach((r, i) => {
              if (
                !r.key ||
                !r.title ||
                !r.album ||
                !Number.isFinite(r.added) ||
                !Number.isFinite(r.duration)
              )
                throw Error();
              insert.run(
                "a-" + hash(source + r.key).slice(0, 32),
                i,
                fold(r.title),
                fold(r.author),
                fold(r.title + " " + r.author + " " + (r.narrator || "")),
                JSON.stringify(r),
                r.added,
                r.album,
              );
            });
            this.reindexRatings(lib.value("layer", {}));
            lib.set("audioRevision", revision);
          }
          lib.set("audioChecked", Date.now());
          lib.set("audioError", false);
        });
      })
      .catch(() => {
        if (!signal.aborted) lib.set("audioError", true);
      })
      .finally(() => (this.pending = undefined));
    return this.pending;
  }
  // Ratings are keyed by the ABS library item UUID and edition identifiers.
  // Keep unmodified recording data separate from the snapshot to avoid
  // accidental cross-edition matches or leaking paths in the API.
  private metadata(r: Recording) {
    return {
      id: r.key,
      title: r.title,
      authors: r.author ? [r.author] : [],
      formats: [],
      summary: r.summary,
      keys: {},
    };
  }
  entry(id: string): Enriched {
    const r = this.read(id, true);
    return { ...this.metadata(r), ...r.score, rating: r.score?.rating ?? null };
  }
  reindexRatings(layer: Layer) {
    const records = this.lib.db
      .prepare("SELECT id,record FROM audio")
      .all()
      .map((row) => ({
        id: String(row.id),
        r: JSON.parse(String(row.record)) as Recording,
      }));
    const { books } = enrich(
      records.map(({ r }) => this.metadata(r)),
      layer,
      this.lib.imported,
      this.lib.checked,
      this.lib.snapshots,
    );
    const write = this.lib.db.prepare(
      "UPDATE audio SET rating=?,record=? WHERE id=?",
    );
    for (const [i, { id, r }] of records.entries()) {
      const {
        lookupKey,
        rating,
        ratingCount,
        source,
        observed,
        goodreads,
        isbn,
      } = books[i];
      const score = {
        lookupKey,
        rating: rating ?? undefined,
        ratingCount,
        source,
        observed,
        goodreads,
        isbn,
      };
      if (JSON.stringify(r.score) !== JSON.stringify(score))
        write.run(rating, JSON.stringify({ ...r, score }), id);
    }
  }
  saveRating(id: string, snapshot: Snapshot) {
    const r = this.read(id, true);
    r.score = { ...r.score, ...snapshot, source: "API.SH" };
    this.lib.db
      .prepare("UPDATE audio SET rating=?,record=? WHERE id=?")
      .run(snapshot.rating, JSON.stringify(r), id);
  }
  public(id: string, r: Recording, detail = false): Book {
    const {
      rating,
      ratingCount,
      source,
      observed,
      goodreads,
      isbn,
      lookupKey,
    } = r.score || {};
    return {
      id,
      title: r.title,
      authors: r.author ? [r.author] : [],
      media: "audiobook",
      series: r.series,
      seriesIndex: r.seriesIndex,
      narrator: r.narrator,
      availableFormats: r.format ? [r.format] : [],
      audiobookUrl:
        this.lib.c.audioPublic && /^[\w-]{1,128}$/.test(r.key)
          ? this.lib.c.audioPublic + "/item/" + r.key
          : undefined,
      rating: rating ?? null,
      formats: [],
      cover: r.cover
        ? "/api/books/" + id + "/cover?v=" + this.revision
        : undefined,
      duration: r.duration,
      ...(detail
        ? {
            summary: r.summary,
            ratingCount,
            source,
            observed,
            goodreads,
            isbn,
            lookupEligible: !!lookupKey && !rating,
            lookupRevision:
              this.lib.c.apiShKey && lookupKey && !rating
                ? this.lib.revision + "-" + this.revision
                : undefined,
          }
        : {}),
    };
  }
  read(id: string, enabled: boolean): Recording {
    const row =
      enabled &&
      this.lib.db.prepare("SELECT record FROM audio WHERE id=?").get(id);
    if (!row) throw new Fault("Recording unavailable.", 404);
    return JSON.parse(String(row.record));
  }
  async cover(id: string, enabled: boolean, signal: AbortSignal) {
    const r = this.read(id, enabled);
    if (!r.cover) throw new Fault("No cover.", 404);
    return call<{ type: string; data: Buffer }>(
      this.lib.c.relay!,
      "cover",
      { id: r.key },
      signal,
    );
  }
  page(q = "", sort: Sort = "newest", after?: string, filter: Filter = "all") {
    if (
      typeof q !== "string" ||
      q.length > 160 ||
      !Object.hasOwn(order, sort) ||
      !["all", "ebook", "audiobook"].includes(filter)
    )
      throw new Fault("Invalid search.");
    if (filter === "ebook") return this.lib.page(q, sort, after);
    const term = fold(q),
      revision = this.lib.revision + "-" + this.revision,
      binding = hash(JSON.stringify([term, sort, filter, revision])).slice(
        0,
        24,
      ),
      offset = after ? Number(after.split(".")[1]) : 0;
    if (
      after &&
      (after !== binding + "." + offset ||
        offset < 0 ||
        !Number.isSafeInteger(offset))
    )
      throw new Fault("Library changed. Reload the results.", 409);
    const cols = "id,pos,title,author,rating,record,";
    const query =
      "SELECT " +
      cols +
      "added FROM audio WHERE instr(search,?)>0" +
      (filter === "all"
        ? " UNION ALL SELECT " +
          cols +
          "COALESCE(json_extract(record,'$.added'),0) AS added FROM books WHERE instr(search,?)>0"
        : "");
    const args = filter === "all" ? [term, term] : [term];
    const counts = this.lib.db
      .prepare("SELECT count(*) n, count(rating) rated FROM (" + query + ")")
      .get(...args)!;
    const total = Number(counts.n);
    const rows = this.lib.db
      .prepare(query + " ORDER BY " + order[sort] + " LIMIT 48 OFFSET ?")
      .all(...args, offset);
    return {
      total,
      rated: sort === "rating" ? Number(counts.rated) : undefined,
      revision,
      next: total > offset + 48 ? binding + "." + (offset + 48) : undefined,
      books: rows.map((row) => {
        const id = String(row.id),
          record = JSON.parse(String(row.record));
        return id.startsWith("a-")
          ? this.public(id, record)
          : this.lib.public(record, id);
      }),
    };
  }
}
