import { test } from "node:test";
import assert from "node:assert/strict";
import { integrated } from "./mock-relay.ts";
import { LibraryIndex } from "../server/index.ts";
import { Audio } from "../server/audio.ts";
import { writeFileSync } from "node:fs";

test("Private combined pages use global rank, count filtered scores, and preserve an audio snapshot through refresh and re-open", async (t) => {
  const { f, lib, manager, sim, app, close } = await integrated();
  t.after(close);
  const a = manager.audio;
  const sample = sim.items[0];
  const uuid = "ae2db50b-e267-461d-b53e-22f557ff171f";
  sample.key = uuid;
  for (let i = 0; i < 65; i++)
    sim.items.push({ ...sample, key: "extra-" + i, title: "Shelf entry " + i });
  const meta = f.dir + "/rating-map.json";
  writeFileSync(
    meta,
    JSON.stringify([{ uuid, identifiers: { isbn: "9780000000026" } }]),
  );
  f.config.metadata = meta;
  await a.sync(true);
  await lib.start();
  const current = a.page("Drift Atlas", "rating", undefined, "audiobook")
    .books[0];
  assert(current);
  assert.equal(
    a.public(current.id, a.read(current.id, true), true).lookupEligible,
    true,
  );
  assert.equal(
    a.public(current.id, a.read(current.id, true), true).lookupRevision,
    undefined,
  );
  f.config.apiShKey = "isolated-fixture";
  let n = 0;
  t.mock.method(globalThis, "fetch", async (url: URL) => {
    assert.equal(url.origin, "https://api.api.sh");
    n++;
    return Response.json(
      n === 1
        ? { books: [{ legacy_id: "991" }] }
        : {
            legacy_id: "991",
            isbn: "9780000000026",
            rating: 4.92,
            rating_count: 341,
          },
    );
  });
  const login = await app.inject({
    method: "POST",
    url: "/api/session",
    payload: { key: f.config.owner },
    headers: { origin: f.config.origin },
  });
  const headers = {
    origin: f.config.origin,
    cookie: login.headers["set-cookie"]!.toString().split(";")[0],
    "x-folio-token": login.json().csrf,
  };
  const url = "/api/books/" + current.id;
  const detail = (await app.inject({ url, headers })).json();
  assert(detail.lookupRevision);
  assert.equal(detail.rating, null);
  const save = () =>
    app.inject({
      method: "POST",
      url: url + "/rating",
      headers,
      payload: { revision: detail.lookupRevision },
    });
  const response = await save();
  assert.equal(response.statusCode, 200, response.body);
  assert.equal(response.json().book.media, "audiobook");
  assert.equal(response.json().book.rating, 4.92);
  assert.equal((await save()).statusCode, 409);
  assert.equal(n, 2);
  const check = () => {
    const first = a.page("", "rating");
    assert.equal(first.total, 79);
    assert.equal(first.books[0].id, current.id);
    assert(first.next);
    assert(
      a.page("", "rating", first.next).books.every((b) => b.rating === null),
    );
    const filtered = a.page("drift", "rating");
    assert.equal(filtered.rated, 1);
    assert.equal(filtered.books[0].id, current.id);
    assert.equal(a.page("", "rating", undefined, "ebook").total, 12);
    assert.equal(a.page("", "rating", undefined, "audiobook").rated, 1);
  };
  check();
  sim.items[0].duration++;
  await a.sync(true);
  await lib.start();
  check();
  const second = new LibraryIndex(f.config);
  try {
    const copy = new Audio(second);
    assert.equal(copy.page("", "rating").books[0].rating, 4.92);
  } finally {
    second.db.close();
  }
  lib.clearLookups();
  assert.equal(a.page("", "rating", undefined, "audiobook").rated, 0);
  assert.equal(n, 2);
});
