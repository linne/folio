import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { setup } from "./support.ts";
import { LibraryIndex } from "../server/index.ts";
import { minimize } from "../client/private/csv.ts";
import { buildApp } from "../server/app.ts";
import { original, filename } from "../server/files.ts";
import { parse } from "../server/catalog.ts";
import { scoped } from "../server/security.ts";
import { isbn } from "../server/ratings.ts";
const csv = (name = "goodreads") =>
  minimize(fs.readFileSync("fixtures/ratings/" + name + ".csv", "utf8"));

test("C1 C2 C3 L1 W3 native Basic, restart, interrupted page two, retained snapshot", async (t) => {
  const f = await setup(true, false);
  t.after(f.close);
  let lib = new LibraryIndex(f.config);
  const credentials = {
    url: f.config.pin + "/opds/",
    username: "reader",
    password: "demo-only",
  };
  await assert.rejects(
    lib.connect({ ...credentials, password: "wrong" }),
    /username/,
  );
  f.scenario("broken");
  await lib.connect(credentials);
  await lib.job;
  assert.equal(lib.count, 0);
  assert(lib.status().error);
  lib.db.close();
  lib = new LibraryIndex(f.config);
  t.after(() => lib.db.close());
  f.scenario("ok");
  const job = lib.start();
  assert.equal(job, lib.start());
  await job;
  assert.equal(lib.status().error, "");
  assert.equal(lib.count, 12);
  const initial = lib.page();
  for (const [q, total] of [
    ["ferries", 1],
    ["tomas", 1],
    ["the", 3],
    ["missing", 0],
  ] as const)
    assert.equal(lib.page(q).total, total);
  assert.equal(initial.books.filter((b) => b.rating).length, 0);
  assert.equal(lib.previewRows(csv(), "one").total, 3);
  assert(!JSON.stringify([lib.status(), initial]).includes("demo-only"));
  assert(!fs.readFileSync(f.config.store).includes("demo-only"));
  for (const error of ["broken", "malformed", "loop", "login"]) {
    f.scenario(error);
    await lib.start();
    assert(lib.status().error, error);
    assert.deepEqual(lib.page(), initial);
  }
  f.scenario("empty");
  await lib.start();
  assert.equal(lib.count, 0);
  f.scenario("ok");
  await lib.start();
  assert.equal(lib.count, 12);
  assert.equal(lib.page().books[0].id, initial.books[0].id);
  const active = lib.start();
  lib.disconnect();
  await active;
  assert.equal(lib.count, 0);
  assert.equal(lib.status().connected, false);
});
test("R1–R4 community averages, conflict rejection, cancel, replacement, sorting, malformed metadata", async (t) => {
  const f = await setup();
  const lib = new LibraryIndex(f.config);
  t.after(() => {
    lib.db.close();
    f.close();
  });
  await lib.connect({ url: f.config.pin });
  await lib.job;
  const rated = () => lib.page().books.filter((b) => b.rating).length;
  assert.equal(rated(), 5);
  assert.equal(lib.book(lib.page().books[0].id).ratingCount, 18406);
  assert(!JSON.stringify(csv()).includes("review"));
  const preview = lib.previewRows(csv(), "one");
  assert.equal(preview.added, 4);
  assert.throws(() => lib.commit("two", preview.id));
  lib.commit("one", preview.id);
  assert.equal(rated(), 9);
  const rev = lib.revision;
  const sorted = lib.page("", "rating").books;
  assert.equal(sorted[0].title, "Far Bearings");
  assert.equal(sorted[8].title, "Small Hours");
  assert.equal(sorted[1].rating, 4.38);
  const same = lib.previewRows(csv(), "one");
  lib.commit("one", same.id);
  assert.equal(lib.revision, rev);
  const reject = lib.previewRows(csv("reject"), "one");
  assert.equal(reject.total, 0);
  assert.throws(() => lib.commit("one", reject.id));
  assert.equal(rated(), 9);
  fs.writeFileSync(f.config.metadata!, "broken");
  await lib.start();
  assert(lib.status().warning);
  assert.equal(rated(), 9);
  lib.commit("one", undefined, true);
  assert.equal(rated(), 5);
  assert.equal(isbn("0000000086"), "9780000000088");
  assert.equal(isbn("9780000000126"), undefined);
  assert.throws(() => minimize("ID,My Rating\n1,4"));
});
test("D1 D4 P1 private access, CSRF, sign out, file safety, cover failure", async (t) => {
  const f = await setup(),
    { app, lib } = await buildApp(f.config);
  t.after(async () => {
    await app.close();
    f.close();
  });
  const origin = f.config.origin;
  const login = await app.inject({
    method: "POST",
    url: "/api/session",
    headers: { origin },
    payload: { key: f.config.owner },
  });
  assert.equal(login.statusCode, 200, login.body);
  const headers = {
    origin,
    cookie: login.headers["set-cookie"]!.toString().split(";")[0],
    "x-folio-token": login.json().csrf,
  };
  assert.equal(
    (
      await app.inject({
        method: "POST",
        url: "/api/refresh",
        headers: { ...headers, origin: "https://external.invalid" },
        payload: {},
      })
    ).statusCode,
    403,
  );
  assert.equal(
    (
      await app.inject({
        method: "POST",
        url: "/api/refresh",
        headers: { ...headers, "x-folio-token": "no" },
        payload: {},
      })
    ).statusCode,
    403,
  );
  const result = await app.inject({
    method: "POST",
    url: "/api/connection",
    headers,
    payload: { url: f.config.pin },
  });
  assert.equal(result.statusCode, 200, result.body);
  await lib.job;
  const all = lib.page().books;
  for (const [i, b] of all.entries()) {
    const detail = lib.public(lib.book(b.id), b.id, true);
    assert(!JSON.stringify(detail).includes("opds"));
    for (const fmt of detail.formats) {
      const response = await app.inject({ url: fmt.file, headers });
      assert.equal(response.statusCode, 200);
      assert.match(String(response.headers["cache-control"]), /no-store/);
      assert.deepEqual(
        response.rawPayload,
        fs.readFileSync(
          "fixtures/files/book-" +
            String(i + 1).padStart(2, "0") +
            "." +
            fmt.format,
        ),
      );
      assert.equal((await app.inject({ url: fmt.file })).statusCode, 401);
    }
  }
  const id = all[0].id,
    book = lib.book(id),
    link = lib.public(book, id, true).formats[0].file;
  f.scenario("missing-cover");
  assert.equal(
    (await app.inject({ url: all[0].cover!, headers })).statusCode,
    502,
  );
  f.scenario("ok");
  assert.equal(
    (await app.inject({ url: all[0].cover!, headers })).statusCode,
    200,
  );
  for (const scenario of ["forbidden", "file-html"]) {
    f.scenario(scenario);
    assert.equal((await app.inject({ url: link, headers })).statusCode, 502);
  }
  f.scenario("ok");
  await assert.rejects(
    original(
      f.config,
      { user: "", pass: "" },
      { ...book.formats[0], size: 1 },
      book.title,
      new AbortController().signal,
      64,
    ),
    /large/,
  );
  for (const url of [
    "/api/session",
    "/api/library",
    "/api/books",
    all[0].cover!,
    link,
  ])
    assert.equal((await app.inject({ url })).statusCode, 401);
  assert.equal(
    (await app.inject({ method: "DELETE", url: "/api/session", headers }))
      .statusCode,
    200,
  );
  assert.equal((await app.inject({ url: link, headers })).statusCode, 401);
});
test("P2 pinned scope, DTD, depth, plain text and attachment names", () => {
  const pin = "https://books.example.test/base";
  for (const path of [
    "/elsewhere",
    "//example.test/base",
    "https://user@books.example.test/base",
    "/base/%252f",
    "http://169.254.169.254/",
    "data:text/plain,hello",
  ])
    assert.throws(() => scoped(pin, path));
  assert.throws(() => parse("<!DOCTYPE test><feed/>", pin, pin, ""));
  const head =
    '<feed xmlns="http://www.w3.org/2005/Atom"><entry><id>1</id><title>test</title>';
  assert.throws(() => parse(head + "<a>".repeat(50), pin, pin, ""));
  assert.equal(
    parse(
      head +
        "<summary>&lt;b&gt;ok&lt;/b&gt;&lt;script&gt;x&lt;/script&gt;</summary></entry></feed>",
      pin,
      pin,
      "",
    ).items[0].summary,
    "ok",
  );
  assert(!/[\/\\\r\n]/.test(filename("../x\nfile.epub", "epub")));
});
