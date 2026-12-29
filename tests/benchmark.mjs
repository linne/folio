import { chromium } from "playwright";
import { buildApp } from "../server/app.ts";
import { setup } from "./support.ts";
import assert from "node:assert/strict";
import os from "node:os";
import fs from "node:fs";
const f = await setup(false, false),
  { app, lib } = await buildApp(f.config);
const browser = await chromium.launch();
try {
  const url = f.config.origin;
  await app.listen({ host: "127.0.0.1", port: Number(new URL(url).port) });
  await lib.connect({ url: f.config.pin });
  await lib.job;
  const source = lib.connection.source;
  const records = Array.from({ length: 5000 }, (_, i) => ({
    id: String(i),
    title:
      i === 0
        ? "A longer title that fills the available space and continues on a second line without hiding the book’s authors"
        : "Volume " + String(i + 1).padStart(5, "0"),
    authors: ["Tomás Oren", "Ines Vale", "Ada Wren"],
    formats: [],
    summary: "Sample",
    keys: {},
  }));
  lib.transaction(() =>
    lib.replace(records, {}, lib.imported, Date.now(), source),
  );
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    reducedMotion: "reduce",
  });
  await context.request.post(url + "/api/session", {
    headers: { origin: url },
    data: { key: f.config.owner },
  });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: 50,
    downloadThroughput: -1,
    uploadThroughput: -1,
  });
  await page.goto(url);
  await page.locator(".library .grid .card").first().waitFor();
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  const warm = [],
    search = [];
  for (let i = 0; i < 20; i++) {
    await page.reload();
    await page.locator(".library .grid .card").first().waitFor();
    warm.push(
      await page.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() =>
              requestAnimationFrame(() => resolve(performance.now())),
            ),
          ),
      ),
    );
  }
  await page.getByRole("button", { name: "All (5000)" }).waitFor();
  await page.getByRole("button", { name: "Search", exact: true }).click();
  const queries = [
    "tomas",
    "volume 05000",
    "0002",
    "missing",
    "ines",
    "volume 04",
    "ada wren",
    "00123",
    "00012",
    "volum",
  ];
  for (let i = 0; i < 30; i++) {
    const q = queries[i % queries.length];
    const value = await page.evaluate(
      (query) =>
        new Promise((resolve) => {
          const input = document.querySelector("input[type=search]"),
            start = performance.now();
          const events = new MutationObserver(() => {
            if (document.querySelector(".result,.results .empty")) {
              events.disconnect();
              requestAnimationFrame(() =>
                requestAnimationFrame(() => resolve(performance.now() - start)),
              );
            }
          });
          events.observe(document.querySelector(".page.search"), {
            childList: true,
            subtree: true,
            characterData: true,
          });
          Object.getOwnPropertyDescriptor(
            HTMLInputElement.prototype,
            "value",
          ).set.call(input, query);
          input.dispatchEvent(new Event("input", { bubbles: true }));
        }),
      q,
    );
    search.push(value);
    if (q === "volume 05000")
      assert.equal(
        await page.locator(".result strong").first().innerText(),
        "Volume 05000",
      );
  }
  const p95 = (arr) =>
    Math.round(
      [...arr].sort((a, b) => a - b)[Math.ceil(arr.length * 0.95) - 1],
    );
  const metrics = {
    browser: browser.version(),
    machine: os.cpus()[0].model,
    books: 5000,
    latency: 50,
    visits: warm.length,
    queries: search.length,
    warmP95: p95(warm),
    searchP95: p95(search),
  };
  console.log(metrics);
  fs.mkdirSync("test-results", { recursive: true });
  fs.writeFileSync(
    "test-results/benchmark.json",
    JSON.stringify(metrics, null, 2),
  );
  await page.getByRole("button", { name: "Library", exact: true }).click();
  await page.locator(".library .grid .cardname").first().waitFor();
  await page.evaluate(() => (document.documentElement.style.fontSize = "200%"));
  await page.evaluate(
    () => new Promise((r) => requestAnimationFrame(() => r())),
  );
  await page.screenshot({ path: "test-results/large-shelf.png" });
  assert(
    await page
      .locator(".library.page")
      .evaluate((s) => s.scrollWidth <= s.clientWidth),
  );
  assert((await page.locator(".no-cover").count()) > 0);
  await page.locator(".library .grid .card").first().click();
  await page.locator(".detail h1").waitFor();
  await page.locator(".real-score").waitFor();
  await page.evaluate(
    async () =>
      await Promise.all(
        document
          .getAnimations()
          .filter((a) => a.effect?.getTiming().iterations === 1)
          .map((a) => a.finished.catch(() => {})),
      ),
  );
  const outside = await page.locator(".detail").evaluate((d) => {
    if (d.scrollWidth <= d.clientWidth) return [];
    return [...d.querySelectorAll("*")]
      .filter(
        (el) =>
          !el.closest(".rail") &&
          el.getBoundingClientRect().right >
            d.getBoundingClientRect().right + 1,
      )
      .map((el) => [el.className, el.clientWidth])
      .slice(0, 6);
  });
  if (outside.length) console.log("Detail overflow", outside);
  await page.screenshot({ path: "test-results/large-text.png" });
  assert.equal(
    await page
      .locator(".detail")
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
    true,
  );
  assert(metrics.warmP95 < 1000 && metrics.searchP95 < 200);
} finally {
  await browser.close();
  await app.close();
  f.close();
}
