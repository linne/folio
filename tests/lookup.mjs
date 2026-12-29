import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { buildApp } from "../server/app.ts";
import { setup } from "./support.ts";

for (const engine of [chromium, webkit]) {
  const f = await setup();
  f.config.apiShKey = "fixture-key-never-sent";
  const { app, lib } = await buildApp(f.config);
  const url = f.config.origin;
  let blockDetail;
  app.addHook("onRequest", async (request) => {
    if (
      blockDetail &&
      request.method === "GET" &&
      /^\/api\/books\/[\w-]+$/.test(request.url)
    )
      await blockDetail;
  });
  await app.listen({ port: Number(new URL(url).port), host: "127.0.0.1" });
  const browser = await engine.launch();
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (input, init) => {
    if (!String(input).startsWith("https://api.api.sh/"))
      return original(input, init);
    calls++;
    assert.equal(new URL(input).searchParams.get("url"), "9000000000000002");
    return Response.json({
      legacy_id: calls === 1 ? "1" : "9000000000000002",
      isbn: "9780000000026",
      rating: 4.7,
      rating_count: 167,
      fetched_at: "2026-01-04T12:00:00Z",
    });
  };
  try {
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
      reducedMotion: "reduce",
    });
    page.setDefaultTimeout(7500);
    const issues = [];
    page.on("request", (r) => {
      if (
        !r.url().startsWith(url + "/") ||
        r.postData()?.includes(f.config.apiShKey)
      )
        issues.push("unexpected request");
    });
    page.on("pageerror", (e) => issues.push(e.message));
    const role = (name) => page.getByRole("button", { name, exact: true });
    const book = page.locator(".library .grid .card").nth(1);
    const shot = async (name) => {
      if (engine === chromium)
        await page.screenshot({
          path: "test-results/screenshots/apish-" + name + ".png",
        });
    };
    await page.goto(url);
    await page.getByLabel("Owner key").fill(f.config.owner);
    await role("Unlock").click();
    await role("Connect").click();
    await page.locator(".library .grid .card").nth(11).waitFor();
    await book.click();
    await role("Get rating via API.SH").click();
    await role("Check and save rating").waitFor();
    await shot("confirm");
    await role("Close").click();
    assert.equal(calls, 0);
    await role("Get rating via API.SH").click();
    await role("Check and save rating").click();
    await page.getByText(/verify this edition/).waitFor();
    assert.equal(lib.status().lookupCount, 0);
    // Hold the background detail refresh. A successful lookup must update
    // the source, count and rating atomically from the POST response.
    const gate = Promise.withResolvers();
    blockDetail = gate.promise;
    try {
      await role("Check and save rating").click();
      await page.getByText(/From API.SH/).waitFor();
      assert.match(await page.locator(".detail .stats").innerText(), /4\.70/);
      assert.match(await page.locator(".score").innerText(), /167 ratings/);
    } finally {
      gate.resolve();
      blockDetail = undefined;
    }
    await shot("result");
    await role("Back").click();
    await page.locator(".detail").waitFor({ state: "detached" });
    await book.locator(".rating").waitFor();
    assert.match(await book.innerText(), /4\.70/);
    const rank = role("Sort by Top rated");
    await role("Sort by Newest").click();
    await role("Top rated").click();
    const first = page.locator(".library .grid .card").first();
    const expectFirst = async (title) =>
      page.waitForFunction(
        (t) =>
          document.querySelector(".library .grid .cardname")?.textContent === t,
        title,
      );
    await expectFirst("Shape of Quiet");
    assert(await rank.isVisible());
    assert.equal(await page.locator(".library .card .rating").count(), 6);
    assert.match(await first.innerText(), /4\.70/);
    const values = await page
      .locator(".library .grid .card")
      .evaluateAll((books) =>
        books.map((book) =>
          Number(
            book.querySelector(".rating")?.innerText.match(/\d\.\d{2}/)?.[0] ??
              0,
          ),
        ),
      );
    assert.equal(values.length, 12);
    assert.deepEqual(values.slice(0, 2), [4.7, 4.38]);
    assert.deepEqual(
      values,
      [...values].sort((a, b) => b - a),
    );
    assert.equal(values[6], 0);
    await page.reload();
    await expectFirst("Shape of Quiet");
    assert(await rank.isVisible());
    for (const [width, height] of [
      [320, 568],
      [390, 844],
      [430, 932],
      [600, 844],
      [768, 1024],
      [1376, 844],
    ]) {
      await page.setViewportSize({ width, height });
      await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all(
          [...document.images]
            .slice(0, 6)
            .map((i) => i.decode().catch(() => {})),
        );
      });
      assert.equal(await rank.isVisible(), true);
      assert(
        await page
          .locator(".library.page")
          .evaluate((s) => s.scrollWidth <= s.clientWidth),
      );
      assert(
        await page
          .locator(".library .grid .card .rating")
          .first()
          .evaluate((e) => e.getBoundingClientRect().width > 0),
      );
      await shot("ranked-" + width);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await role("Search").click();
    const input = page.getByRole("searchbox");
    await input.fill("quiet");
    await page.locator(".result .rating").waitFor();
    assert.equal(await page.locator(".result").count(), 1);
    assert.match(await first.innerText(), /4\.70/);
    await shot("search");
    await role("Library").click();
    assert.equal(await page.locator(".library .card .rating").count(), 6);
    await first.click();
    await page.getByText(/From API.SH/).waitFor();
    await role("Back").click();
    await page.locator(".detail").waitFor({ state: "detached" });
    await expectFirst("Shape of Quiet");
    assert(await rank.isVisible());
    await rank.click();
    await role("Newest").click();
    await expectFirst("The Long Tide");
    await role("Settings").click();
    await role("Clear API.SH ratings (1)").click();
    await role("Confirm").click();
    await page.getByLabel("Import CSV").waitFor({ state: "attached" });
    await role("Close").click();
    await book.locator(".rating").waitFor({ state: "detached" });
    await book.click();
    await role("Get rating via API.SH").waitFor();
    assert.equal(lib.status().lookupCount, 0);
    assert.equal(calls, 2);
    assert.deepEqual(issues, []);
    console.log(
      engine.name(),
      "API.SH consent, mismatch, retry, saved score and deletion passed with fixture data",
    );
  } finally {
    globalThis.fetch = original;
    await browser.close();
    await app.close();
    f.close();
  }
}
