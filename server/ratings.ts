import { readFileSync, statSync } from "node:fs";
import type { Entry, Identifiers } from "./catalog.ts";
import type { Row } from "../client/private/csv.ts";
import { Fault, hash } from "./security.ts";

export function isbn(s?: string) {
  let v = (s || "").toUpperCase().replace(/[\s-]/g, "");
  if (/^\d{9}[0-9X]$/.test(v)) {
    if (
      [...v].reduce(
        (sum, d, i) => sum + (10 - i) * (d === "X" ? 10 : Number(d)),
        0,
      ) % 11
    )
      return;
    v = "978" + v.slice(0, 9);
    return (
      v +
      ((10 -
        ([...v].reduce((sum, d, i) => sum + Number(d) * (i % 2 ? 3 : 1), 0) %
          10)) %
        10)
    );
  }
  if (
    /^97[89]\d{10}$/.test(v) &&
    [...v].reduce((sum, d, i) => sum + Number(d) * (i % 2 ? 3 : 1), 0) % 10 ===
      0
  )
    return v;
}
const validId = (v?: string) =>
  v && /^[1-9]\d{0,28}$/.test(v) ? String(v) : undefined;
const average = (v?: string) =>
  v && /^\d+(\.\d+)?$/.test(v) && Number(v) > 0 && Number(v) <= 5
    ? Number(v)
    : undefined;
export type Layer = Record<string, Identifiers>;
export type Enriched = Entry & {
  lookupKey?: string;
  rating: number | null;
  ratingCount?: number;
  source?: string;
  observed?: number;
  goodreads?: string;
  isbn?: string;
};
export type Snapshot = {
  goodreads: string;
  rating: number;
  ratingCount?: number;
  observed: number;
};
export type Snapshots = Record<string, Snapshot>;
export type Import = { rows: Row[]; date: number };
export function metadata(path: string): Layer {
  if (statSync(path).size > 64 * 1024 * 1024) throw Error();
  const rows = JSON.parse(readFileSync(path, "utf8"));
  if (!Array.isArray(rows)) throw Error();
  const out: Layer = {};
  for (const row of rows) {
    if (
      !/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(row.uuid) ||
      !row.identifiers ||
      typeof row.identifiers !== "object" ||
      Array.isArray(row.identifiers)
    )
      throw Error();
    const uuid = row.uuid.toLowerCase();
    if (out[uuid]) throw Error();
    const keys: Identifiers =
      row.identifiers.conflict === true ? { conflict: true } : {};
    for (const field of ["goodreads", "isbn", "grrating", "grvotes"] as const) {
      const val =
        row.identifiers[field] ?? (field === "isbn" ? row.isbn : undefined);
      if (val != null) {
        if (
          !["number", "string"].includes(typeof val) ||
          String(val).length > 80
        )
          throw Error();
        if (
          typeof val === "number" &&
          field === "goodreads" &&
          !Number.isSafeInteger(val)
        )
          throw Error();
        keys[field] = String(val);
      }
    }
    out[uuid] = keys;
  }
  return out;
}
export function validateRows(data: unknown): Row[] {
  const keys = ["goodreads", "isbn", "isbn13", "average"];
  if (!Array.isArray(data) || !data.length || data.length > 150000)
    throw new Fault("No usable ratings in this file.");
  return data.map((r) => {
    if (
      !r ||
      Object.keys(r).length !== 4 ||
      !keys.every((k) => typeof r[k] === "string" && r[k].length <= 64)
    )
      throw new Fault("Invalid rating row.");
    return {
      goodreads: r.goodreads,
      isbn: r.isbn,
      isbn13: r.isbn13,
      average: r.average,
    };
  });
}
export function enrich(
  entries: Entry[],
  layer: Layer,
  imported: Import,
  checked: number,
  snapshots: Snapshots = {},
) {
  const byGr = new Map<string, Enriched[]>(),
    byIsbn = new Map<string, Enriched[]>();
  function add(
    map: Map<string, Enriched[]>,
    key: string | undefined,
    b: Enriched,
  ) {
    if (key) {
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(b);
    }
  }
  const books: Enriched[] = entries.map((b) => {
    const a = b.keys,
      m = Object.hasOwn(layer, b.id) ? layer[b.id] : {};
    const gr = validId(a.goodreads),
      mid = validId(m.goodreads),
      x = isbn(a.isbn),
      y = isbn(m.isbn);
    const conflict = !!(
      a.conflict ||
      m.conflict ||
      (gr && mid && gr !== mid) ||
      (x && y && x !== y)
    );
    const record = average(a.grrating) ? a : m;
    const score = conflict ? null : (average(record.grrating) ?? null);
    const count =
      record.grvotes && /^\d+$/.test(record.grvotes)
        ? Number(record.grvotes)
        : undefined;
    const book: Enriched = {
      ...b,
      goodreads: gr || (!conflict ? mid : undefined),
      isbn: x || (!conflict ? y : undefined),
      rating: score,
    };
    if (score) {
      book.source = "Calibre";
      book.observed = checked;
      if (Number.isSafeInteger(count)) book.ratingCount = count;
    }
    if (!conflict) {
      add(byGr, book.goodreads, book);
      add(byIsbn, book.isbn, book);
      if (
        !(a.goodreads && !gr) &&
        !(m.goodreads && !mid) &&
        !(a.isbn && !x) &&
        !(m.isbn && !y)
      ) {
        // Bind a manual lookup to this exact catalog entry, including its edition.
        book.lookupKey = hash(
          JSON.stringify([b.id, b.title, b.authors, book.goodreads, book.isbn]),
        );
      }
    }
    return book;
  });
  const indexed = imported.rows.map((r) => ({
    id: validId(r.goodreads),
    key: isbn(r.isbn13 || r.isbn),
    value: average(r.average),
    r,
  }));
  const counts = new Map<string, number>();
  for (const { id, key } of indexed)
    for (const v of [id && "g" + id, key && "i" + key])
      if (v) counts.set(v, (counts.get(v) || 0) + 1);
  let conflict = 0,
    unmatched = 0;
  const matched: Row[] = [];
  for (const { id, key, value, r } of indexed) {
    if (
      !value ||
      (!key && !id) ||
      (r.goodreads && !id) ||
      (r.isbn13 && r.isbn && key !== isbn(r.isbn)) ||
      (!key && (r.isbn || r.isbn13))
    ) {
      unmatched++;
      continue;
    }
    const gs = id ? byGr.get(id) : undefined,
      is = key ? byIsbn.get(key) : undefined;
    const book = gs?.[0] || is?.[0];
    if (!book) {
      unmatched++;
      continue;
    }
    if (
      (id && counts.get("g" + id) !== 1) ||
      (gs
        ? gs.length !== 1
        : !is || is.length !== 1 || counts.get("i" + key) !== 1) ||
      (book.goodreads && id && book.goodreads !== id) ||
      (book.isbn && key && book.isbn !== key) ||
      (is && gs && !is.includes(book))
    ) {
      conflict++;
      continue;
    }
    if (book.rating) {
      unmatched++;
      continue;
    }
    book.rating = value;
    book.source = "Goodreads CSV";
    book.observed = imported.date;
    book.goodreads ??= id;
    matched.push({
      goodreads: id || "",
      isbn: "",
      isbn13: key || "",
      average: String(value),
    });
  }
  for (const book of books) {
    if (book.rating || !book.lookupKey) continue;
    const saved = snapshots[book.lookupKey];
    if (saved) Object.assign(book, saved, { source: "API.SH" });
  }
  return { books, matched, conflict, unmatched };
}
