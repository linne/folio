import { fold } from "../client/shared/model.ts";
import { isbn, type Enriched, type Snapshot } from "./ratings.ts";
import { Fault } from "./security.ts";

const noMatch = () =>
  new Fault(
    "Couldn’t verify this edition. Check the Goodreads book link or use your CSV.",
    422,
  );

function numeric(value: unknown) {
  if (typeof value === "number" && !Number.isSafeInteger(value)) return;
  if (
    (typeof value === "number" || typeof value === "string") &&
    /^[1-9]\d{0,28}$/.test(String(value))
  )
    return String(value);
}

// Extract an ID locally. Pasted links are never requested or forwarded.
function linkId(link: unknown) {
  if (typeof link !== "string") return;
  return (
    numeric(link.trim()) ??
    /^https:\/\/(?:www\.)?goodreads\.com\/book\/show\/([1-9]\d{0,28})(?=[.\-/?#]|$)/i.exec(
      link.trim(),
    )?.[1]
  );
}

type Row = Record<string, unknown>;
function record(value: unknown): value is Row {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function identity(row: Row) {
  const id = numeric(row.legacy_id);
  const fromUrl = linkId(row.url);
  if (
    (row.legacy_id != null && !id) ||
    (row.url != null && !fromUrl) ||
    (id && fromUrl && id !== fromUrl)
  )
    throw noMatch();
  return id ?? fromUrl;
}

async function read(
  key: string,
  resource: "book" | "search",
  params: Record<string, string>,
  signal: AbortSignal,
) {
  const url = new URL("https://api.api.sh/goodreads/v1/" + resource);
  url.search = new URLSearchParams({ ...params, raw: "0" }).toString();
  const failed = () =>
    new Fault("API.SH is unavailable. Try again later.", 502);
  try {
    const res = await fetch(url, {
      redirect: "error",
      signal,
      cache: "no-store",
      headers: { "x-api-key": key, accept: "application/json" },
    });
    if (!res.ok || !res.body) {
      await res.body?.cancel();
      if ([401, 403].includes(res.status))
        throw new Fault(
          "Check your server’s API.SH key and endpoint permissions.",
          502,
        );
      if ([402, 429].includes(res.status))
        throw new Fault(
          "API.SH usage limit reached. Check your account before retrying.",
          429,
        );
      if (res.status === 404) throw noMatch();
      throw failed();
    }
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of res.body) {
      size += chunk.byteLength;
      if (size > 128 * 1024) throw failed();
      chunks.push(chunk);
    }
    const row: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!record(row) || row.success === false) throw failed();
    return row;
  } catch (e) {
    if (e instanceof Fault) throw e;
    throw failed();
  }
}

function sameText(a: unknown, b: string) {
  return typeof a === "string" && !!b.trim() && fold(a) === fold(b);
}

export async function lookup(
  key: string,
  book: Pick<Enriched, "goodreads" | "isbn" | "title" | "authors">,
  link: unknown,
  request: AbortSignal,
): Promise<Snapshot> {
  request.throwIfAborted();
  const signal = AbortSignal.any([request, AbortSignal.timeout(120_000)]);
  let id = book.goodreads;
  if (link !== undefined) {
    if (id || !(id = linkId(link)))
      throw new Fault("Enter a Goodreads book link or numeric book ID.");
  }
  if (!id) {
    if (!book.isbn) throw noMatch();
    const result = await read(
      key,
      "search",
      {
        q: book.isbn,
        type: "books",
        fields: "books.legacy_id,books.url,next_page",
      },
      signal,
    );
    const rows = result.books;
    if (
      !Array.isArray(rows) ||
      rows.length !== 1 ||
      !record(rows[0]) ||
      result.next_page
    )
      throw noMatch();
    id = identity(rows[0]);
    if (!id) throw noMatch();
  }
  const row = await read(
    key,
    "book",
    {
      url: id,
      fields: [
        "legacy_id,url,rating,rating_count",
        ...(book.isbn
          ? ["isbn,isbn13,isbn10"]
          : book.goodreads
            ? []
            : ["title,title_plain,authors"]),
      ].join(","),
    },
    signal,
  );
  if (identity(row) !== id) throw noMatch();
  if (book.isbn) {
    const codes = [row.isbn, row.isbn13, row.isbn10].filter(
      (v) => v != null && v !== "",
    );
    if (
      !codes.length ||
      !codes.every((v) => typeof v === "string" && isbn(v) === book.isbn)
    )
      throw noMatch();
  } else if (!book.goodreads) {
    // A manually supplied ID alone does not establish the identity of a local book.
    if (
      ![row.title, row.title_plain].some((title) =>
        sameText(title, book.title),
      ) ||
      !Array.isArray(row.authors) ||
      !row.authors.some((name) =>
        book.authors.some((local) => sameText(name, local)),
      )
    )
      throw noMatch();
  }
  const rating = row.rating,
    count = row.rating_count;
  if (
    typeof rating !== "number" ||
    !Number.isFinite(rating) ||
    rating < 1 ||
    rating > 5 ||
    (count != null &&
      (typeof count !== "number" || !Number.isSafeInteger(count) || count < 1))
  )
    throw noMatch();
  const now = Date.now();
  const timestamp = row.fetched_at;
  const observed =
    typeof timestamp === "number"
      ? timestamp < 1e12
        ? timestamp * 1000
        : timestamp
      : typeof timestamp === "string"
        ? Date.parse(timestamp)
        : timestamp == null && row.cached !== true
          ? now
          : NaN;
  if (
    !Number.isFinite(observed) ||
    observed < Date.UTC(2006, 0, 1) ||
    observed > now + 300000
  )
    throw noMatch();
  return {
    goodreads: id,
    rating,
    ...(typeof count === "number" ? { ratingCount: count } : {}),
    observed,
  };
}
