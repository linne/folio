import { chromium } from "playwright";
import { preview } from "../scripts/static.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import { demoOrigin } from "./demo-origin.mjs";

const live = process.argv[2] && demoOrigin(process.argv[2]);
const { app, url } = live ? { url: live } : await preview(0);
const { files } = JSON.parse(fs.readFileSync("dist/audit.json"));
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ javaScriptEnabled: false });
  const unexpected = [];
  page.on("request", (r) => {
    const u = new URL(r.url());
    if (
      u.origin !== url ||
      u.search ||
      !(u.pathname === "/" || files[u.pathname.slice(1)])
    )
      unexpected.push(u.pathname);
  });
  const r = await page.goto(url);
  assert.equal(r.status(), 200);
  const tour = page.getByRole("link", { name: /screenshot tour/ });
  await tour.click();
  await page.getByText("Folio screenshot tour", { exact: true }).waitFor();
  await page.waitForLoadState("load");
  await page.waitForFunction(() =>
    Array.from(document.images).every((i) => i.complete),
  );
  for (const width of [1376, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth),
      width,
    );
    assert.equal(
      await page.evaluate(
        () =>
          [...document.images].filter((i) => i.complete && i.naturalWidth > 0)
            .length,
      ),
      13,
    );
    await page.screenshot({
      path:
        "test-results/" +
        (live ? "published" : "demo") +
        "/tour-" +
        width +
        ".png",
    });
  }
  assert.deepEqual(unexpected, []);
  console.log(
    "No-script tour link and all images passed on desktop and mobile.",
  );
} finally {
  await browser.close();
  await app?.close();
}
