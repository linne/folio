import assert from "node:assert/strict";
import fs from "node:fs";
import { AxeBuilder } from "@axe-core/playwright";
const { files } = JSON.parse(fs.readFileSync("dist/audit.json", "utf8"));
export const devices = [
  [390, 844],
  [320, 568],
  [430, 932],
  [768, 1024],
  [1376, 844],
];
export async function instrument(
  page,
  url,
  { capture = true, live = false } = {},
) {
  const issues = [];
  page.setDefaultTimeout(live ? 18000 : 6000);
  page.on("pageerror", (e) => issues.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") issues.push(m.text().slice(0, 140));
  });
  await page.route("**/*", (r) => {
    const req = r.request(),
      u = new URL(req.url());
    if (
      u.origin !== url ||
      u.search ||
      !["GET", "HEAD"].includes(req.method()) ||
      !(u.pathname === "/" || files[u.pathname.slice(1)])
    ) {
      issues.push("Unexpected request " + req.method() + " " + u.pathname);
      return r.abort();
    }
    return r.continue();
  });
  const btn = (name) => page.getByRole("button", { name, exact: true });
  const sort = () => page.getByRole("button", { name: /^Sort by / }).click();
  const library = () =>
    page
      .locator(".tabbar:visible button")
      .count()
      .then((n) =>
        n
          ? btn("Library").click()
          : page
              .locator(".sidebar button")
              .filter({ hasText: "All Books" })
              .click(),
      );
  const shot = async (name, a11y = false) => {
    await page.waitForFunction(() =>
      [...document.images].every((i) => {
        const r = i.getBoundingClientRect();
        return (
          !r.height ||
          r.top >= innerHeight ||
          r.left >= innerWidth ||
          r.bottom < 0 ||
          (i.complete && i.naturalWidth > 0)
        );
      }),
    );
    await page.evaluate(() => document.fonts.ready);
    const { bad, leaks } = await page.evaluate(() => {
      const bad = [];
      for (const el of document.querySelectorAll(
        "button,a,summary,select,input[type=checkbox],.setting,.editions label,[role=button]",
      )) {
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height) continue;
        if (r.width < 43.99 || r.height < 43.99)
          bad.push([
            el.tagName,
            el.className,
            el.innerText.slice(0, 30),
            r.width,
            r.height,
          ]);
      }
      for (const el of document.querySelectorAll(
        "html,body,.app,.page,.detail,.sheet,.sidebar,.stage,.searchbox,.cover,.row-info,.activity-pill,.completion",
      )) {
        if (el.clientWidth && el.scrollWidth > el.clientWidth + 1)
          bad.push(["overflow", el.className, el.scrollWidth, el.clientWidth]);
      }
      return {
        bad,
        leaks: document.body.innerText
          .replace(
            /(?:Listen in |Add to )Audiobookshelf|Audiobookshelf preview/g,
            "",
          )
          .match(
            /shelfmark|calibre|audiobookshelf|simulate download|indexer|torrent|\bnzb\b/gi,
          ),
      };
    });
    if (bad.length || leaks) issues.push([name, bad.slice(0, 4), leaks]);
    if (capture)
      await page.screenshot({
        path:
          "test-results/" + (live ? "public-v2" : "v2") + "/" + name + ".png",
      });
    if (a11y && capture && !live) {
      const axe = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze();
      for (const v of axe.violations)
        issues.push([
          name,
          v.id,
          v.nodes[0].target,
          v.nodes[0].failureSummary.slice(0, 240),
        ]);
    }
  };
  return {
    btn,
    sort,
    shot,
    library,
    issues,
    finish: () => {
      assert.deepEqual(issues, []);
    },
  };
}
