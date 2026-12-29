import { fold, type Book } from "../shared/model.ts";
import type { Volume, Task, Prefs } from "../shared/v2/domain.ts";
import { rankEditions } from "../shared/v2/ranker.ts";
import type { Edition, Job, Item } from "./types.ts";

function name(title: string, authors: string[]) {
  if (!authors.length || !title || !authors.every((s) => s.trim())) return "";
  return JSON.stringify([fold(title), ...authors.map(fold).sort()]);
}
export function sameTitle(a: Item, b: Item) {
  return (
    a.id === b.id ||
    (a.media === b.media &&
      !!a.author &&
      !!b.author &&
      name(a.title, [a.author]) === name(b.title, [b.author]))
  );
}
// Keep the library records and identifiers separate. Pair only unambiguous
// opposite formats. Repeated titles in the same format must remain accessible.
export function library(books: Book[]): Volume[] {
  const groups = new Map<string, Volume[]>();
  const volumes = books.map((b, i): Volume => {
    const v: Volume = {
      ...b,
      kind: b.media ?? "ebook",
      workId: b.id,
      editions: [],
      catalogued: true,
      added: books.length - i,
    };
    const key = name(b.title, b.authors);
    if (key) groups.set(key, [...(groups.get(key) || []), v]);
    return v;
  });
  for (const pair of groups.values()) {
    if (pair.length !== 2 || pair[0].kind === pair[1].kind) continue;
    const ebook = pair.find((b) => b.kind === "ebook")!;
    for (const v of pair) v.workId = ebook.id;
  }
  return volumes;
}
function candidate(r: Item): Volume {
  const id = "offer-" + r.id;
  return {
    id,
    workId: id,
    kind: r.media,
    title: r.title,
    authors: r.author ? [r.author] : [],
    rating: null,
    formats: [],
    editions: [],
    catalogued: true,
  };
}
export function edition(r: Edition) {
  const fmt = r.format.toLowerCase();
  return {
    id: r.id,
    format: fmt,
    mediaType: r.media,
    label: fmt.toUpperCase() || "Edition",
    language: r.language ?? "",
    sizeBytes: r.size || 0,
    rawSource: r.source + (r.free ? " · Freeleech" : ""),
  };
}
export function results(rows: Edition[], owned: Volume[]) {
  const offers: Volume[] = [];
  if (!rows.length) return offers;
  // Fold the library once per result set. Looking up every edition by
  // scanning the entire library can otherwise block typing on large shelves.
  const ownedMedia = new Set<string>();
  const works = new Map<string, string | null>();
  for (const b of owned) {
    const k = name(b.title, b.authors);
    if (!k) continue;
    ownedMedia.add(b.kind + k);
    works.set(k, !works.has(k) || works.get(k) === b.workId ? b.workId : null);
  }
  const releases = new Set<string>();
  const groups = new Map<string, Volume>();
  for (const r of rows) {
    if (r.book || releases.has(r.id)) continue;
    releases.add(r.id);
    const k = name(r.title, r.author ? [r.author] : []);
    if (ownedMedia.has(r.media + k)) continue;
    const key = r.media + (k || "id:" + r.id);
    let v = groups.get(key);
    if (!v) {
      v = candidate(r);
      if (k) {
        v.workId = works.get(k) ?? v.id;
        if (!works.has(k)) works.set(k, v.workId);
      }
      groups.set(key, v);
      offers.push(v);
    }
    v.editions.push(edition(r));
    v.narrator ??= r.narrator;
    v.duration ??= r.duration;
  }
  return offers;
}
export function remaining(v: Volume, jobs: Job[], prefs: Prefs) {
  return rankEditions(
    v.editions,
    prefs,
    jobs.map((j) => j.id),
  )[0]?.edition;
}
const labels = {
  checking: "Checking availability…",
  queued: "Waiting…",
  downloading: "Downloading",
  transfer: "Transferring…",
  importing: "Adding to Library…",
  ready: "Ready in Library",
  failed: "Couldn’t add book",
  unknown: "Status unconfirmed",
  unverified: "Import unverified",
  attention: "Check import",
};
export function activities(
  jobs: Job[],
  owned: Volume[],
  offers: Volume[],
  dismissed: Set<string>,
  prepare: Set<string>,
): Task[] {
  return jobs.map((j) => {
    const book = j.book && owned.find((v) => v.id === j.book);
    const offer = offers.find(
      (v) =>
        v.editions.some((e) => e.id === j.id) ||
        (j.author &&
          j.media === v.kind &&
          name(j.title, [j.author]) === name(v.title, v.authors)),
    );
    const v = book ||
      offer || { ...candidate(j), editions: j.alternatives ?? [] };
    const e = v.editions.find((a) => a.id === j.id) ?? {
      id: j.id,
      format: j.format || "",
      mediaType: j.media,
      language: "",
      label: j.format?.toUpperCase() || "Edition",
      sizeBytes: 0,
    };
    const uncertain =
      ["unknown", "attention", "unverified"].includes(j.phase) ||
      (j.phase === "ready" && !book);
    const failed = j.phase === "failed" || uncertain;
    const replaced = jobs.some((n) => n.created > j.created && sameTitle(n, j));
    const label =
      j.phase === "ready" && !book
        ? "Checking library…"
        : j.phase === "downloading" && j.progress != null
          ? "Downloading · " + j.progress + "%"
          : labels[j.phase];
    const phase = failed
      ? "failed"
      : j.phase === "checking"
        ? "queued"
        : j.phase === "transfer"
          ? "importing"
          : j.phase;
    return {
      key: j.id,
      volume: v,
      edition: e,
      phase: phase as Task["phase"],
      label,
      explanation: uncertain
        ? "Check your library and activity before making another request."
        : j.phase === "failed"
          ? j.reason?.replace(/Shelfmark/g, "The download service") ||
            "This edition was unavailable."
          : undefined,
      quiet:
        failed &&
        (!j.mine ||
          replaced ||
          dismissed.has(j.id) ||
          j.dismissed ||
          j.phase === "ready"),
      technical: [j.code ?? j.phase, j.reason].filter(Boolean).join(" · "),
      canRetry: j.phase === "failed" && j.mine && !replaced && !book,
      prepareKindle: j.prepareKindle || prepare.has(j.id),
      progress: j.progress ?? 0,
      indeterminate: j.progress == null,
      start: j.created,
      updated: j.updated,
      autoSendToKindle: false,
      method: "Native Share",
      failedEditionIds: jobs
        .filter((x) => x.phase === "failed" && sameTitle(j, x))
        .map((x) => x.id),
    };
  });
}
