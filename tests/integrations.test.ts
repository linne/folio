import { test } from "node:test";
import assert from "node:assert/strict";
import { integrated } from "./mock-relay.ts";
import { phase } from "../server/integrations.ts";
import { hash } from "../server/security.ts";

test("Two libraries retain independent snapshots, filter and paginate, protect private audio", async (t) => {
  const { app, manager, sim, close, lib } = await integrated();
  t.after(close);
  assert.equal(lib.count, 12);
  assert.equal(manager.audio.page().total, 14);
  const a = manager.audio.page("sérrat", "newest", undefined, "audiobook")
    .books[0];
  assert(a.id.startsWith("a-"));
  assert(!a.summary);
  assert(!JSON.stringify(a).includes("audio-01"));
  assert.equal(
    manager.audio.page("", "title", undefined, "audiobook").total,
    2,
  );
  assert.throws(() => lib.book(a.id));
  assert.equal(
    (await app.inject({ method: "GET", url: "/api/books/" + a.id })).statusCode,
    401,
  );
  sim.fail = true;
  await manager.audio.sync(true);
  assert.equal(manager.audio.count, 2);
  assert(manager.state("").audioError);
  sim.fail = false;
  sim.items.push(sim.items[0]);
  await manager.audio.sync(true);
  assert.equal(manager.audio.count, 2);
  sim.items.pop();
  for (let i = 0; i < 52; i++)
    sim.items.push({ ...sim.items[0], title: "Book " + i, key: "more" + i });
  await manager.audio.sync(true);
  const pg = manager.audio.page();
  assert(pg.next);
  assert.equal(pg.total, 66);
  assert.equal(manager.audio.page("", "newest", pg.next).books.length, 18);
  assert.throws(() => manager.audio.page("", "title", pg.next));
  sim.items.splice(1);
  await manager.audio.sync(true);
  assert.equal(manager.audio.count, 1);
  assert.equal(manager.audio.page().total, 13);
  assert.equal(manager.state("").audioError, false);
});
test("Shelfmark authenticated search, confirmation, duplicate guard, receipt and ABS verification", async (t) => {
  const { manager, sim, app, f, close } = await integrated();
  t.after(close);
  const login = await app.inject({
    method: "POST",
    url: "/api/session",
    headers: { origin: f.config.origin },
    payload: { key: f.config.owner },
  });
  const headers = {
    "x-folio-token": login.json().csrf,
    origin: f.config.origin,
    cookie: login.headers["set-cookie"]!.toString().split(";")[0],
  };
  const post = (url: string, payload: object) =>
    app.inject({ url: "/api/" + url, method: "POST", headers, payload });
  assert.equal(
    (
      await app.inject({
        url: "/api/find",
        method: "POST",
        payload: { q: "Glass" },
      })
    ).statusCode,
    401,
  );
  assert.equal(
    (
      await app.inject({
        url: "/api/find",
        method: "POST",
        headers: { cookie: headers.cookie },
        payload: { q: "Glass" },
      })
    ).statusCode,
    403,
  );
  const response = await post("find", { q: "Glass" });
  assert.equal(response.json().rows.length, 4);
  const r = sim.rows[2];
  const payload = { handle: r.handle, confirm: true };
  assert.equal(
    (await post("downloads", { ...payload, confirm: false })).statusCode,
    409,
  );
  assert.equal(sim.submits, 0);
  await assert.rejects(manager.submit(r.handle, "different", true));
  const two = await Promise.all([
    post("downloads", payload),
    post("downloads", payload),
  ]);
  assert.deepEqual(two.map((x) => x.statusCode).sort(), [200, 409]);
  assert.equal(sim.submits, 1);
  const job = () => manager.jobs().find((x) => x.id === r.id)!;
  const row = {
    ...r,
    at: Date.now() / 1000,
    state: "downloading",
    progress: 53,
  };
  manager.merge([row]);
  assert.equal(job().progress, 53);
  manager.merge([{ ...row, state: "transfer" }]);
  assert.equal(job().phase, "transfer");
  manager.merge([{ ...row, state: "complete", album: "unverified" }]);
  assert.equal(job().phase, "importing");
  assert(!job().book);
  manager.merge([{ ...row, state: "complete", album: "album-1" }]);
  assert.equal(job().phase, "ready");
  assert(job().book);
  assert.equal(phase({ ...row, state: "error" }), "failed");
  assert.equal(phase({ ...row, state: "complete", at: 1 }), "attention");
  assert.equal(
    (await post("notifications", { endpoint: "http://localhost", keys: {} }))
      .statusCode,
    400,
  );
  assert.equal(
    (
      await post("notifications", {
        endpoint: "https://example.com/test",
        keys: { p256dh: "A".repeat(87), auth: "B".repeat(22) },
      })
    ).statusCode,
    400,
  );
  const prefs = manager.prefs;
  const res = await app.inject({
    method: "PATCH",
    url: "/api/integrations",
    headers,
    payload: { ...prefs, audio: false, find: false },
  });
  assert.equal(res.statusCode, 200);
  assert.equal((await post("find", { q: "Glass" })).statusCode, 403);
  assert.equal(
    (
      await app.inject({
        method: "GET",
        headers,
        url: "/api/books/" + job().book,
      })
    ).statusCode,
    404,
  );
  assert.equal(
    (await app.inject({ method: "GET", headers, url: "/api/books" })).json()
      .total,
    12,
  );
});
test("Lost acknowledgement is durable and blocks resubmission including other editions", async (t) => {
  const { manager, sim, close } = await integrated();
  t.after(close);
  sim.lose = true;
  await manager.search("Glass", "session");
  const job = await manager.submit(sim.rows[0].handle, "session", true);
  assert.equal(job.phase, "unknown");
  await manager.search("Glass", "session");
  await assert.rejects(manager.submit(sim.rows[1].handle, "session", true));
  assert.equal(sim.submits, 1);
  manager.merge([{ ...sim.rows[0], at: Date.now() / 1000, state: "error" }]);
  assert.equal(
    manager.jobs().find((r) => r.id === hash("release0"))!.phase,
    "failed",
  );
  sim.lose = false;
  assert.equal(
    (await manager.submit(sim.rows[1].handle, "session", true)).phase,
    "queued",
  );
});

test("Push enrollment is optional, encrypted, session-bound and cleared at logout", async (t) => {
  const { app, lib, f, close } = await integrated();
  t.after(close);
  const login = await app.inject({
    method: "POST",
    url: "/api/session",
    headers: { origin: f.config.origin },
    payload: { key: f.config.owner },
  });
  const headers = {
    "x-folio-token": login.json().csrf,
    origin: f.config.origin,
    cookie: login.headers["set-cookie"]!.toString().split(";")[0],
  };
  const endpoint = "https://web.push.apple.com/fictional-test-endpoint";
  const keys = { p256dh: "A".repeat(87), auth: "B".repeat(22) };
  const post = () =>
    app.inject({
      url: "/api/notifications",
      headers,
      method: "POST",
      payload: { endpoint, keys },
    });
  assert.equal((await post()).json().subscribed, true);
  const rows = lib.db.prepare("SELECT secret FROM devices").all();
  assert.equal(rows.length, 1);
  assert(!String(rows[0].secret).includes(endpoint));
  assert(!String(rows[0].secret).includes(keys.p256dh));
  assert.equal(
    (
      await app.inject({ url: "/api/notifications", headers, method: "DELETE" })
    ).json().subscribed,
    false,
  );
  assert.equal((await post()).json().subscribed, true);
  assert.equal(
    (await app.inject({ url: "/api/session", headers, method: "DELETE" }))
      .statusCode,
    200,
  );
  assert.equal(lib.db.prepare("SELECT count(*) n FROM devices").get()?.n, 0);
});
test("Calibre import resolves by acquisition ID, changing title never overrides a different destination", async (t) => {
  const { lib, manager, sim, close } = await integrated();
  t.after(close);
  const first = lib.db.prepare("SELECT id,record FROM books LIMIT 1").get()!;
  const b = JSON.parse(String(first.record));
  b.formats = [
    { url: "https://example.invalid/opds/download/379/epub/", format: "epub" },
  ];
  lib.db
    .prepare("UPDATE books SET record=? WHERE id=?")
    .run(JSON.stringify(b), first.id);
  lib.set("revision", "with-proof");
  const r = {
    ...sim.rows[0],
    at: Date.now() / 1000,
    state: "complete",
    indexed: true,
    destination: 1234,
  };
  manager.merge([r]);
  assert.equal(manager.jobs().find((j) => j.id === r.id)?.phase, "importing");
  manager.merge([{ ...r, destination: 379 }]);
  assert.equal(manager.jobs().find((j) => j.id === r.id)?.book, first.id);
});
