import { fold, compare, type Book, type Sort } from "../model.ts";
import {
  selectBestEdition,
  type EditionCandidate,
  type EditionPreferences,
  type MediaType,
} from "./ranker.ts";

export type Kind = MediaType;
export type Scope = "all" | Kind;
export type Shelf = Scope | "want" | "favourite";
export type Density = "standard" | "large" | "list";
export type Tab = "library" | "search";
export type Method = "Email" | "Native Share" | "Download";
export interface Volume extends Book {
  workId: string;
  kind: Kind;
  pages?: number;
  year?: number;
  asin?: string;
  catalogued?: boolean;
  detailLoaded?: boolean;
  editions: EditionCandidate[];
  added?: number;
}
export type Work = { item: Volume; versions: Volume[]; added: number };
export type Prefs = EditionPreferences & {
  sort: Sort;
  density: Density;
  theme: "light" | "dark" | "system";
  method: Method;
  want: string[];
  favourite: string[];
  read: string[];
};
export const defaults: Prefs = {
  sort: "newest",
  density: "standard",
  theme: "system",
  method: "Email",
  preferredLanguage: "en",
  preferredEbookFormat: "epub",
  preferredAudioFormat: "m4b",
  want: [],
  favourite: [],
  read: [],
};
export const sortLabels = {
  newest: "Newest",
  rating: "Top rated",
  title: "Title",
  author: "Author",
};
export const scopes = { all: "All", ebook: "Ebooks", audiobook: "Audiobooks" };
export const shelves = {
  ...scopes,
  want: "Want to Read",
  favourite: "Favourites",
};
export const mediaLabel = (x: Volume) =>
  x.kind === "ebook" ? "Ebook" : "Audiobook";
export const duration = (x: Volume) => {
  const m = Math.round((x.duration ?? 0) / 60);
  return (
    (m >= 60 ? Math.floor(m / 60) + "h " : "") +
    String(m % 60).padStart(2, "0") +
    "m"
  );
};
export const byline = (x: Volume) => x.authors.join(", ");
export const matches = (x: Volume, q: string) => {
  const text = fold([x.title, ...x.authors, x.narrator || ""].join(" "));
  return fold(q)
    .split(" ")
    .every((part) => text.includes(part));
};
export function groupWorks(items: Volume[]): Work[] {
  const index = new Map<string, Work>();
  const works: Work[] = [];
  for (const item of items) {
    const keys: string[] = [];
    if (item.isbn) keys.push("isbn:" + item.isbn.replace(/[ -]/g, ""));
    if (item.asin) keys.push("asin:" + item.asin.toUpperCase());
    if (item.workId) keys.push("id:" + item.workId);
    if (item.authors.length && item.title && !item.catalogued)
      keys.push(
        JSON.stringify([fold(item.title), ...item.authors.map(fold).sort()]),
      );
    let work = keys.map((k) => index.get(k)).find(Boolean);
    // Never discard a separate library record in the same format.
    if (work?.versions.some((x) => x.kind === item.kind && x.id !== item.id))
      work = undefined;
    if (!work) {
      work = { item, versions: [], added: 0 };
      works.push(work);
    }
    if (!work.versions.some((v) => v.kind === item.kind))
      work.versions.push(item);
    if (item.kind === "ebook") work.item = item;
    work.added = Math.max(work.added, item.added ?? 0);
    for (const key of keys) index.set(key, work);
  }
  return works;
}
export const filterWorks = (
  works: Work[],
  scope: Shelf,
  prefs: Prefs,
  all: Volume[] = [],
) => {
  const pinned = scope === "want" || scope === "favourite";
  const list = pinned
    ? [
        ...works,
        ...groupWorks(
          all.filter(
            (v) =>
              prefs[scope].includes(v.workId) &&
              !works.some((w) => w.item.workId === v.workId),
          ),
        ),
      ]
    : works;
  return list.flatMap((w) => {
    if (scope === "all") return [w];
    if (scope === "want" || scope === "favourite")
      return prefs[scope].includes(w.item.workId) ? [w] : [];
    const item = w.versions.find((i) => i.kind === scope);
    return item ? [{ ...w, item }] : [];
  });
};
export function sorted<T extends { item: Volume; added: number }>(
  rows: T[],
  sort: Sort,
) {
  const cmp = compare(sort);
  return [...rows].sort((a, b) =>
    sort === "newest" ? b.added - a.added : cmp(a.item, b.item),
  );
}

export function formats(v: Volume) {
  return v.availableFormats?.length
    ? v.availableFormats
    : v.kind === "audiobook"
      ? []
      : v.formats.map((f) => f.format);
}
export function failureIds(v: Volume, jobs: Task[]) {
  return [
    ...new Set(
      jobs
        .filter((j) => j.volume.id === v.id)
        .flatMap((j) => j.failedEditionIds),
    ),
  ];
}
export type Stage =
  | "queued"
  | "downloading"
  | "importing"
  | "sending"
  | "ready"
  | "failed"
  | "sendFailed";
export interface Task {
  key?: string;
  label?: string;
  explanation?: string;
  technical?: string;
  deliveryOnly?: boolean;
  outcome?: string;
  canRetry?: boolean;
  quiet?: boolean;
  indeterminate?: boolean;
  prepareKindle?: boolean;
  volume: Volume;
  edition: EditionCandidate;
  phase: Stage;
  progress: number;
  start: number;
  updated: number;
  autoSendToKindle: boolean;
  method: Method;
  failedEditionIds: string[];
  failure?: "download" | "send";
}
export const imported = (j: Task) =>
  j.phase === "ready" || j.phase === "sending" || j.phase === "sendFailed";
export const failed = (j: Task) =>
  j.phase === "failed" || j.phase === "sendFailed";
export const active = (j: Task) => !failed(j) && j.phase !== "ready";
export const fallback = (j: Task, p: Prefs) =>
  selectBestEdition(j.volume.editions, p, j.failedEditionIds)?.edition;
export function status(j: Task) {
  if (j.label) return j.label;
  switch (j.phase) {
    case "queued":
      return "Waiting…";
    case "downloading":
      return "Downloading · " + j.progress + "%";
    case "importing":
      return "Adding to Library…";
    case "sending":
      return "Sending to Kindle…";
    case "sendFailed":
      return "Kindle preview failed";
    case "ready":
      return j.autoSendToKindle
        ? "Sent to Kindle · Preview"
        : "Ready in Library";
    case "failed":
      return "Couldn’t add book";
  }
}
export function completion(j: Task) {
  if (j.outcome) return j.outcome;
  return (
    j.volume.title + (j.autoSendToKindle ? " sent to Kindle" : " is ready")
  );
}
export function includeArrivals(catalog: Volume[], jobs: Task[]) {
  return catalog.map((v) => {
    const j = jobs.find((x) => x.volume.id === v.id && imported(x));
    return j
      ? {
          ...v,
          added: v.added ?? j.start,
          availableFormats:
            v.kind === "audiobook" ? [j.edition.format] : v.availableFormats,
        }
      : v;
  });
}
export type StartOptions = {
  jobKey?: string;
  delivery?: Method;
  autoSend?: boolean;
  edition?: EditionCandidate;
  retry?: "same" | "next" | "send";
};
export interface LiveLibrary {
  audio: boolean;
  find: boolean;
  loading: boolean;
  notice: import("react").ReactNode;
  preferences: Partial<Prefs>;
  settings: (close: () => void) => import("react").ReactNode;
  score: (book: Volume) => import("react").ReactNode;
  download: (
    format: Book["formats"][number],
    primary?: boolean,
  ) => import("react").ReactNode;
  deliver: (book: Volume, format: string) => void;
  inspect: (id?: string) => void;
  detailError: string;
  retryDetail: () => void;
  lookup: (term: string) => void;
  reloadOffer: (job: Task) => Promise<Volume | undefined>;
  term: string;
  busy: boolean;
  info: string;
  offers: Volume[];
  issue: string;
  refresh: () => void;
}
export type Session = {
  live?: LiveLibrary;
  volumes: Volume[];
  jobs: Task[];
  ready?: Task;
  announcement: string;
  failNext?: "download" | "send";
  add: (v: Volume, options: StartOptions, p: Prefs) => void;
  remove: (id: string) => void;
  dismiss: () => void;
  simulate: (f: Session["failNext"]) => void;
};
