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
  await page.locator(".book").first().waitFor();
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  const warm = [],
    search = [];
  for (let i = 0; i < 20; i++) {
    await page.reload();
    await page.locator(".book").first().waitFor();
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
            if (
              document.querySelector(".books")?.getAttribute("aria-busy") ===
              "false"
            ) {
              events.disconnect();
              requestAnimationFrame(() =>
                requestAnimationFrame(() => resolve(performance.now() - start)),
              );
            }
          });
          events.observe(document.querySelector(".books"), {
            attributes: true,
            attributeFilter: ["aria-busy"],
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
        await page.locator(".book strong").first().innerText(),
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
  await page.getByRole("searchbox").fill("");
  await page.waitForFunction(
    () =>
      document.querySelector(".books").getAttribute("aria-busy") === "false",
  );
  await page.waitForFunction(() =>
    document
      .querySelector(".book strong")
      ?.textContent?.startsWith("A longer title"),
  );
  await page.evaluate(() => (document.documentElement.style.fontSize = "200%"));
  await page.waitForFunction(() =>
    document.documentElement.classList.contains("large"),
  );
  await page.screenshot({ path: "test-results/large-shelf.png" });
  assert(
    await page
      .locator(".shelf")
      .evaluate((s) => s.scrollWidth <= s.clientWidth),
  );
  assert((await page.locator(".paper").count()) > 0);
  await page.locator(".book").first().click();
  await page.locator(".info h1").waitFor();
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
