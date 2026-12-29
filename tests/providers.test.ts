import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { join } from "node:path";
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { call } from "../server/bridge.ts";
import { Providers, configuredRelay } from "../server/providers.ts";
import { token } from "../server/security.ts";
import { buildApp } from "../server/app.ts";
import { setup } from "./support.ts";
import type { Results } from "../client/shared/types.ts";

async function fixture() {
  const key = token(),
    dir = mkdtempSync(join(tmpdir(), "folio-services-")),
    keyFile = join(dir, "token");
  writeFileSync(keyFile, key);
  const book = {
    title: "A Winter Field",
    author: "Lena Moss",
    source: "catalog",
    source_id: "edition-one",
    format: "EPUB",
    size_bytes: 2200,
    priority: 99,
    on_behalf_of_user_id: "untrusted",
    language: "en",
    extra: { author: "Lena Moss", privatePath: "unpublished" },
    download_url: "https://upstream.example.test/content",
  };
  const state = {
    posts: [] as Record<string, unknown>[],
    urls: [] as string[],
    invalid: false,
    redirect: false,
    duplicate: false,
    lost: false,
    badKey: false,
  };
  const host = createServer(async (req, res) => {
    if (req.headers.authorization !== "Bearer " + key) {
      state.badKey = true;
      res.writeHead(401).end();
      return;
    }
    const url = new URL(req.url!, "http://localhost"),
      path = url.pathname;
    state.urls.push(req.url!);
    function json(value: unknown) {
      res
        .writeHead(200, { "content-type": "application/json" })
        .end(JSON.stringify(value));
    }
    if (state.redirect) {
      res.writeHead(302, { Location: "/unexpected" }).end();
      return;
    }
    if (path === "/abs/api/libraries/audio/items") {
      const page = Number(url.searchParams.get("page"));
      json({
        page,
        total: state.invalid && page === 1 ? 3 : 2,
        results: [
          {
            id: "track-" + page,
            libraryId: "audio",
            addedAt: 123456,
            media: {
              numAudioFiles: 1,
              duration: 1800,
              metadata: {
                title: "Album " + page,
                description: "<b>Sample</b>",
                authorName: "Lena Moss",
                narratorName: "Callie Winters",
              },
              coverPath: "unpublished",
            },
          },
        ],
      });
    } else if (path === "/abs/api/items/track-0/cover") {
      res
        .writeHead(200, { "content-type": "image/png" })
        .end(readFileSync("demo-data/covers/cover-01.png"));
    } else if (path === "/shelf/api/releases") {
      if (url.searchParams.get("content_type") === "audiobook") {
        res.writeHead(503).end();
        return;
      }
      json({
        releases: [
          book,
          book,
          { ...book, source: "other", source_id: "2" },
          { ...book, format: "exe", source_id: "3" },
        ],
      });
    } else if (
      path === "/shelf/api/releases/download" &&
      req.method === "POST"
    ) {
      let data = "";
      for await (const piece of req) data += piece;
      state.posts.push(JSON.parse(data));
      if (state.lost) {
        res.destroy();
        return;
      }
      json({ status: "queued" });
    } else if (path === "/shelf/api/activity/snapshot") {
      json({
        status: state.duplicate
          ? {
              downloading: {
                "edition-one": {
                  ...book,
                  progress: 56,
                  added_time: Date.now() / 1000,
                },
              },
            }
          : {},
      });
    } else if (path === "/shelf/api/activity/history") json([]);
    else res.writeHead(404).end();
  }).listen(0, "127.0.0.1");
  await once(host, "listening");
  const root = "http://127.0.0.1:" + (host.address() as { port: number }).port;
  const env = {
    FOLIO_PROVIDER_HTTP: "1",
    ABS_URL: root + "/abs",
    ABS_LIBRARY_ID: "audio",
    ABS_TOKEN_FILE: keyFile,
    SHELFMARK_URL: root + "/shelf/api/",
    SHELFMARK_SOURCES: "catalog",
    SHELFMARK_KEY_FILE: keyFile,
  };
  return {
    env,
    state,
    key,
    provider: new Providers(env),
    close() {
      host.close();
      host.closeAllConnections();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

test("The operator selects providers and keys, with HTTPS by default and no redirects", async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  assert.equal(configuredRelay({}), undefined);
  assert.equal(configuredRelay({ FOLIO_RELAY: "relay.sock" }), "relay.sock");
  assert.throws(() => configuredRelay({ ...f.env, FOLIO_RELAY: "relay.sock" }));
  assert.throws(() => configuredRelay({ ...f.env, FOLIO_PROVIDER_HTTP: "0" }));
  assert.throws(() =>
    configuredRelay({
      ...f.env,
      ABS_URL: "https://owner:pass@books.example.test/",
    }),
  );
  assert.throws(() =>
    configuredRelay({ ...f.env, ABS_LIBRARY_ID: "../other" }),
  );
  assert.deepEqual(new Providers({ ...f.env, ABS_URL: "" }).capabilities, {
    audio: false,
    find: true,
  });
  const inline = new Providers({
    ...f.env,
    ABS_TOKEN_FILE: "",
    ABS_TOKEN: f.key,
    SHELFMARK_KEY_FILE: "",
    SHELFMARK_KEY: f.key,
  });
  assert.deepEqual(inline.capabilities, { audio: true, find: true });
  assert(!JSON.stringify(inline).includes(f.key));
  f.state.redirect = true;
  await assert.rejects(call(f.provider, "audio"));
  assert.equal(f.state.urls.length, 1);
  assert(!JSON.stringify(f.provider).includes(f.key));
});

test("The audiobook connector paginates, limits cover requests and preserves the last complete index", async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const base = await setup();
  t.after(() => base.close());
  base.config.relay = new Providers({ ...f.env, SHELFMARK_URL: "" });
  const { app, lib, integrations } = await buildApp(base.config);
  t.after(() => app.close());
  await lib.connect({ url: base.config.pin + "/opds" });
  await lib.job;
  const manager = integrations!;
  assert.equal(manager.prefs.find, false);
  await manager.audio.sync(true);
  assert.equal(manager.audio.count, 2);
  const old = manager.audio.revision;
  const list = manager.audio.page("Album", "newest", undefined, "audiobook");
  assert.equal(list.total, 2);
  const cover = await call<{ type: string }>(f.provider, "cover", {
    id: "track-0",
  });
  assert.equal(cover.type, "image/png");
  await assert.rejects(call(f.provider, "cover", { id: "../other" }));
  f.state.invalid = true;
  await manager.audio.sync(true);
  assert(manager.state("session").audioError);
  assert.equal(manager.audio.count, 2);
  assert.equal(manager.audio.revision, old);
  assert(!f.state.urls.some((u) => u.startsWith("/shelf/")));
  assert(!f.state.badKey);
});

test("Only an explicit current selection reaches Shelfmark, with no privileged fields or raw links in search results", async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const search = () =>
    call<Results>(f.provider, "search", { q: "Tide & Ocean", audio: true });
  const results = await search();
  assert.equal(results.rows.length, 1);
  assert(results.partial);
  assert.equal(f.state.posts.length, 0);
  assert(
    !/unpublished|edition-one|upstream\.example|untrusted/.test(
      JSON.stringify(results),
    ),
  );
  const { handle, id } = results.rows[0];
  assert.match(id, /^[0-9a-f]{64}$/);
  assert.deepEqual(
    await call(f.provider, "submit", { handle, id: "made-up" }),
    { error: "changed" },
  );
  assert.deepEqual(await call(f.provider, "submit", { handle, id }), {
    queued: true,
  });
  assert.deepEqual(await call(f.provider, "submit", { handle, id }), {
    error: "changed",
  });
  assert.equal(f.state.posts.length, 1);
  assert.equal(f.state.posts[0].source_id, "edition-one");
  assert(
    !(
      "priority" in f.state.posts[0] ||
      "on_behalf_of_user_id" in f.state.posts[0]
    ),
  );
  f.state.duplicate = true;
  const update = await call<{ id: string; progress: number }[]>(
    f.provider,
    "activity",
  );
  assert.equal(update[0].id, id);
  assert.equal(update[0].progress, 56);
  assert.deepEqual(await call(f.provider, "submit", (await search()).rows[0]), {
    error: "duplicate",
  });
  assert.equal(f.state.posts.length, 1);
  f.state.duplicate = false;
  f.state.lost = true;
  const last = (await search()).rows[0];
  await assert.rejects(call(f.provider, "submit", last));
  assert.deepEqual(await call(f.provider, "submit", last), {
    error: "changed",
  });
  assert.equal(f.state.posts.length, 2);
  assert(!f.state.badKey);
});

test("Shelfmark alone respects sessions and disabled audiobook search, even after an uncertain response", async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const base = await setup();
  t.after(() => base.close());
  base.config.relay = new Providers({ ...f.env, ABS_URL: "" });
  const { app, lib, integrations } = await buildApp(base.config);
  t.after(() => app.close());
  await lib.connect({ url: base.config.pin + "/opds" });
  await lib.job;
  const manager = integrations!;
  assert(!manager.prefs.audio);
  const row = (await manager.search("A Winter Field", "a")).rows[0];
  assert(!f.state.urls.some((u) => u.includes("content_type=audiobook")));
  await assert.rejects(manager.submit(row.handle, "b", true));
  await assert.rejects(manager.submit(row.handle, "a", false));
  assert.equal(f.state.posts.length, 0);
  f.state.lost = true;
  const job = await manager.submit(row.handle, "a", true);
  assert.equal(job.phase, "unknown");
  const again = (await manager.search("A Winter Field", "a")).rows[0];
  await assert.rejects(manager.submit(again.handle, "a", true));
  assert.equal(f.state.posts.length, 1);
  assert(!JSON.stringify(manager.state("a")).includes(f.key));
});
