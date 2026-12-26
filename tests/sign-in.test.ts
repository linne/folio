import { test } from "node:test";
import assert from "node:assert/strict";
import { buildApp } from "../server/app.ts";
import { setup } from "./support.ts";

const alias = "http://192.0.2.10:8083";
const login = {
  url: alias + "/opds",
  name: "Night shelf",
  username: "reader",
  password: "demo-only",
};

test("Direct OPDS sign-in accepts only the configured, authenticated owner, preserves the shelf and falls back to the key", async (t) => {
  const f = await setup(true);
  const { app, lib } = await buildApp({
    ...f.config,
    loginUser: "reader",
    opdsAlias: alias,
  });
  t.after(async () => {
    await app.close();
    f.close();
  });
  const sign = (payload: object, origin = f.config.origin) =>
    app.inject({
      method: "POST",
      url: "/api/session",
      headers: { origin },
      payload,
    });
  const config = await app.inject("/api/sign-in");
  assert.match(String(config.headers["cache-control"]), /no-store/);
  assert.deepEqual(config.json(), { url: login.url, setup: true });
  for (const r of [
    await sign(login, "https://elsewhere.invalid"),
    await sign({ ...login, username: "another" }),
    await sign({ ...login, password: "no" }),
    await sign({ ...login, url: alias + "/other/opds" }),
  ]) {
    assert(r.statusCode >= 400);
    assert.equal(r.headers["set-cookie"], undefined);
    assert(!r.body.includes(login.password));
  }
  assert.equal(lib.status().connected, false);
  const first = await sign({ ...login, url: login.url + "/" });
  assert.equal(first.statusCode, 200, first.body);
  assert.match(String(first.headers["set-cookie"]), /HttpOnly/);
  assert(!first.body.includes(login.password));
  assert(!first.body.includes(login.username));
  await lib.job;
  assert.equal(lib.count, 12);
  const stamp = lib.revision,
    src = lib.connection.source;
  assert.equal(lib.status().catalogName, login.name);
  assert.equal(lib.connection.cred.mode, "basic");
  assert(!lib.value("connection", "").includes(login.password));
  const session = first.json();
  const headers = {
    origin: f.config.origin,
    cookie: String(first.headers["set-cookie"]).split(";")[0],
    "x-folio-token": session.csrf,
  };
  assert.equal(
    (await app.inject({ url: "/api/books", headers })).statusCode,
    200,
  );
  await app.inject({ method: "DELETE", url: "/api/session", headers });
  assert.equal(
    (await app.inject({ url: "/api/books", headers })).statusCode,
    401,
  );
  assert.deepEqual((await app.inject("/api/sign-in")).json(), {
    url: login.url,
    setup: false,
  });
  const bad = await sign({ ...login, password: "wrong" });
  assert(bad.statusCode >= 400);
  assert.equal(bad.headers["set-cookie"], undefined);
  const again = await sign({ ...login, name: "Changed" });
  assert.equal(again.statusCode, 200, again.body);
  assert.notEqual(again.json().csrf, session.csrf);
  assert.equal(lib.revision, stamp);
  assert.equal(lib.connection.source, src);
  assert.equal(lib.status().catalogName, login.name);
  assert.equal((await sign({ key: f.config.owner })).statusCode, 200);
  assert.equal((await sign(login)).statusCode, 429);
});

test("Direct sign-in is disabled by default and rejects anonymous catalogs", async (t) => {
  for (const direct of [false, true]) {
    const f = await setup();
    const { app, lib } = await buildApp({
      ...f.config,
      opdsAlias: alias,
      loginUser: direct ? "reader" : undefined,
    });
    t.after(async () => {
      await app.close();
      f.close();
    });
    if (!direct)
      assert.deepEqual((await app.inject("/api/sign-in")).json(), {});
    const r = await app.inject({
      method: "POST",
      url: "/api/session",
      headers: { origin: f.config.origin },
      payload: login,
    });
    assert.equal(r.statusCode, direct ? 403 : 401, r.body);
    assert(!r.headers["set-cookie"]);
    assert(!lib.status().connected);
    assert.equal(lib.count, 0);
  }
});
