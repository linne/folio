import { chromium, webkit } from "playwright";
import { AxeBuilder } from "@axe-core/playwright";
import { buildApp } from "../server/app.ts";
import { setup } from "./support.ts";
import fs from "node:fs";
import assert from "node:assert/strict";

async function check(engine) {
  const f = await setup(),
    { app, lib } = await buildApp(f.config);
  const url = f.config.origin;
  // The test server alone supplies a second worker to exercise the waiting lifecycle.
  app.get("/next-test-worker.js", async (_req, res) =>
    res
      .type("application/javascript")
      .send(
        fs
          .readFileSync("dist/private/sw.js", "utf8")
          .replace("folio-shell-", "folio-shell-next-"),
      ),
  );
  await app.listen({ port: Number(new URL(url).port), host: "127.0.0.1" });
  const browser = await engine.launch();
  try {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    const logs = [],
      files = [];
    page.on("pageerror", (e) => logs.push(e.message));
    page.on("request", (r) => {
      if (!r.url().startsWith(url + "/"))
        logs.push("unexpected external request");
      if (r.url().includes("/files/")) files.push(r.url());
      if (r.postData()?.includes("fictional review"))
        logs.push("review left browser");
    });
    page.setDefaultTimeout(7000);
    const role = (name) => page.getByRole("button", { name, exact: true });
    const shot = async (name) => {
      await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all(
          [...document.images]
            .filter(
              (i) =>
                i.getBoundingClientRect().top < innerHeight &&
                i.getBoundingClientRect().height,
            )
            .map((i) => i.decode().catch(() => {})),
        );
      });
      if (engine === chromium)
        await page.screenshot({
          path: "test-results/verified/" + name + ".png",
        });
    };
    const unlock = async (p) => {
      await p.getByLabel("Owner key").fill(f.config.owner);
      await p.getByRole("button", { name: "Unlock" }).click();
    };
    await page.goto(url);
    await unlock(page);
    await role("Connect").click();
    await page.locator(".library .grid .card").nth(11).waitFor();
    console.log(engine.name(), "private connect");
    await role("Settings").click();
    await page
      .getByLabel("Import CSV")
      .setInputFiles("fixtures/ratings/goodreads.csv");
    await role("Import 4 ratings").waitFor();
    await shot("import");
    await role("Import 4 ratings").click();
    await role("Clear 4 imported ratings").waitFor();
    await role("Close").click();
    await page.waitForFunction(
      () =>
        document.querySelectorAll(".library .grid .card .rating").length === 9,
    );
    await shot("private-shelf");
    await page.locator(".library .grid .card").first().click();
    await role("Send to Kindle").waitFor();
    await shot("private-book");
    assert.equal(files.length, 0);
    const deep = page.url();
    assert.match(deep, /#\/book\/[0-9a-f]{32}$/);
    if (engine === chromium) {
      const axe = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze();
      console.log(
        "private detail axe",
        axe.violations.map((v) => v.id),
      );
    }
    await page.evaluate(() => {
      window.shares = [];
      Object.defineProperty(navigator, "canShare", {
        configurable: true,
        value: ({ files }) => files[0] instanceof File,
      });
      Object.defineProperty(navigator, "share", {
        configurable: true,
        value: async ({ files }) => {
          const file = files[0];
          window.shares.push([
            file.name,
            file.type,
            [...new Uint8Array(await file.arrayBuffer())],
          ]);
          if (window.shares.length === 1)
            throw new DOMException("Cancelled", "AbortError");
          throw new Error("Share rejected");
        },
      });
    });
    await role("Send to Kindle").click();
    await role("Share file").waitFor();
    await shot("share");
    if (engine === chromium) {
      await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
        await navigator.serviceWorker.register("/next-test-worker.js", {
          scope: "/",
        });
      });
      await page.waitForFunction(
        async () =>
          (await navigator.serviceWorker.getRegistration())?.waiting?.state ===
          "installed",
      );
      assert.equal(
        await page.evaluate(
          () => new URL(navigator.serviceWorker.controller.scriptURL).pathname,
        ),
        "/sw.js",
      );
      assert(await role("Share file").isVisible());
    }
    await role("Share file").click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await role("More options").click();
    await role("PDF").click();
    await role("Close").click();
    await role("Send to Kindle").click();
    const savedIssue = page.waitForResponse(
      (r) => r.url().endsWith("/api/delivery-issues") && r.status() === 200,
    );
    await role("Share file").click();
    await savedIssue;
    await page.getByRole("link", { name: "Open Send to Kindle" }).waitFor();
    await role("Close").click();
    const shares = await page.evaluate(() => window.shares);
    assert.equal(shares.length, 2);
    for (const [i, [name, mime, bytes]] of shares.entries()) {
      assert.equal(mime, i ? "application/pdf" : "application/epub+zip");
      assert.equal(name, "book-01." + (i ? "pdf" : "epub"));
      assert.deepEqual(
        Buffer.from(bytes),
        fs.readFileSync("fixtures/files/" + name),
      );
    }
    await page.evaluate(() =>
      Object.defineProperty(navigator, "share", { value: undefined }),
    );
    await page
      .locator(".activity-pill:visible")
      .filter({ hasText: "Sharing failed" })
      .waitFor();
    const restored = await context.newPage();
    await restored.goto(deep);
    await restored
      .locator(".activity-pill:visible")
      .filter({ hasText: "Sharing failed" })
      .waitFor({ timeout: 7000 });
    await restored
      .getByRole("button", { name: "Retry Send" })
      .waitFor({ timeout: 7000 });
    await restored.close();
    await role("Retry Send").click();
    await page.getByRole("link", { name: "Open Send to Kindle" }).waitFor();
    assert.equal(files.length, 2);
    await role("Close").click();
    await role("Dismiss").click();
    f.scenario("file-html");
    await role("More options").click();
    await role("Download PDF").click();
    await role("Retry download").waitFor();
    f.scenario("ok");
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      role("Retry download").click(),
    ]);
    assert.deepEqual(
      fs.readFileSync(await download.path()),
      fs.readFileSync("fixtures/files/book-01.pdf"),
    );
    await role("Close").click();
    await role("Back").click();
    if (engine === chromium) {
      await role("Settings").click();
      await role("Update Folio").click();
      await page.waitForEvent("load", { timeout: 3000 }).catch(() => {});
      await page.locator(".library .grid .card").nth(11).waitFor();
      assert.equal(files.length, 4);
    }
    await role("Search").click();
    await page.getByRole("searchbox").fill("ferries");
    await page.waitForFunction(
      () => document.querySelectorAll(".result .hit").length === 1,
    );
    await page.locator(".result .hit").click();
    await page.locator(".detail h1").waitFor();
    await page.setViewportSize({ width: 844, height: 390 });
    await page.goBack();
    await page.locator(".detail").waitFor({ state: "detached" });
    assert.equal(await page.getByRole("searchbox").inputValue(), "ferries");
    await page.getByRole("searchbox").fill("");
    await page.setViewportSize({ width: 390, height: 844 });
    await role("Library").click();
    await page.locator(".library .grid .card").nth(11).waitFor();
    const shelf = page.locator(".page.library");
    await shelf.evaluate((el) => (el.scrollTop = 275));
    await page.locator(".library .grid .card").nth(6).click();
    const position = await shelf.evaluate((el) => el.scrollTop);
    assert(position > 100);
    await role("Back").click();
    await page.locator(".detail").waitFor({ state: "detached" });
    assert(
      Math.abs((await shelf.evaluate((el) => el.scrollTop)) - position) < 10,
    );
    f.scenario("broken");
    await page.locator(".library.page").evaluate((el) => (el.scrollTop = 0));
    await role("Settings").click();
    await page.getByRole("dialog").getByText("Refresh").click();
    await page.getByText(/Showing saved library/).waitFor();
    await shot("saved");
    f.scenario("ok");
    await role("Retry").click();
    await page.getByText(/Showing saved library/).waitFor({ state: "hidden" });
    console.log(
      engine.name(),
      "sharing, cancellation, rejection, downloads and recovery",
    );
    const fresh = await browser.newContext({
        viewport: { width: 390, height: 844 },
      }),
      other = await fresh.newPage();
    await other.goto(deep);
    await unlock(other);
    await other
      .getByRole("heading", { name: "The Long Tide" })
      .waitFor({ timeout: 5000 });
    await fresh.close();
    await page.evaluate(
      async () => await navigator.serviceWorker.ready.then(() => true),
    );
    const keys = await page.evaluate(async () => {
      const cache = await caches.open((await caches.keys())[0]);
      return (await cache.keys()).map((r) => new URL(r.url).pathname);
    });
    assert(
      keys.length > 4 &&
        keys.every((k) =>
          /^\/(?:assets\/.+\.(js|css|woff2)|offline\.(html|css)|[^/]+\.png)$/.test(
            k,
          ),
        ),
    );
    if (engine === chromium) {
      await context.setOffline(true);
      await page.reload();
      await page.getByText("Can’t reach Folio.").waitFor();
      assert(!(await page.locator(".library .grid .card").count()));
      await context.setOffline(false);
      await page.getByText("Retry").click();
      await page.locator(".library .grid .card").nth(11).waitFor();
    }
    await page.locator(".library .grid .card").first().click();
    await page.locator(".detail h1").waitFor();
    lib.db.exec("UPDATE sessions SET expires=0");
    await page.reload();
    await page.getByLabel("Owner key").waitFor();
    await unlock(page);
    await role("Back").click();
    await page.locator(".detail").waitFor({ state: "detached" });
    await role("Settings").click();
    await role("Sign out").click();
    await page.getByLabel("Owner key").waitFor();
    await page.goto(deep);
    await page.getByLabel("Owner key").waitFor();
    assert.equal(await page.locator(".library .grid .card").count(), 0);
    assert.deepEqual(logs, []);
    console.log(
      engine.name(),
      "deep link, cache allowlist, expiry and logout passed",
    );
  } finally {
    await browser.close();
    await app.close();
    f.close();
  }
}
await check(chromium);
await check(webkit);
