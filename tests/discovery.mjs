import { chromium, webkit } from "playwright";
import { AxeBuilder } from "@axe-core/playwright";
import assert from "node:assert/strict";
import { integrated } from "./mock-relay.ts";
for (const engine of [chromium, webkit]) {
  const browser = await engine.launch(),
    errors = [];
  try {
    for (const [width, height] of [
      [390, 844],
      [320, 568],
      [430, 932],
      [768, 1024],
      [1376, 844],
    ]) {
      const { f, app, sim, close } = await integrated();
      const context = await browser.newContext({
        viewport: { width, height },
        reducedMotion: "reduce",
      });
      try {
        const url = f.config.origin;
        await app.listen({
          port: Number(new URL(url).port),
          host: "127.0.0.1",
        });
        const page = await context.newPage();
        page.on("request", (r) => {
          if (!r.url().startsWith(url + "/") || r.url().includes("/files/"))
            errors.push("external request or file");
        });
        page.on("pageerror", (e) => errors.push(e.message));
        page.setDefaultTimeout(7000);
        const role = (name) => page.getByRole("button", { name, exact: true });

        const shot = async (name) => {
          await page.evaluate(async () => {
            await document.fonts.ready;
            await Promise.all(
              [...document.images]
                .filter(
                  (i) =>
                    i.getBoundingClientRect().width &&
                    i.getBoundingClientRect().top < innerHeight,
                )
                .map((i) => i.decode().catch(() => {})),
            );
          });
          if (engine === chromium)
            await page.screenshot({
              path: "test-results/" + name + "-" + width + ".png",
            });
          const overflow = await page.evaluate(() =>
            [...document.querySelectorAll(".page,.detail,.discover,dialog")]
              .filter((e) => e.clientWidth && e.scrollWidth > e.clientWidth + 1)
              .map((e) => e.className),
          );
          assert.deepEqual(overflow, [], name);
          if (width === 390 && engine === chromium) {
            const report = await new AxeBuilder({ page })
              .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
              .analyze();
            for (const v of report.violations)
              errors.push([name, v.id, v.nodes[0].target]);
          }
        };
        await page.goto(url);
        await page.getByLabel("Owner key").fill(f.config.owner);
        await role("Unlock").click();
        const nav = async (name) =>
          name === "Library" && width >= 768
            ? page
                .locator(".sidebar button")
                .filter({ hasText: "All Books" })
                .click()
            : role(name).click();
        const filter = async (name) =>
          page
            .locator(width >= 768 ? ".sidebar" : ".library-filter")
            .getByRole("button", { name: new RegExp("^" + name) })
            .click();
        await page.locator(".library .grid .card").nth(11).waitFor();
        await page.locator(".grid .glyph").first().waitFor();
        await shot("library");
        await filter("Audiobooks");
        await page.waitForFunction(
          () => document.querySelectorAll(".grid .card").length === 2,
        );
        await shot("audio");
        await page
          .locator(".grid .card")
          .filter({ hasText: "Drift Atlas" })
          .first()
          .click();
        await page.getByText("Read by Noa Clarke").waitFor();
        assert.equal(await role("Send to Kindle").count(), 0);
        await role("Ebook").waitFor();
        await shot("recording");
        await role("Back").click();
        await page.locator(".detail").waitFor({ state: "detached" });
        await filter("Ebooks");
        await page.waitForFunction(
          () => document.querySelectorAll(".grid .card").length === 12,
        );
        await nav("Discover");
        await shot("discover-real");
        await role("Find a title or author").click();
        const field = page.getByRole("searchbox");
        await field.fill("Tide");
        await page.locator(".result.local").first().waitFor();
        assert(!sim.requests.includes("/search"));
        await role("Find more books").click();
        const more = page.locator(".result:not(.local) .hit");
        await more.nth(1).waitFor();
        assert.equal(await more.count(), 2);
        await shot("results");
        await more.first().click();
        await role("Get Book").waitFor();
        await role("Change edition (2)").click();
        await shot("edition");
        assert.equal(sim.submits, 0);
        await page.getByRole("radio").nth(1).check();
        await role("Download Selected Edition").click();
        await page.locator(".detail").waitFor({ state: "detached" });
        await page.waitForFunction(() =>
          document
            .querySelector(".activity-pill")
            ?.textContent.includes("Adding 2 books"),
        );
        await page.locator(".activity-pill:visible").click();
        await page.getByText("Waiting…", { exact: true }).first().waitFor();
        assert.equal(sim.submits, 1);
        assert.equal(sim.activity[0].format, "pdf");
        await shot("downloads");
        await role("Close").click();
        await nav("Library");
        await role("Settings").click();
        await page.getByText("Library & downloads").waitFor();
        await shot("settings");
        await page.getByLabel("Preferred language").selectOption("de");
        await page.waitForFunction(
          () => document.querySelector(".prefRow select").value === "de",
        );
        await role("Close").click();
        await nav("Search");
        assert.equal(await field.inputValue(), "Tide");
        await role("Clear search").click();
        assert.equal(sim.submits, 1);
        console.log(
          engine.name(),
          width,
          "library, audio detail, search, confirmation and settings",
        );
      } finally {
        await context.close();
        await close();
      }
    }
  } finally {
    await browser.close();
  }
  assert.deepEqual(errors, []);
}
