import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { SMTPServer } from "smtp-server";
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { integrated } from "./mock-relay.ts";
import { freePort, setup } from "./support.ts";
import { token, config } from "../server/security.ts";
import { Operations } from "../server/operations.ts";
import { buildApp } from "../server/app.ts";
import { responses } from "../server/contract.ts";

async function setupApi(t: test.TestContext, mcp = false) {
  const apiKey = token(),
    port = await freePort();
  const mail = {
    from: "test@example.invalid",
    to: "reader@kindle.invalid",
    max: 25000000,
    host: "127.0.0.1",
    port,
  };
  let count = 0;
  const sink = new SMTPServer({
    disabledCommands: ["STARTTLS", "AUTH"],
    hideSTARTTLS: true,
    logger: false,
    onData(stream, _session, done) {
      stream.resume();
      stream.on("end", () => {
        count++;
        done();
      });
    },
  });
  await new Promise<void>((resolve) => sink.listen(port, "127.0.0.1", resolve));
  const fixture = await integrated({
    apiKey,
    mcp,
    mail,
    audioPublic: "https://player.example.test",
  });
  t.after(async () => {
    await fixture.close();
    sink.close();
  });
  const { app, sim, manager } = fixture;
  const headers = { authorization: "Bearer " + apiKey };
  async function request(
    path: string,
    payload?: Record<string, unknown>,
    expected = 200,
  ) {
    const r = await app.inject({
      method: payload ? "POST" : "GET",
      url: "/api/v1/" + path,
      headers,
      payload,
    });
    assert.equal(r.statusCode, expected, r.body.slice(0, 240));
    for (const secret of [
      apiKey,
      fixture.f.config.owner,
      mail.to,
      mail.from,
      "opaque-",
      "/opds/download",
    ])
      assert(!r.body.includes(secret));
    return r.json();
  }
  async function stage(index: number, state: string) {
    for (
      let n = 0;
      n < 100 && !sim.activity.find((x) => x.id === sim.rows[index].id);
      n++
    )
      await delay(10);
    const row = sim.activity.find((x) => x.id === sim.rows[index].id)!;
    assert(row);
    Object.assign(row, { state, progress: 52 });
    manager.merge(sim.activity);
  }
  return { ...fixture, headers, request, stage, sent: () => count };
}
test("Health is local and redacted, diagnostics require a session and never send a message", async (t) => {
  const { app, headers, f, sim, sent, request } = await setupApi(t);
  const health = await app.inject("/api/health");
  assert.equal(health.statusCode, 200);
  assert.equal(
    health.json().version,
    JSON.parse(fs.readFileSync("package.json", "utf8")).version,
  );
  assert.equal(health.json().status, "ok");
  for (const value of [
    f.config.owner,
    f.config.apiKey!,
    f.config.pin,
    f.config.mail!.to,
    "Tide",
  ])
    assert(!health.body.includes(value));
  for (const path of [
    "books",
    "books/id",
    "jobs/id",
    "openapi.json",
    "unlisted",
    "acquisitions",
    "books/id/send-to-kindle",
  ]) {
    for (const auth of ["", "Bearer wrong", "Bearer " + f.config.owner]) {
      const res = await app.inject({
        url: "/api/v1/" + path,
        method:
          path === "acquisitions" || path.includes("send-to") ? "POST" : "GET",
        headers: { authorization: auth },
      });
      assert.equal(res.statusCode, 401, path);
    }
  }
  assert.equal(
    (await app.inject({ url: "/mcp", method: "POST", headers, payload: {} }))
      .statusCode,
    404,
  );
  assert.equal(
    (await app.inject({ url: "/api/session", headers })).statusCode,
    401,
  );
  assert.equal(
    (
      await app.inject({
        url: "/api/v1/books",
        headers: { ...headers, origin: "https://wrong.invalid" },
      })
    ).statusCode,
    403,
  );
  const spec = await request("openapi.json");
  assert.deepEqual(
    spec,
    JSON.parse(fs.readFileSync("docs/openapi.yaml", "utf8")),
  );
  assert.equal(Object.keys(spec.paths).length, 5);
  const origin = f.config.origin;
  const login = await app.inject({
    url: "/api/session",
    method: "POST",
    headers: { origin },
    payload: { key: f.config.owner },
  });
  const cookie = String(login.headers["set-cookie"]).split(";")[0];
  const check = async (service: string) =>
    app.inject({
      method: "POST",
      url: "/api/diagnostics/" + service,
      headers: { cookie, origin, "x-folio-token": login.json().csrf },
    });
  for (const name of [
    "calibre_web",
    "audiobookshelf",
    "shelfmark",
    "kindle_delivery",
  ])
    assert.equal((await check(name)).json().status, "ok", name);
  assert.equal(sent(), 0);
  assert.equal(sim.submits, 0);
  sim.fail = true;
  assert.equal((await check("shelfmark")).json().reason, "unreachable");
  assert.equal((await app.inject("/api/health")).json().status, "degraded");
});
test("REST guards ownership by medium and validates inputs and the fixed destination", async (t) => {
  const { sim, request } = await setupApi(t);
  const { owned } = await request("books?q=Drift&scope=library");
  assert.equal(owned.length, 2);
  const audio = owned.find(
    (b: { media_type: string }) => b.media_type === "audiobook",
  );
  const detail = responses.BookDetail.parse(await request("books/" + audio.id));
  assert.equal(detail.can_send_to_kindle, false);
  assert.equal(detail.alternate_media_match?.media_type, "ebook");
  assert.equal(
    detail.audiobookshelf_url,
    "https://player.example.test/item/audio-01",
  );
  assert.equal(
    (await request("acquisitions", { book_id: audio.id }, 409))
      .existing_book_id,
    audio.id,
  );
  await request(
    "acquisitions",
    { book_id: audio.id, send_to_kindle: true },
    422,
  );
  await request("books/" + audio.id + "/send-to-kindle", {}, 422);
  await request(
    "books/" + detail.alternate_media_match!.id + "/send-to-kindle",
    { kindle_device_id: "other" },
    422,
  );
  await request("books?limit=0", undefined, 422);
  await request("books?media_type=movie", undefined, 422);
  const search = responses.SearchResults.parse(
    await request("books?q=Tide&limit=2"),
  );
  const offer = search.acquirable.find((x) => x.media_type === "audiobook")!;
  await request(
    "acquisitions",
    { book_id: offer.id, send_to_kindle: true },
    422,
  );
  await request(
    "acquisitions",
    { book_id: offer.id, edition_id: "wrong" },
    422,
  );
  await request(
    "acquisitions",
    { book_id: offer.id, allow_duplicate: "true" },
    422,
  );
  assert.equal(sim.submits, 0);
  const existing = search.owned.find((x) => x.title === "The Long Tide")!;
  sim.rows[0].title = existing.title;
  sim.rows[0].author = existing.authors[0];
  const duplicate = await request(
    "acquisitions",
    { book_id: existing.id, allow_duplicate: true },
    202,
  );
  assert.equal(duplicate.status, "queued");
});
test("REST search, acquisition, failure, alternate retry, verified OPDS import and email happen once", async (t) => {
  const { request, sim, stage, lib, f, sent } = await setupApi(t);
  const found = await request("books?q=Tide&scope=discover&media_type=ebook");
  assert.equal(found.owned.length, 0);
  const book_id = found.acquirable[0].id;
  const detail = responses.BookDetail.parse(await request("books/" + book_id));
  assert.equal(detail.recommended_edition?.format, "epub");
  assert.equal(detail.editions.length, 2);
  const job = responses.JobStatus.parse(
    await request("acquisitions", { book_id }, 202),
  );
  await request("acquisitions", { book_id }, 409);
  await stage(0, "downloading");
  assert.equal((await request("jobs/" + job.job_id)).progress_percent, 52);
  await stage(0, "failed");
  const failure = responses.JobStatus.parse(
    await request("jobs/" + job.job_id),
  );
  assert.equal(failure.status, "failed");
  assert.equal(failure.error!.failed_edition_id, sim.rows[0].id);
  const next = failure.error!.next_recommended_edition_id;
  assert.equal(next, sim.rows[1].id);
  assert.equal(
    (await request("books/" + book_id)).recommended_edition.id,
    next,
  );
  await request("acquisitions", { book_id, exclude_edition_ids: [next] }, 422);
  const retry = await request(
    "acquisitions",
    { book_id, edition_id: next, send_to_kindle: true },
    202,
  );
  await stage(1, "complete");
  assert.equal((await request("jobs/" + retry.job_id)).status, "importing");
  assert.equal(sent(), 0);
  f.scenario("imported");
  await lib.start();
  await stage(1, "complete");
  const get = () => request("jobs/" + retry.job_id);
  let end = await get();
  for (let n = 0; n < 150 && end.status === "delivering"; n++) {
    await delay(20);
    end = await get();
  }
  assert.equal(end.status, "completed", JSON.stringify(end));
  assert.equal(end.stage_label, "Email accepted by SMTP");
  const owned = await request("books/" + end.resulting_library_book_id);
  assert.equal(owned.series, "Shore");
  assert.equal(owned.series_index, 2);
  await stage(1, "complete");
  assert.equal(sent(), 1);
  assert.equal(
    (await request("acquisitions", { book_id }, 409)).existing_book_id,
    owned.id,
  );
  assert.equal(sim.submits, 2);
});
test("Official Streamable HTTP MCP client negotiates and calls exactly five authorized tools", async (t) => {
  const { app, f, headers, stage, sent } = await setupApi(t, true);
  assert.equal(
    (await app.inject({ url: "/mcp", method: "POST", payload: {} })).statusCode,
    401,
  );
  assert.equal(
    (
      await app.inject({
        url: "/mcp",
        method: "POST",
        headers: { ...headers, origin: "https://wrong.invalid" },
        payload: {},
      })
    ).statusCode,
    403,
  );
  assert.equal((await app.inject({ url: "/mcp", headers })).statusCode, 405);
  await app.listen({ host: "127.0.0.1", port: +new URL(f.config.origin).port });
  const client = new Client({ name: "folio-test", version: "1" });
  const transport = new StreamableHTTPClientTransport(
    new URL(f.config.origin + "/mcp"),
    { requestInit: { headers } },
  );
  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((x) => x.name).sort(), [
      "acquire_book",
      "get_book_details",
      "get_job_status",
      "search_books",
      "send_book_to_kindle",
    ]);
    for (const x of tools) {
      const read = /^(search|get)/.test(x.name);
      assert.equal(x.annotations?.readOnlyHint, read);
      assert.equal(x.annotations?.idempotentHint, read);
      if (!read) {
        assert.equal(x.annotations?.openWorldHint, true);
        assert.equal(x.annotations?.destructiveHint, false);
      }
    }
    const run = async (name: string, args: Record<string, unknown>) => {
      const result = await client.callTool({ name, arguments: args });
      assert(!result.isError, JSON.stringify(result.content));
      return result.structuredContent;
    };
    const found = responses.SearchResults.parse(
      await run("search_books", { q: "Tide" }),
    );
    const book_id = found.acquirable[0].id;
    const info = responses.BookDetail.parse(
      await run("get_book_details", { book_id }),
    );
    assert(info.recommended_edition);
    const job = responses.JobStatus.parse(
      await run("acquire_book", { book_id }),
    );
    await stage(0, "downloading");
    const get = async (job_id: string) =>
      responses.JobStatus.parse(await run("get_job_status", { job_id }));
    assert.equal((await get(job.job_id)).status, "downloading");
    const mail = responses.JobStatus.parse(
      await run("send_book_to_kindle", { book_id: found.owned[0].id }),
    );
    let end = await get(mail.job_id);
    for (let k = 0; k < 100 && end.status === "delivering"; k++) {
      await delay(20);
      end = await get(mail.job_id);
    }
    assert.equal(end.status, "completed");
    assert.equal(sent(), 1);
  } finally {
    await client.close();
  }
});
test("Private credentials accept mounted files, forbid reused keys and bootstrap OPDS without UI", async (t) => {
  const f = await setup(true, false);
  t.after(f.close);
  const temp = (k: string, s: string) => {
    const p = f.dir + "/" + k;
    fs.writeFileSync(p, s);
    return p;
  };
  const env = {
    FOLIO_ORIGIN: "https://folio.example.test",
    CALIBRE_BASE_URL: f.config.pin,
    FOLIO_OWNER_KEY_FILE: temp("owner", f.config.owner),
    FOLIO_DATA_KEY_FILE: temp("data", f.config.key.toString("hex")),
    CALIBRE_USERNAME: "reader",
    CALIBRE_PASSWORD_FILE: temp("password", "demo-only"),
    CALIBRE_PASSWORD: "wrong",
    FOLIO_DB: f.config.store,
  };
  await assert.rejects(config({ ...env, MCP_ENABLED: "true" }));
  await assert.rejects(config({ ...env, FOLIO_API_KEY: "short" }));
  await assert.rejects(
    config({ ...env, MCP_ENABLED: "1", FOLIO_API_KEY: token() }),
  );
  const key = token();
  const withFile = await config({
    ...env,
    FOLIO_API_KEY_FILE: temp("agent", key),
    FOLIO_API_KEY: "ignored",
    MCP_ENABLED: "true",
  });
  assert(withFile.mcp && withFile.apiKey === key);
  await assert.rejects(
    config({
      ...env,
      FOLIO_API_KEY: key,
      CALIBRE_PASSWORD_FILE: temp("duplicate", key),
    }),
  );
  await assert.rejects(config({ ...env, FOLIO_API_KEY: f.config.owner }));
  const c = await config(env);
  assert(!c.mcp && !c.apiKey);
  const { app, lib } = await buildApp({ ...c, sandbox: true });
  t.after(() => app.close());
  await lib.job;
  assert.equal(lib.count, 12);
  assert.equal((await app.inject("/api/v1/books")).statusCode, 401);
  assert.equal(
    (await app.inject("/api/health")).json().integrations.kindle_delivery
      .status,
    "unconfigured",
  );
});

test("Restart marks an interrupted send uncertain and retains accepted mail and failures without replay", async (t) => {
  const f = await setup(false, false);
  t.after(f.close);
  const config = { ...f.config, apiKey: token() };
  const first = await buildApp(config);
  const records = new Operations(first.lib);
  const sent = records.create("send_to_kindle", "fixture").public;
  const lost = records.create("send_to_kindle", "fixture").public;
  for (const job of [sent, lost]) {
    job.status = "delivering";
    records.save({ public: job, exclude: [] });
    first.lib.db
      .prepare("INSERT INTO attempts VALUES(?,?,?,?)")
      .run(
        job.job_id,
        "fixture",
        job === sent ? "accepted" : "submitting",
        Date.now(),
      );
  }
  const failed = records.create("acquire", "offer-fixture");
  records.fail(failed, "failed", "Download failed", "edition1", "edition2");
  await first.app.close();
  const second = await buildApp(config);
  t.after(() => second.app.close());
  const get = async (id: string) =>
    responses.JobStatus.parse(
      (
        await second.app.inject({
          url: "/api/v1/jobs/" + id,
          headers: { authorization: "Bearer " + config.apiKey },
        })
      ).json(),
    );
  assert.equal((await get(sent.job_id)).status, "completed");
  assert.equal((await get(lost.job_id)).error?.code, "delivery_unknown");
  assert.equal(
    (await get(failed.public.job_id)).error?.next_recommended_edition_id,
    "edition2",
  );
  assert.equal(
    second.lib.db.prepare("SELECT count(*) n FROM attempts").get()?.n,
    2,
  );
});
test("Core health returns a sanitized 503 if the application database cannot be read", async (t) => {
  const f = await setup(false, false);
  t.after(f.close);
  const { app, lib } = await buildApp(f.config);
  t.after(() => app.close());
  assert.equal((await app.inject("/api/health")).json().status, "degraded");
  lib.db.exec("ALTER TABLE kv RENAME TO unavailable_for_test");
  const response = await app.inject("/api/health");
  assert.equal(response.statusCode, 503);
  assert.equal(response.json().reason, "core_unavailable");
  assert.equal(Object.keys(response.json().integrations).length, 4);
  assert(!response.body.includes("unavailable_for_test"));
});
