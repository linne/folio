import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { setup } from "./support.ts";
import { buildApp } from "../server/app.ts";
import { lookup } from "../server/apish.ts";
import { LibraryIndex } from "../server/index.ts";
import { enrich, type Enriched } from "../server/ratings.ts";
import { Fault, config } from "../server/security.ts";
import { minimize } from "../client/private/csv.ts";

const key = "fixture-secret-never-sent";
const book: Enriched = {
  id: "fixture",
  title: "Shape of Quiet",
  authors: ["Milo Arden"],
  summary: "private note",
  formats: [],
  keys: {},
  rating: null,
  goodreads: "9000000000000002",
  isbn: "9780000000026",
};
const row = {
  legacy_id: book.goodreads,
  isbn: book.isbn,
  rating: 4.7,
  rating_count: 167,
  fetched_at: "2026-01-04T12:00:00Z",
};
const check = (b: Enriched, link?: unknown) =>
  lookup(key, b, link, new AbortController().signal);
const bad = (status: number) => (e: unknown) =>
  e instanceof Fault && e.status === status && !e.message.includes(key);

function provider(t: TestContext) {
  const calls: URL[] = [];
  const responses: Response[] = [];
  t.mock.method(globalThis, "fetch", async (url: URL, init: RequestInit) => {
    calls.push(url);
    assert.equal(url.origin, "https://api.api.sh");
    assert.equal(url.searchParams.get("raw"), "0");
    assert.equal(new Headers(init.headers).get("x-api-key"), key);
    assert.equal(init.redirect, "error");
    const next = responses.shift();
    assert(next, "Blocked unplanned request");
    return next;
  });
  return { calls, responses };
}

test("API.SH uses an optional file secret and rejects misconfiguration", async (t) => {
  const f = await setup();
  t.after(f.close);
  const env = {
    FOLIO_ORIGIN: "https://example.test",
    CALIBRE_BASE_URL: f.config.pin,
    CALIBRE_IP: "127.0.0.1",
    FOLIO_OWNER_KEY_FILE: f.dir + "/owner",
    FOLIO_DATA_KEY_FILE: f.dir + "/storage",
  };
  fs.writeFileSync(env.FOLIO_OWNER_KEY_FILE, f.config.owner);
  fs.writeFileSync(env.FOLIO_DATA_KEY_FILE, f.config.key.toString("hex"));
  assert.equal((await config(env)).apiShKey, undefined);
  const env2 = { ...env, FOLIO_APISH_KEY_FILE: f.dir + "/provider" };
  fs.writeFileSync(env2.FOLIO_APISH_KEY_FILE, "\n");
  await assert.rejects(config(env2), /key file/);
  const fake = "ash_live_" + key;
  fs.writeFileSync(env2.FOLIO_APISH_KEY_FILE, fake + "\n");
  assert.equal((await config(env2)).apiShKey, fake);
});

test("API.SH requires a protected, explicit lookup. Offline refresh, sorting, restart, CSV priority and clearing work", async (t) => {
  const f = await setup();
  const { app, lib } = await buildApp(f.config);
  t.after(async () => {
    await app.close();
    f.close();
  });
  const { calls, responses } = provider(t);
  await lib.connect({ url: f.config.pin });
  await lib.job;
  const origin = f.config.origin;
  const login = await app.inject({
    method: "POST",
    url: "/api/session",
    headers: { origin },
    payload: { key: f.config.owner },
  });
  const headers = {
    origin,
    cookie: login.headers["set-cookie"]!.toString().split(";")[0],
    "x-folio-token": login.json().csrf,
  };
  const id = lib.page().books[1].id;
  const detail = () => lib.public(lib.book(id), id, true);
  const req = {
    method: "POST" as const,
    url: "/api/books/" + id + "/rating",
    headers,
    payload: { revision: lib.revision },
  };
  assert.equal(detail().lookupRevision, undefined);
  assert.equal((await app.inject(req)).statusCode, 404);
  f.config.apiShKey = key;
  assert.equal(detail().lookupRevision, lib.revision);
  assert.equal(
    (await app.inject({ ...req, headers: { origin } })).statusCode,
    401,
  );
  assert.equal(
    (
      await app.inject({
        ...req,
        headers: { ...headers, "x-folio-token": "wrong" },
      })
    ).statusCode,
    403,
  );
  assert.equal(
    (await app.inject({ ...req, payload: { revision: "old" } })).statusCode,
    409,
  );
  assert.equal(calls.length, 0);
  responses.push(Response.json({ ...row, raw: "never-store-this" }));
  const result = await app.inject(req);
  assert.equal(result.statusCode, 200, result.body);
  assert.equal(result.json().book.source, "API.SH");
  assert.equal(result.json().book.lookupRevision, undefined);
  assert.equal(result.json().status.lookupCount, 1);
  assert.equal(lib.page("", "rating").books[0].id, id);
  assert.equal(
    (await app.inject({ ...req, payload: { revision: lib.revision } }))
      .statusCode,
    409,
  );
  await lib.start();
  assert.equal(detail().rating, 4.7);
  const restarted = new LibraryIndex(f.config);
  try {
    assert.equal(restarted.book(id).rating, 4.7);
  } finally {
    restarted.db.close();
  }
  const csv = minimize(
    fs.readFileSync("fixtures/ratings/goodreads.csv", "utf8"),
  );
  lib.commit("one", lib.previewRows(csv, "one").id);
  assert.equal(detail().rating, 4.18);
  assert.equal(detail().source, "Goodreads CSV");
  lib.commit("one", undefined, true);
  assert.equal(detail().rating, 4.7);
  assert.equal(calls.length, 1);
  const stored = JSON.stringify([lib.snapshots, lib.book(id), result.json()]);
  for (const secret of [key, "never-store-this"])
    assert(!stored.includes(secret));
  assert(!result.body.includes("lookupKey"));
  const cleared = await app.inject({
    method: "DELETE",
    url: "/api/ratings/apish",
    headers,
  });
  assert.equal(cleared.statusCode, 200, cleared.body);
  assert.equal(detail().rating, null);
  assert.equal(lib.status().lookupCount, 0);
  assert.equal(lib.page().books[0].rating, 4.32);
  assert.equal(calls.length, 1);
});

test("API.SH minimizes identifiers, rejects ambiguity and verifies the returned ISBN", async (t) => {
  const { calls, responses } = provider(t);
  const b = { ...book, goodreads: undefined, isbn: "9780000000088" };
  const result = {
    legacy_id: 8,
    url: "https://www.goodreads.com/book/show/8.Test",
  };
  responses.push(
    Response.json({ books: [result] }),
    Response.json({ ...row, ...result, isbn: "0000000086", cached: true }),
  );
  assert.deepEqual(await check(b), {
    goodreads: "8",
    rating: 4.7,
    ratingCount: 167,
    observed: Date.parse(row.fetched_at),
  });
  assert.deepEqual(
    calls.map((u) => [
      u.pathname,
      u.searchParams.get("q"),
      u.searchParams.get("url"),
    ]),
    [
      ["/goodreads/v1/search", b.isbn, null],
      ["/goodreads/v1/book", null, "8"],
    ],
  );
  for (const u of calls)
    for (const v of [key, b.title, b.authors[0], b.summary])
      assert(!decodeURIComponent(u.href.replaceAll("+", " ")).includes(v));
  for (const data of [
    { books: [] },
    { books: [result, result] },
    { books: [result], next_page: 2 },
    { books: [{ ...result, legacy_id: 7 }] },
  ]) {
    responses.push(Response.json(data));
    await assert.rejects(check(b), bad(422));
  }
  assert.equal(calls.length, 6);
  responses.push(Response.json({ ...row, ...result }));
  await assert.rejects(check(b, "8"), bad(422));
});

test("Pasted URLs stay local. With no identifiers, require matching title and author", async (t) => {
  const { calls, responses } = provider(t);
  const b = { ...book, goodreads: undefined, isbn: undefined };
  for (const input of [
    "http://localhost/",
    "https://goodreads.com.example.org/book/show/1",
    "https://other.test/1",
    "not an id",
    0,
    {},
  ])
    await assert.rejects(check(b, input), bad(400));
  assert.equal(calls.length, 0);
  responses.push(
    Response.json({ ...row, title: b.title, authors: ["Someone Else"] }),
    Response.json({ ...row, title_plain: b.title, authors: b.authors }),
  );
  await assert.rejects(check(b, book.goodreads), bad(422));
  const saved = await check(
    b,
    "https://www.goodreads.com/book/show/" +
      book.goodreads +
      "-shape?private=never",
  );
  assert.equal(saved.goodreads, book.goodreads);
  assert(!String(calls[1]).includes("private"));
  assert.equal(calls[1].searchParams.get("url"), book.goodreads);
});

test("Wrong editions, invalid scores, excessive or malformed responses, and upstream errors fail closed", async (t) => {
  const { responses } = provider(t);
  for (const change of [
    { legacy_id: 42 },
    { url: "https://goodreads.com/book/show/1" },
    { isbn: null },
    { isbn: "9780000000088" },
    { rating: 0 },
    { rating: "4.2" },
    { rating: 5.1 },
    { rating_count: -1 },
    { rating_count: 0 },
    { fetched_at: "garbage" },
    { cached: true, fetched_at: null },
  ]) {
    responses.push(Response.json({ ...row, ...change }));
    await assert.rejects(check(book), bad(422));
  }
  for (const [up, down] of [
    [401, 502],
    [402, 429],
    [403, 502],
    [404, 422],
    [429, 429],
    [500, 502],
  ]) {
    responses.push(new Response(key, { status: up }));
    await assert.rejects(check(book), bad(down));
  }
  for (const data of [
    new Response(key),
    Response.json({ ...row, success: false }),
    Response.json({ ...row, extra: "x".repeat(131072) }),
  ]) {
    responses.push(data);
    await assert.rejects(check(book), bad(502));
  }
});

test("A score is bound to one edition and Calibre remains authoritative", () => {
  const input = {
    ...book,
    keys: { isbn: book.isbn, goodreads: book.goodreads },
  };
  const apply = (b: typeof input, layer = {}, store = {}) =>
    enrich([b], layer, { rows: [], date: 0 }, 1, store).books[0];
  const key = apply(input).lookupKey!;
  const store = {
    [key]: { goodreads: book.goodreads, rating: 4.7, observed: 1 },
  };
  assert.equal(apply(input, {}, store).rating, 4.7);
  assert.equal(
    apply(input, { fixture: { grrating: "4.25" } }, store).rating,
    4.25,
  );
  assert.equal(
    apply({ ...input, title: "New edition" }, {}, store).rating,
    null,
  );
  assert.equal(
    apply(input, { fixture: { goodreads: "12345" } }, store).lookupKey,
    undefined,
  );
  assert.equal(
    apply(input, { fixture: { isbn: "malformed" } }, store).lookupKey,
    undefined,
  );
});

test("A concurrent request, a changed library or an expired session cannot silently save data", async (t) => {
  const f = await setup();
  f.config.apiShKey = key;
  const lib = new LibraryIndex(f.config);
  t.after(() => {
    lib.db.close();
    f.close();
  });
  await lib.connect({ url: f.config.pin });
  await lib.job;
  const id = lib.page().books[1].id;
  lib.db
    .prepare("INSERT INTO sessions VALUES(?,?,?)")
    .run("one", "token", Date.now() + 60000);
  const call = () =>
    lib.fetchRating(
      id,
      { revision: lib.revision },
      "one",
      new AbortController().signal,
    );
  let release: (r: Response) => void;
  let calls = 0;
  t.mock.method(
    globalThis,
    "fetch",
    () =>
      new Promise<Response>((r) => {
        calls++;
        release = r;
      }),
  );
  const pending = call();
  await assert.rejects(call(), bad(409));
  assert.equal(calls, 1);
  lib.clearLookups();
  release!(Response.json(row));
  await assert.rejects(pending, bad(409));
  const expired = call();
  lib.db.exec("DELETE FROM sessions");
  release!(Response.json(row));
  await assert.rejects(expired, bad(401));
  assert.equal(lib.status().lookupCount, 0);
  assert.equal(lib.book(id).rating, null);
  assert(!lib.lookingUp);
});

test("Top rated orders the whole library, breaks ties consistently and counts only matches across pages", async (t) => {
  const f = await setup();
  const lib = new LibraryIndex(f.config);
  t.after(() => {
    lib.db.close();
    f.close();
  });
  await lib.connect({ url: f.config.pin });
  await lib.job;
  const source = lib.connection.source;
  const records = Array.from({ length: 107 }, (_, i) => ({
    id: String(i),
    title:
      i === 104 || i === 105
        ? "Atlas"
        : i === 106
          ? "Zenith"
          : "Book " + String(i).padStart(3, "0"),
    authors: [i % 2 === 0 ? "West" : "North"],
    formats: [],
    summary: "",
    keys:
      i >= 104 ? { grrating: "4.95" } : i % 3 === 0 ? {} : { grrating: "3.85" },
  }));
  lib.transaction(() =>
    lib.replace(records, {}, lib.imported, Date.now(), source),
  );
  assert(!lib.page().books.some((b) => b.title === "Atlas"));
  let result = lib.page("", "rating");
  const all = [...result.books];
  assert.equal(result.books.length, 48);
  assert.equal(result.total, 107);
  assert.equal(result.rated, 72);
  assert.deepEqual(
    all.slice(0, 3).map((b) => b.title),
    ["Atlas", "Atlas", "Zenith"],
  );
  assert(all[0].id < all[1].id);
  while (result.next) {
    result = lib.page("", "rating", result.next);
    assert.equal(result.rated, 72);
    all.push(...result.books);
  }
  assert.equal(new Set(all.map((b) => b.id)).size, 107);
  assert(all.slice(0, 72).every((b) => b.rating));
  assert(all.slice(72).every((b) => b.rating === null));
  const subset = lib.page("north", "rating");
  assert.equal(subset.total, 53);
  assert.equal(subset.rated, 36);
  assert.equal(subset.books[0].title, "Atlas");
});
