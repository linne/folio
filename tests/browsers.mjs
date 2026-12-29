import { chromium, webkit } from "playwright";
import { preview } from "../scripts/static.mjs";
import assert from "node:assert/strict";
import { devices, instrument } from "./demo-utils.mjs";
const { app, url } = await preview(0);
async function verify(engine) {
  const browser = await engine.launch();
  try {
    const context = await browser.newContext({ reducedMotion: "reduce" });
    const page = await context.newPage();
    const { btn, sort, shot, finish, issues } = await instrument(page, url, {
      capture: engine === chromium,
    });
    for (const theme of ["light", "dark"])
      for (const [width, height] of devices) {
        const desktop = width >= 768,
          inspect = width === 390;
        const snap = (n) => shot(n + "-" + theme + "-" + width, inspect);
        await page.setViewportSize({ width, height });
        await page.emulateMedia({ colorScheme: theme });
        const r = await page.goto(url);
        assert.match(
          r.headers()["content-security-policy"],
          /form-action 'none'/,
        );
        await page.locator(".grid .card").nth(9).waitFor();
        assert.equal(await page.locator(".grid .card").count(), 10);
        assert.equal(await page.locator(".grid .rating").count(), 8);
        assert.equal(await page.locator(".sidebar").isVisible(), desktop);
        assert.equal(await page.locator(".tabbar").isVisible(), !desktop);
        await snap("shelf");
        await btn("Settings").click();
        await snap("settings");
        await btn("Close").click();
        await sort();
        await btn("Top rated").click();
        assert.equal(await page.locator(".grid .rating").count(), 8);
        assert.match(
          await page.locator(".grid .card").first().innerText(),
          /Far Bearings/,
        );
        await snap("top");
        await sort();
        await btn("Newest").click();
        await page.locator(".grid .card").first().click();
        await btn("Send to Kindle").waitFor();
        if (width >= 1024)
          assert.equal(
            (await page.locator(".detail").boundingBox()).width,
            460,
          );
        await snap("owned");
        await btn("More options").click();
        await snap("formats");
        await page.keyboard.press("Escape");
        await page.locator("dialog").waitFor({ state: "detached" });
        await page.keyboard.press("Escape");
        await page.locator(".detail").waitFor({ state: "detached" });
        await btn("Search").click();
        await snap("discover");
        await btn("Audiobooks").click();
        await snap("listen");
        await page
          .locator(".discover .card")
          .filter({ hasText: "A Minor Season" })
          .first()
          .click();
        await btn("Add to Audiobookshelf").waitFor();
        await snap("recording");
        await btn("Back").click();
        await page.locator(".detail").waitFor({ state: "detached" });
        await btn("All").click();
        await page.getByRole("searchbox").fill("drift atlas");
        await page.locator(".result").first().waitFor();
        await snap("search");
        await page.locator(".hit").first().click();
        await btn("Add to Library").waitFor();
        await snap("book");
        assert(
          await page.locator(".detail .synopsis").evaluate((el) => {
            const rect = el.getBoundingClientRect();
            const y = rect.top + 5;
            return (
              y > innerHeight - 60 ||
              !!document.elementFromPoint(rect.x + 10, y)?.closest(".detail")
            );
          }),
          "Search bar covers detail content",
        );
        await btn("Change edition (3 available)").click();
        await snap("choose");
        await btn("Download Selected Edition").click();
        await page.locator(".activity-pill:visible").waitFor();
        await snap("working");
        await page.locator(".activity-pill:visible").click();
        await snap("queue");
        await btn("Close").click();
        await page.locator(".activity-pill:visible").waitFor();
        console.log(
          engine.name(),
          theme,
          width,
          "layout checks",
          issues.length,
          "issues",
        );
        if (issues.length) console.log(JSON.stringify(issues.slice(-2)));
      }
    finish();
  } finally {
    await browser.close();
  }
}
try {
  await verify(chromium);
  await verify(webkit);
} finally {
  await app.close();
}
if (!process.argv.includes("--demo")) {
  await import("./private.mjs");
  await import("./benchmark.mjs");
  await import("./login.mjs");
}
