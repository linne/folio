import { chromium, webkit } from "playwright";
import { preview } from "../scripts/static.mjs";
import fs from "node:fs";
import assert from "node:assert/strict";
import { AxeBuilder } from "@axe-core/playwright";
const shots = "test-results/screenshots/";
const { app, url } = await preview(0);
const files = JSON.parse(fs.readFileSync("dist/audit.json")).files;
async function exercise(engine) {
  const browser = await engine.launch();
  try {
    console.log(engine.name(), browser.version());
    const context = await browser.newContext({
      reducedMotion: "reduce",
      acceptDownloads: true,
    });
    const page = await context.newPage(),
      issues = [];
    page.setDefaultTimeout(5000);
    page.on("pageerror", (e) => issues.push(e.message));
    page.on("console", (c) => {
      if (c.type() === "error") console.warn(c.text().slice(0, 180));
    });
    page.on("request", (r) => {
      const u = new URL(r.url());
      if (
        u.origin !== url ||
        u.search ||
        !["GET", "HEAD"].includes(r.method()) ||
        !(u.pathname === "/" || files[u.pathname.slice(1)])
      )
        issues.push(r.url());
    });
    const role = (name) => page.getByRole("button", { name, exact: true });
    const input = page.getByRole("searchbox");
    async function shot(name) {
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
      assert.equal(
        await page
          .locator(".shelf:visible,.detail:visible")
          .first()
          .evaluate((el) => el.scrollWidth <= el.clientWidth),
        true,
        name,
      );
      if (engine === chromium)
        await page.screenshot({ path: shots + name + ".png" });
    }
    for (const [width, height] of [
      [390, 844],
      [320, 568],
      [430, 932],
      [768, 1024],
      [1376, 844],
    ]) {
      await page.setViewportSize({ width, height });
      const response = await page.goto(url);
      assert(
        response
          .headers()
          ["content-security-policy"].includes("form-action 'none'"),
      );
      await page.locator(".book").nth(11).waitFor();
      assert.equal(await page.locator(".book .rating").count(), 9);
      await shot("shelf-" + width);
      await page.locator(".book").first().click();
      await role("Preview Send to Kindle").waitFor();
      await shot("book-" + width);
      await role("PDF").click();
      await role("Preview Send to Kindle").click();
      await page.getByText("Demo only. Nothing will be sent.").waitFor();
      if (width === 390) await shot("preview");
      await role("Close preview").click();
      await role("Back to library").click();
      await input.fill("the");
      await page.waitForFunction(
        () => document.querySelectorAll(".book").length === 3,
      );
      if (width === 390) await shot("search");
      await input.fill("tomas");
      await page.waitForFunction(
        () => document.querySelectorAll(".book").length === 1,
      );
      assert.match(
        await page.locator(".book").first().innerText(),
        /Far Bearings/,
      );
      await input.fill("ferries");
      await page.getByText("Night Ferries", { exact: true }).first().waitFor();
      await input.fill("xxxxx");
      await page.getByText(/No books found/).waitFor();
      await input.fill("");
      console.log("shelf + detail + search", width, height);
    }
    await role("Sort by Recently added").click();
    await page.getByRole("menuitemradio", { name: "Rating" }).click();
    await page.waitForFunction(
      () =>
        document.querySelector(".book strong")?.textContent === "Far Bearings",
    );
    assert.equal(
      await page.locator(".book strong").nth(8).textContent(),
      "Small Hours",
    );
    if (engine === chromium) {
      const a11y = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze();
      console.log(
        "axe",
        a11y.violations.map((v) => [v.id, v.nodes[0]?.target]),
      );
    }
    for (const b of JSON.parse(fs.readFileSync("demo-data/catalog.json"))
      .books) {
      await page.goto(url + "/#/book/" + b.id);
      await page.reload();
      await page.locator(".info h1").waitFor();
      assert.equal(await page.locator(".info h1").textContent(), b.title);
      for (const f of b.formats) {
        if (b.formats.length > 1) await role(f.format.toUpperCase()).click();
        const [dl] = await Promise.all([
          page.waitForEvent("download"),
          page
            .getByRole("link", {
              name: "Download sample " + f.format.toUpperCase(),
            })
            .click(),
        ]);
        assert.equal(dl.suggestedFilename(), f.file.split("/")[1]);
        assert.deepEqual(
          fs.readFileSync(await dl.path()),
          fs.readFileSync("demo-data/" + f.file),
        );
      }
    }
    await page.goto(url + "/#/book/no-book");
    await page.getByText(/no longer in/).waitFor();
    assert.deepEqual(issues, []);
    for (const path of ["/api/session", "/missing", "/missing.epub"])
      assert.equal((await context.request.get(url + path)).status(), 404);
    console.log(
      "All thirteen downloads matched. Only expected local requests.",
    );
  } finally {
    await browser.close();
  }
}
try {
  await exercise(chromium);
  await exercise(webkit);
} finally {
  await app.close();
}

await import("./private.mjs");
await import("./benchmark.mjs");
await import("./login.mjs");
