import { chromium, webkit } from "playwright";
import { preview } from "../scripts/static.mjs";
import { instrument } from "./demo-utils.mjs";
import fs from "node:fs";
import assert from "node:assert/strict";
const live = process.argv[2]?.startsWith("https://")
  ? process.argv[2]
  : undefined;
if (live) assert.match(live, /^https:\/\/folio-[a-z0-9-]+\.vercel\.app$/);
const { app, url } = live ? { url: live } : await preview(0);
const samples = JSON.parse(fs.readFileSync("demo-data/catalog.json")).books;
async function flow(engine) {
  const browser = await engine.launch();
  try {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      reducedMotion: "reduce",
      acceptDownloads: true,
    });
    const page = await context.newPage();
    const { btn, sort, shot, finish, library, issues } = await instrument(
      page,
      url,
      { capture: engine === chromium, live: !!live },
    );
    const card = (n) =>
      page.locator(".grid .card").filter({ hasText: n }).first();
    const close = async () => {
      await page.keyboard.press("Escape");
      await page.locator("dialog").waitFor({ state: "detached" });
    };
    const back = async () => {
      await btn("Back").click();
      await page.locator(".detail").waitFor({ state: "detached" });
    };
    const pill = page.locator(".activity-pill:visible");
    const toast = page.locator(".completion:visible");
    const query = page.getByRole("searchbox");
    async function find(value) {
      await btn("Search").click();
      await query.fill(value);
      await page.locator(".hit").filter({ hasText: value }).first().waitFor();
    }
    async function ready(title) {
      await toast.filter({ hasText: title }).waitFor({ timeout: 13000 });
    }
    async function fresh() {
      await page.goto("about:blank");
      await page.goto(url);
      await card("The Long Tide").waitFor();
    }
    async function sample(b) {
      await btn("More options").click();
      for (const f of b.formats) {
        if (b.formats.length > 1) await btn(f.format.toUpperCase()).click();
        const link = page.getByRole("link", {
          name: "Download sample " + f.format.toUpperCase(),
        });
        const [dl] = await Promise.all([
          page.waitForEvent("download"),
          link.click(),
        ]);
        assert.equal(dl.suggestedFilename(), f.file.split("/")[1]);
        assert.deepEqual(
          fs.readFileSync(await dl.path()),
          fs.readFileSync("demo-data/" + f.file),
        );
      }
      await close();
    }
    await fresh();
    await find("The Long Tide");
    await page.getByRole("heading", { name: /In Your Library/ }).waitFor();
    const owned = page.locator(".result.local");
    assert.match(
      await owned.locator(".solid-format").innerText(),
      /EPUB.*PDF/i,
    );
    await owned.locator(".hit").click();
    await page
      .locator(".detail")
      .getByRole("button", { name: "Send to Kindle", exact: true })
      .click();
    await pill.filter({ hasText: "Sending to Kindle" }).waitFor();
    await ready("The Long Tide sent to Kindle");
    await btn("Dismiss notification").click();
    await fresh();
    await sort();
    await btn("Top rated").click();
    await page.reload();
    await page.getByRole("button", { name: "Sort by Top rated" }).waitFor();
    assert.match(
      await page.locator(".grid .card").first().innerText(),
      /Far Bearings/,
    );
    await find("Drift Atlas");
    await page.getByRole("heading", { name: "In Your Library (0)" }).waitFor();
    assert.equal(await page.locator(".result.local").count(), 0);
    assert.equal(await page.getByText(/Available to Get/).count(), 1);
    await page.locator(".hit").first().click();
    await page
      .getByText(/Recommended/)
      .first()
      .waitFor();
    await btn("Change edition (3 available)").click();
    assert.match(
      await page.locator(".editions label").first().innerText(),
      /EPUB/,
    );
    assert.equal(await page.getByRole("radio").count(), 3);
    assert(await page.getByRole("radio").first().isChecked());
    await page.locator("summary").click();
    await page.getByText(/\.epub · Fictional/).waitFor();
    await close();
    assert(
      await btn("Change edition (3 available)").evaluate(
        (b) => b === document.activeElement,
      ),
    );
    await btn("Add to Library").click();
    await pill.waitFor();
    await library();
    await pill.getByText("Downloading Drift Atlas").waitFor();
    await page.waitForFunction(() =>
      [...document.querySelectorAll(".activity-pill")].some((b) =>
        b.textContent.match(/[3-9][0-9]%/),
      ),
    );
    await shot("progress");
    await pill.click();
    await shot("in-progress");
    await close();
    await pill.filter({ hasText: "Adding to Library" }).waitFor();
    await ready("Drift Atlas is ready");
    await card("Drift Atlas").waitFor();
    assert.equal(await page.locator(".grid .card").count(), 11);
    await btn("Sort by Top rated").waitFor();
    await shot("arrival", true);
    await toast.getByText("Open", { exact: true }).click();
    await btn("Send to Kindle").waitFor();
    await sample(samples[6]);
    await back();
    await card("The Long Tide").click();
    await btn("Send to Kindle").click();
    await pill.filter({ hasText: "Sending to Kindle" }).waitFor();
    await ready("The Long Tide sent to Kindle");
    await btn("Dismiss notification").click();
    await sample(samples[0]);
    await btn("Send to Kindle").click();
    await ready("The Long Tide sent to Kindle");
    await btn("Dismiss notification").click();
    await btn("Audiobook").click();
    await btn("Listen in Audiobookshelf").click();
    await page.getByText(/Audiobookshelf preview ·/).waitFor();
    await back();
    console.log(
      engine.name(),
      "sort, choosing editions, import, work grouping, file options and previews passed",
    );
    await fresh();
    await btn("Settings").click();
    const feedback = page.getByRole("link", {
      name: "Give feedback on GitHub",
    });
    assert.equal(
      await feedback.getAttribute("href"),
      "https://github.com/linne/folio/discussions",
    );
    assert.match((await feedback.getAttribute("rel")) || "", /noreferrer/);
    await page.getByLabel("Fail next download").check();
    await shot("settings", true);
    await btn("Done").click();
    await find("Drift Atlas");
    await btn("Get Drift Atlas ebook").click();
    await pill.getByText("Tap to fix").waitFor();
    await page.locator(".hit").first().click();
    await page
      .locator(".detail .recovery-panel")
      .getByText(/Next up.*Illustrated EPUB/)
      .waitFor();
    await page.locator(".detail .recovery-panel summary").click();
    await page.getByText(/DEMO_TIMEOUT/).waitFor();
    await back();
    await btn("Clear search").click();
    await page.reload();
    await pill.getByText("Tap to fix").waitFor();
    await pill.click();
    await btn("Try next best edition").waitFor();
    await btn("Choose edition manually").click();
    await page.getByText("Failed", { exact: true }).waitFor();
    assert(await page.getByRole("radio").last().isDisabled());
    await close();
    await pill.click();
    await shot("recover", true);
    await btn("Try next best edition").click();
    await pill.click();
    await page
      .locator(".task")
      .filter({ hasText: "Illustrated EPUB" })
      .waitFor();
    await close();
    await ready("Drift Atlas is ready");
    await btn("Dismiss notification").click();
    await btn("Audiobooks").click();
    await page
      .locator(".discover .card")
      .filter({ hasText: "A Minor Season" })
      .first()
      .click();
    assert.match(await page.locator(".reader").innerText(), /Read by/);
    await page.getByText("9h 18m", { exact: true }).first().waitFor();
    const rect = await page.locator(".hero-cover").boundingBox();
    assert(Math.abs(rect.width - rect.height) < 1);
    assert.equal(await btn("Send to Kindle").count(), 0);
    await btn("Add to Audiobookshelf").click();
    await ready("A Minor Season is ready");
    await toast.getByText("Listen", { exact: true }).click();
    await page.getByText(/Audiobookshelf preview ·/).waitFor();
    await library();
    await card("A Minor Season").click();
    await btn("Listen in Audiobookshelf").waitFor();
    assert.equal(await btn("Send to Kindle").count(), 0);
    console.log(
      engine.name(),
      "persistent failure, next edition, audiobook and Listen preview passed",
    );
    await fresh();
    await find("Drift Atlas");
    await page.locator(".hit").first().click();
    await btn("Get & Send to Kindle").click();
    await library();
    await pill.filter({ hasText: "Downloading Drift Atlas" }).waitFor();
    await pill.click();
    await page
      .locator(".task")
      .filter({ hasText: /Downloading/ })
      .waitFor();
    await close();
    await pill.filter({ hasText: "Adding to Library" }).waitFor();
    await pill
      .filter({ hasText: "Sending to Kindle" })
      .waitFor({ timeout: 9000 });
    await card("Drift Atlas").waitFor();
    await ready("Drift Atlas sent to Kindle");
    assert.match(await toast.innerText(), /preview only/i);
    await shot("sent");
    await fresh();
    await sort();
    await btn("Newest").click();
    await find("Drift Atlas");
    await btn("Get Drift Atlas ebook").click();
    await btn("Audiobooks").click();
    await btn("Get Drift Atlas audiobook").click();
    await btn("All").click();
    await pill.filter({ hasText: "Adding 2 books" }).waitFor();
    await pill.click();
    await btn("Cancel Drift Atlas").last().click();
    assert.equal(await page.locator(".task").count(), 1);
    await close();
    await pill.click();
    await btn("Cancel Drift Atlas").click();
    await close();
    await query.fill("tomas");
    await page.locator(".local").filter({ hasText: "Far Bearings" }).waitFor();
    await query.fill("The Long Tide");
    await page.locator(".local").filter({ hasText: "The Long Tide" }).waitFor();
    await page.waitForTimeout(350);
    assert.equal(await page.locator(".hit").count(), 1);
    await page.locator(".hit").click();
    await btn("Favourite").click();
    await btn("Want to Read").click();
    await back();
    await library();
    await btn("Want to Read").click();
    assert.equal(await page.locator(".grid .card").count(), 1);
    await btn("Favourites").click();
    assert.equal(await page.locator(".grid .card").count(), 1);
    await fresh();
    await btn("Settings").click();
    await btn("Dark").click();
    await btn("Done").click();
    await page.reload();
    await page.locator("html[data-theme=dark]").waitFor({ state: "attached" });
    await btn("Settings").click();
    await btn("Light").click();
    await btn("Done").click();
    await sort();
    await btn("List").click();
    await page.locator(".grid.list").waitFor();
    await sort();
    await btn("Large").click();
    await page.locator(".grid.large").waitFor();
    await sort();
    await btn("Standard").click();
    await page.setViewportSize({ width: 1376, height: 844 });
    await page.locator(".sidebar .trigger").focus();
    await page.keyboard.press("Meta+k");
    await query.waitFor();
    assert(await query.evaluate((b) => b === document.activeElement));
    await query.fill("Drift");
    await page.locator(".hit").first().click();
    await page.keyboard.press("Escape");
    await page.locator(".detail").waitFor({ state: "detached" });
    await page.keyboard.press("Escape");
    await page.locator(".grid").waitFor();
    await page.waitForFunction(() =>
      document.activeElement?.matches(".trigger"),
    );
    await page.goto(url + "/#/find");
    await page.locator(".discover .card").first().waitFor();
    await page.goto(url + "/#/book/sample-07");
    await btn("Change edition (3 available)").click();
    await page.getByRole("radio").last().check();
    await btn("Download Selected Edition").click();
    await pill.click();
    await page.locator(".task").filter({ hasText: "PDF" }).waitFor();
    await close();
    console.log(
      engine.name(),
      "automatic Kindle preview, simultaneous jobs, cancel, favourites, settings, density, shortcut and override passed",
    );
    if (!live) {
      for (const b of samples.filter(
        (x) => !["sample-01", "sample-07"].includes(x.id),
      )) {
        await page.goto(url + "/#/book/" + b.id);
        await page.locator(".detail h1").filter({ hasText: b.title }).waitFor();
        if (!(await btn("Send to Kindle").isVisible())) {
          await btn("Add to Library").click();
          await ready(b.title + " is ready");
          await toast.getByText("Open", { exact: true }).click();
        }
        await sample(b);
      }
      await page.goto(url + "/#/book/no-book");
      await page.getByText("Book unavailable").waitFor();
      console.log(
        engine.name(),
        "13 fictional file downloads checked byte for byte",
      );
    }
    if (issues.length) console.log(issues.slice(0, 3));
    finish();
  } finally {
    await browser.close();
  }
}
try {
  if (live) await flow(chromium);
  else await Promise.all([flow(chromium), flow(webkit)]);
} finally {
  await app?.close();
}
