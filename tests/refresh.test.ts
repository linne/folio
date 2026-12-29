import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { setup } from "./support.ts";
import { LibraryIndex } from "../server/index.ts";
import { original } from "../server/files.ts";

test("C2 C3 scan drift, rename, removal, stable links, stale work, backup and restore", async (t) => {
  const f = await setup(false, false);
  const read = (name: string) =>
    fs.readFileSync("fixtures/catalog/" + name + ".xml", "utf8");
  let changed = false,
    missing = false,
    heads = 0,
    downloaded = 0,
    freeze = false;
  const fixture = createServer((req, res) => {
    const route = req.url!,
      root = route === "/opds";
    res.setHeader(
      "Content-Type",
      "application/atom+xml;kind=" + (root ? "navigation" : "acquisition"),
    );
    if (root) return res.end(read("web"));
    if (route === "/opds/new") {
      heads++;
      let first = read("page-1");
      if (changed && heads >= 2)
        first = first
          .replace("The Long Tide", "A New Name")
          .replace("?offset=6", "?offset=6&amp;rev=2");
      return res.end(first);
    }
    if (route.startsWith("/opds/new?")) {
      if (freeze) return;
      let second = read("page-2");
      if (missing) second = second.replace(/<entry>[\s\S]*?<\/entry>/, "");
      return res.end(second);
    }
    downloaded++;
    res.writeHead(404).end();
  });
  fixture.listen(0, "127.0.0.1");
  await once(fixture, "listening");
  f.config.pin =
    "http://127.0.0.1:" + (fixture.address() as { port: number }).port;
  const lib = new LibraryIndex(f.config);
  t.after(() => {
    lib.controller.abort();
    lib.db.close();
    fixture.closeAllConnections();
    fixture.close();
    f.close();
  });
  await lib.connect({ url: f.config.pin });
  await lib.job;
  const link = lib.page().books[0].id;
  changed = true;
  heads = 0;
  missing = true;
  await lib.start();
  assert.equal(heads, 4);
  assert.equal(lib.count, 11);
  assert.equal(lib.book(link).title, "A New Name");
  assert.equal(downloaded, 0);
  lib.db.exec(
    "INSERT INTO operations VALUES('pending',1,'{}'),('done',0,'{}')",
  );
  const backup = execFileSync(process.execPath, ["scripts/backup.mjs"], {
    env: { ...process.env, FOLIO_DB: f.config.store, FOLIO_BACKUP_DIR: f.dir },
  });
  const store = join(f.dir, "restore.sqlite");
  fs.writeFileSync(store, backup);
  const restored = new LibraryIndex({ ...f.config, store });
  assert.equal(restored.count, 11);
  assert.equal(
    restored.db.prepare("SELECT id FROM operations").get()?.id,
    "done",
  );
  assert.equal(
    restored.db.prepare("SELECT count(*) n FROM operations").get()?.n,
    1,
  );
  assert.equal(lib.db.prepare("SELECT count(*) n FROM operations").get()?.n, 2);
  assert.equal(restored.book(link).title, "A New Name");
  assert.equal(restored.connection.source, lib.connection.source);
  restored.db.close();
  freeze = true;
  const pending = lib.start();
  await new Promise((resolve) => setTimeout(resolve, 80));
  lib.disconnect();
  await pending;
  assert.equal(lib.count, 0);
  assert.equal(lib.db.prepare("SELECT count(*) n FROM operations").get()?.n, 0);
  assert.equal(lib.db.prepare("SELECT count(*) n FROM kv").get()!.n, 0);
  freeze = false;
  await lib.connect({ url: f.config.pin });
  await lib.job;
  assert.notEqual(lib.page().books[0].id, link);
  assert.throws(() => lib.book(link));
});

test("D4 enforce bytes even with no HTTP or feed length, abort and reject truncated streams", async (t) => {
  const f = await setup();
  const bytes = fs.readFileSync("fixtures/files/book-01.epub");
  const fixture = createServer((req, res) => {
    res.setHeader("Content-Type", "application/epub+zip");
    res.setHeader("Connection", "close");
    if (req.url === "/truncated")
      res.setHeader("Content-Length", bytes.length + 500);
    res.write(bytes.subarray(0, 150));
    res.end(bytes.subarray(150));
  });
  fixture.listen(0, "127.0.0.1");
  await once(fixture, "listening");
  t.after(() => {
    fixture.closeAllConnections();
    fixture.close();
    f.close();
  });
  f.config.pin =
    "http://127.0.0.1:" + (fixture.address() as { port: number }).port;
  const open = (path: string, max: number) =>
    original(
      f.config,
      { user: "", pass: "" },
      { url: f.config.pin + path, format: "epub" },
      "Synthetic",
      new AbortController().signal,
      max,
    );
  await assert.rejects(
    async () => await (await open("/chunked", 850)).buffer(),
    /size/,
  );
  await assert.rejects(
    async () => await (await open("/truncated", 8000)).buffer(),
    /closed/,
  );
  const data = await (await open("/chunked", 8000)).buffer();
  assert(data.equals(bytes));
});
