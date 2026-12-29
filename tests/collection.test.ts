import test from "node:test";
import assert from "node:assert/strict";
import {
  activities,
  library,
  remaining,
  results,
} from "../client/private/collection.ts";
import type { Edition, Job } from "../client/shared/types.ts";
import { defaults, groupWorks } from "../client/shared/v2/domain.ts";

const b = {
  id: "abc",
  title: "Grey Sky",
  authors: ["Alba Sim"],
  rating: 4.1,
  formats: [],
};
const e: Edition = {
  title: b.title,
  author: b.authors[0],
  media: "ebook",
  format: "epub",
  language: "en",
  size: 1048576,
  id: "a",
  handle: "fixture-handle",
  source: "Catalog",
  free: false,
};
const rows: Edition[] = [
  e,
  { ...e, id: "b", format: "pdf" },
  { ...e, id: "c", media: "audiobook", format: "m4b" },
];
const job: Job = { ...e, mine: true, created: 1, updated: 2, phase: "failed" };
test("Groups unambiguous formats without losing separate books or transferring ratings", () => {
  const audio = {
    ...b,
    id: "a-audio",
    media: "audiobook" as const,
    rating: null,
  };
  const pair = library([audio, b]);
  assert.equal(groupWorks(pair).length, 1);
  assert.equal(pair[0].rating, null);
  assert.equal(
    groupWorks(library([b, { ...b, id: "other" }, audio])).length,
    3,
  );
  assert.equal(results(rows, pair).length, 0);
  const search = results(rows, library([b]));
  assert.equal(search.length, 1);
  assert.equal(search[0].kind, "audiobook");
  assert.equal(search[0].workId, b.id);
});
test("Ranks only available editions and distinguishes an uncertain receipt from a rejected edition", () => {
  const matches = results(rows, []);
  assert.equal(matches.length, 2);
  assert.equal(remaining(matches[0], [], defaults)?.id, "a");
  assert.equal(remaining(matches[0], [job], defaults)?.id, "b");
  assert.equal(
    remaining(matches[0], [], { ...defaults, preferredEbookFormat: "pdf" })?.id,
    "b",
  );
  assert.equal(JSON.stringify(matches).includes(e.handle), false);
  const render = (j: Job, owned = false) =>
    activities(
      [j],
      owned ? library([b]) : [],
      matches,
      new Set(),
      new Set(),
    )[0];
  assert(render(job).canRetry);
  for (const phase of [
    "checking",
    "unknown",
    "attention",
    "unverified",
    "importing",
    "ready",
  ] as const) {
    const task = render({ ...job, phase });
    assert(!task.canRetry);
    assert.notEqual(task.phase, "ready");
  }
  const ready = render({ ...job, phase: "ready", book: b.id }, true);
  assert.equal(ready.phase, "ready");
  assert.equal(ready.volume.id, b.id);
});
