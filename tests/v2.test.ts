import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { prepare } from "../client/demo/catalog.ts";
import { queue, empty, type Queue } from "../client/demo/simulation.ts";
import {
  defaults,
  groupWorks,
  filterWorks,
  sorted,
  matches,
  includeArrivals,
  fallback,
  type StartOptions,
} from "../client/shared/v2/domain.ts";
import { rankEditions, selectBestEdition } from "../client/shared/v2/ranker.ts";
const catalog = prepare(
  JSON.parse(fs.readFileSync("demo-data/catalog.json", "utf8")).books,
);
const drift = catalog.find((v) => v.id === "sample-07")!;
const audio = catalog.find((v) => v.id === "sample-12-audio")!;
const initial = catalog.filter((v) => v.added);
const add = (
  s: Queue = empty,
  options: StartOptions = {},
  now = 0,
  v = drift,
) => queue(s, { type: "add", p: defaults, v, now, options });
const tick = (s: Queue, now: number) => queue(s, { type: "tick", now });
test("V2 ranks language, format, file size, source quality and excludes failed editions", () => {
  const r = rankEditions(drift.editions, defaults);
  assert.deepEqual(
    r.map((x) => x.displayLabel),
    ["Standard EPUB", "Illustrated EPUB", "PDF"],
  );
  assert.equal(r.filter((x) => x.isRecommended).length, 1);
  assert.equal(
    selectBestEdition(drift.editions, {
      ...defaults,
      preferredEbookFormat: "pdf",
    })?.edition.format,
    "pdf",
  );
  assert.equal(
    selectBestEdition(drift.editions, defaults, [drift.editions[0].id])?.edition
      .isIllustrated,
    true,
  );
  assert.equal(
    selectBestEdition(
      drift.editions,
      defaults,
      drift.editions.map((x) => x.id),
    ),
    null,
  );
  const e = drift.editions[0];
  for (const change of [
    { language: "fr" },
    { sizeBytes: 36 * 1024 * 1024 },
    { sourceConfidence: 0.1 },
  ]) {
    assert.equal(
      selectBestEdition([{ ...e, id: "worse", ...change }, e], defaults)
        ?.edition.id,
      e.id,
    );
  }
  assert.equal(
    selectBestEdition(audio.editions, defaults)?.edition.format,
    "m4b",
  );
  assert.equal(
    selectBestEdition(audio.editions, {
      ...defaults,
      preferredAudioFormat: "mp3",
    })?.edition.format,
    "mp3",
  );
  assert.equal(
    selectBestEdition(
      [{ ...audio.editions[0], isAbridged: true }, audio.editions[1]],
      defaults,
    )?.edition.format,
    "mp3",
  );
});
test("V2 groups formats by persistent ID, normalised author/title or identifier, preserves sort and saves", () => {
  const works = groupWorks(initial);
  assert.equal(works.length, 10);
  assert.equal(works[0].versions.length, 2);
  assert.equal(filterWorks(works, "audiobook", defaults).length, 3);
  const top = sorted(works, "rating");
  assert.equal(top[0].item.title, "Far Bearings");
  assert.equal(top.at(-1)?.item.rating, null);
  assert(matches(top[0].item, "tomas"));
  for (const pair of [{ isbn: "1234" }, { asin: "ABCD" }]) {
    assert.equal(
      groupWorks([
        { ...drift, ...pair },
        { ...audio, ...pair },
      ]).length,
      1,
    );
  }
  assert.equal(
    groupWorks([
      drift,
      { ...audio, title: "Dríft  Atlas", authors: ["LUCA SERRAT"] },
    ]).length,
    1,
  );
  assert.equal(groupWorks([drift, { ...audio, title: drift.title }]).length, 2);
  assert.equal(
    filterWorks(
      works,
      "want",
      { ...defaults, want: [drift.workId] },
      catalog,
    )[0].item.title,
    "Drift Atlas",
  );
});
test("V2 imports before Kindle preview, without duplicate submission or phantom ownership", () => {
  let s = add(empty, { autoSend: true }, 1);
  assert.equal(add(s), s);
  for (const [time, phase] of [
    [1, "queued"],
    [2400, "downloading"],
    [5300, "importing"],
    [5800, "sending"],
    [6900, "ready"],
  ] as const) {
    s = tick(s, time);
    assert.equal(s.jobs[0].phase, phase);
    assert.equal(
      !!includeArrivals(catalog, s.jobs).find((v) => v.id === drift.id)?.added,
      time >= 5800,
    );
  }
  assert.equal(s.ready?.autoSendToKindle, true);
  assert.equal(add(s), s);
  assert.equal(queue(s, { type: "dismiss" }).jobs.length, 1);
});
test("V2 failed download is persistent, one retry picks the next ranked edition, cancelling is final", () => {
  const issue = tick(
    add({ ...empty, failNext: "download" }, { autoSend: true }),
    4500,
  );
  assert.equal(tick(issue, 3600000).jobs[0].phase, "failed");
  assert.equal(fallback(issue.jobs[0], defaults)?.id, drift.editions[1].id);
  const again = add(issue, { retry: "next" }, 6000);
  assert.equal(again.jobs[0].edition.id, drift.editions[1].id);
  assert.equal(tick(again, 13000).ready?.autoSendToKindle, true);
  const cancelled = queue(again, { type: "remove", id: drift.id });
  assert.equal(tick(cancelled, 15000).jobs.length, 0);
});
test("V2 concurrent imports and delivery retry keep the library copy", () => {
  let s = add({ ...empty, failNext: "send" }, { autoSend: true }, 5);
  s = add(s, { autoSend: true }, 50, audio);
  s = tick(s, 7800);
  assert.equal(s.jobs.length, 2);
  assert.equal(s.jobs[0].autoSendToKindle, false);
  assert.equal(s.jobs[1].phase, "sendFailed");
  assert.equal(
    groupWorks(includeArrivals(catalog, s.jobs).filter((x) => x.added)).length,
    12,
  );
  const retry = add(s, { retry: "send" }, 9000);
  assert.equal(retry.jobs[0].phase, "sending");
  assert.equal(tick(retry, 11000).ready?.autoSendToKindle, true);
});
