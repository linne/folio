import { chromium, webkit } from "playwright";
import { AxeBuilder } from "@axe-core/playwright";
import { buildApp } from "../server/app.ts";
import { setup } from "./support.ts";
import assert from "node:assert/strict";

for (const engine of [chromium, webkit]) {
  const fixture = await setup(true);
  const { app } = await buildApp({
    ...fixture.config,
    loginUser: "reader",
    opdsAlias: "http://192.0.2.10:8083",
  });
  const url = fixture.config.origin;
  const browser = await engine.launch();
  try {
    await app.listen({ port: Number(new URL(url).port), host: "127.0.0.1" });
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      reducedMotion: "reduce",
    });
    const p = await ctx.newPage();
    const errs = [];
    p.on("pageerror", (e) => errs.push(e.message));
    p.on("request", (r) => {
      if (!r.url().startsWith(url + "/") || r.url().includes("demo-only"))
        errs.push("unexpected request");
    });
    p.setDefaultTimeout(7500);
    const label = (name) => p.getByLabel(name, { exact: true });
    const button = (name) => p.getByRole("button", { name, exact: true });
    await p.goto(url);
    await label("OPDS URL").waitFor();
    assert.equal(
      await label("OPDS URL").inputValue(),
      "http://192.0.2.10:8083/opds",
    );
    assert.equal(await label("Catalog name").inputValue(), "Calibre");
    await p.evaluate(() => document.fonts.ready);
    for (const [width, height] of [
      [320, 568],
      [390, 844],
      [430, 932],
      [768, 1024],
      [1376, 844],
    ]) {
      await p.setViewportSize({ width, height });
      assert(
        await p
          .locator("main")
          .evaluate((el) => el.scrollWidth <= el.clientWidth),
      );
      if (engine === chromium && width === 390)
        await p.screenshot({ path: "test-results/screenshots/connect.png" });
      if (engine === chromium && width === 320)
        await p.screenshot({ path: "test-results/screenshots/connect-small.png" });
    }
    await p.setViewportSize({ width: 390, height: 844 });
    if (engine === chromium) {
      const result = await new AxeBuilder({ page: p })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      assert.deepEqual(
        result.violations.map((v) => v.id),
        [],
      );
    }
    await button("Use owner key instead").click();
    await label("Owner key").waitFor();
    await button("Use Calibre sign-in").click();
    await label("Catalog name").fill("Fiction shelf");
    await label("Username").fill("reader");
    await label("Password").fill("incorrect");
    await button("Show password").click();
    assert.equal(await label("Password").getAttribute("type"), "text");
    await button("Hide password").click();
    await button("Connect").click();
    await p.getByRole("alert").waitFor();
    await label("Password").fill("demo-only");
    await button("Connect").click();
    await p.locator(".book").nth(11).waitFor();
    await button("More options").click();
    await button("Settings").click();
    await p.getByRole("heading", { name: "Fiction shelf" }).waitFor();
    await button("Close").click();
    await button("More options").click();
    await button("Sign out").click();
    await label("Password").waitFor();
    assert.equal(await label("Password").inputValue(), "");
    assert.equal(await label("OPDS URL").count(), 0);
    await label("Username").fill("reader");
    await label("Password").fill("demo-only");
    await button("Sign in").click();
    await p.locator(".book").nth(11).waitFor();
    await p.reload();
    await p.locator(".book").nth(11).waitFor();
    assert(
      !(await p.evaluate(() =>
        [localStorage, sessionStorage].some((s) =>
          JSON.stringify(s).includes("demo-only"),
        ),
      )),
    );
    assert.deepEqual(errs, []);
    console.log(
      engine.name(),
      "direct OPDS form, login, logout, session and library verified",
    );
  } finally {
    await browser.close();
    await app.close();
    fixture.close();
  }
}
