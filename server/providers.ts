import { createHash, randomUUID } from "node:crypto";
import type { Edition, Media } from "../client/shared/types.ts";
import { Service, plain, validId } from "./provider-http.ts";

const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const releaseId = (value: string) => digest("shelfmark:" + value);
type Row = Record<string, unknown>;
type Offer = { row: Edition; raw: Row; expires: number };
function record(value: unknown): Row {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error();
  return value as Row;
}
function time(v: unknown) {
  const stamp =
    typeof v === "number" ? v : typeof v === "string" ? Date.parse(v) : NaN;
  return Number.isFinite(stamp) && stamp > 0
    ? stamp > 1e11
      ? stamp / 1000
      : stamp
    : 0;
}

async function recordings(abs: Service, lib: string, signal: AbortSignal) {
  let total: number | undefined;
  const items = [],
    seen = new Set<string>();
  for (let page = 0; page < 1000; page++) {
    const r = await abs.json(
      "libraries/" +
        lib +
        "/items?limit=100&sort=addedAt&desc=1&minified=1&page=" +
        page,
      signal,
    );
    total ??= r.total;
    if (
      typeof total !== "number" ||
      !Number.isSafeInteger(total) ||
      total < 0 ||
      total > 100000 ||
      r.page !== page ||
      r.total !== total ||
      !Array.isArray(r.results)
    )
      throw Error();
    for (const item of r.results) {
      const key = item.id;
      if (!validId(key) || item.libraryId !== lib || seen.has(key))
        throw Error();
      seen.add(key);
      if (item.isInvalid || item.isMissing) continue;
      const m = item.media,
        meta = m.metadata;
      if (!Number.isInteger(m.numAudioFiles)) throw Error();
      if (m.numAudioFiles <= 0) continue;
      const title = plain(meta.title);
      if (!title || !Number.isFinite(item.addedAt)) throw Error();
      items.push({
        key,
        title,
        album: digest(lib + ":" + key),
        added: item.addedAt,
        author: plain(meta.authorName),
        narrator: plain(meta.narratorName),
        format: ["m4b", "mp3"].includes(
          plain(m.audioFiles?.[0]?.metadata?.ext)
            .replace(/^\./, "")
            .toLowerCase(),
        )
          ? plain(m.audioFiles[0].metadata.ext).replace(/^\./, "").toLowerCase()
          : undefined,
        series: plain(meta.series?.[0]?.name || meta.seriesName) || undefined,
        seriesIndex:
          meta.series?.[0]?.sequence &&
          Number.isFinite(+meta.series[0].sequence)
            ? +meta.series[0].sequence
            : undefined,
        duration: Math.max(0, Number(m.duration) || 0),
        summary: plain(meta.description, 4200),
        cover: !!m.coverPath,
      });
    }
    if (seen.size === total) return items;
    if (!r.results.length || seen.size > total) break;
  }
  throw Error("Incomplete audiobook catalog.");
}

function edition(raw: Row, source: string, media: Media): Edition | undefined {
  const title = plain(raw.title),
    format = plain(raw.format, 12).toLowerCase(),
    size = Number(raw.size_bytes),
    id = raw.source_id,
    extra = record(raw.extra ?? {});
  if (
    typeof id !== "string" ||
    !id ||
    id.length > 4096 ||
    raw.source !== source ||
    (raw.content_type && raw.content_type !== media) ||
    !title ||
    !Number.isSafeInteger(size) ||
    size < 1 ||
    !(media === "ebook" ? ["epub", "pdf"] : ["m4b", "mp3"]).includes(format) ||
    /\b(sample|excerpt|preview)\b/i.test(title)
  )
    return;
  return {
    id: releaseId(id),
    title,
    format,
    size,
    media,
    source,
    author: plain(raw.author) || plain(extra.author),
    ...(media === "audiobook"
      ? {
          narrator: plain(raw.narrator || extra.narrator) || undefined,
          duration:
            Number(raw.duration_seconds) > 0 &&
            Number.isFinite(+String(raw.duration_seconds))
              ? Number(raw.duration_seconds)
              : undefined,
        }
      : {}),
    language: plain(raw.language, 24).toLowerCase() || "unknown",
    free: extra.freeleech === true,
    handle: randomUUID(),
  };
}

async function activity(service: Service, signal: AbortSignal) {
  const [snapshot, history] = await Promise.all([
    service.json("activity/snapshot", signal),
    service.json("activity/history?limit=500", signal),
  ]);
  if (!Array.isArray(history)) throw Error();
  const rows = new Map<string, { id: string; at: number; state: string }>();
  function add(source: unknown, item: Row, state: string, live = false) {
    const title = plain(item.title),
      media = item.content_type ?? "ebook",
      at =
        time(item.added_time) ||
        time(item.finished_at) ||
        (live ? Date.now() / 1000 : 0);
    if (
      !title ||
      typeof source !== "string" ||
      !source ||
      !at ||
      (media !== "ebook" && media !== "audiobook")
    )
      return;
    const id = releaseId(source);
    if (!live && (rows.get(id)?.at ?? 0) >= at) return;
    const row = {
      id,
      title,
      at,
      media,
      author: plain(item.author),
      format: plain(item.format, 12).toLowerCase(),
      state:
        state === "downloading" && item.progress === 100 ? "transfer" : state,
      progress: typeof item.progress === "number" ? item.progress : undefined,
    };
    rows.set(id, row);
  }
  for (const entry of history) {
    if (entry.item_type === "download" && entry.snapshot?.download)
      add(
        entry.source_id,
        entry.snapshot.download,
        plain(entry.final_status, 32),
      );
  }
  for (const [state, group] of Object.entries(record(snapshot.status))) {
    for (const [key, item] of Object.entries(record(group)))
      add(key, record(item), state, true);
  }
  return [...rows.values()];
}

// An alternative to a custom Unix-socket relay. Only short-lived opaque handles
// travel to the browser. Release payloads and API tokens stay in this process.
export class Providers {
  #abs?: Service;
  #shelf?: Service;
  #library: string;
  #sources: string[];
  #offers = new Map<string, Offer>();
  #searching = false;
  #submitting = false;
  constructor(env: NodeJS.ProcessEnv) {
    const allow = env.FOLIO_PROVIDER_HTTP === "1";
    this.#library = env.ABS_LIBRARY_ID || "";
    if (env.ABS_URL) {
      if (!validId(this.#library))
        throw Error("Set ABS_LIBRARY_ID for one audiobook library.");
      this.#abs = new Service(
        env.ABS_URL,
        env.ABS_TOKEN_FILE || "",
        allow,
        env.ABS_TOKEN,
      );
    }
    this.#sources = [
      ...new Set(
        (env.SHELFMARK_SOURCES || "prowlarr").split(",").map((s) => s.trim()),
      ),
    ];
    if (env.SHELFMARK_URL) {
      if (
        this.#sources.length > 3 ||
        !this.#sources.every((s) => /^[a-z0-9_-]{1,40}$/.test(s))
      )
        throw Error("Choose one to three Shelfmark source IDs.");
      this.#shelf = new Service(
        env.SHELFMARK_URL,
        env.SHELFMARK_KEY_FILE || "",
        allow,
        env.SHELFMARK_KEY,
      );
    }
  }
  get capabilities() {
    return { audio: !!this.#abs, find: !!this.#shelf };
  }
  async probe(kind: "audiobookshelf" | "shelfmark", signal: AbortSignal) {
    if (kind === "audiobookshelf" && this.#abs) {
      const r = await this.#abs.json(
        "libraries/" + this.#library + "/items?limit=1&minified=1&page=0",
        signal,
      );
      if (!Array.isArray(r.results)) throw Error("invalid");
    } else if (kind === "shelfmark" && this.#shelf) {
      const r = await this.#shelf.json("activity/snapshot", signal);
      record(r.status);
    } else throw Error("unconfigured");
  }
  reset() {
    this.#offers.clear();
  }
  async call(path: string, input: unknown, signal: AbortSignal) {
    const body = record(input);
    if (path === "audio" && this.#abs)
      return recordings(this.#abs, this.#library, signal);
    if (path === "cover" && this.#abs && validId(body.id))
      return this.#abs.cover(body.id, signal);
    if (!this.#shelf) throw Error();
    if (path === "activity") return activity(this.#shelf, signal);
    if (path === "search" && typeof body.q === "string")
      return this.#search(
        this.#shelf,
        body.q,
        body.audio === true && !!this.#abs,
        signal,
      );
    if (path === "submit" && typeof body.handle === "string")
      return this.#submit(this.#shelf, body.handle, body.id, signal);
    throw Error();
  }
  async #search(
    shelf: Service,
    q: string,
    audio: boolean,
    signal: AbortSignal,
  ) {
    if (this.#searching) return { busy: true };
    if (q.trim().length < 2 || q.length > 150) throw Error();
    this.#searching = true;
    try {
      const kinds: Media[] = audio ? ["ebook", "audiobook"] : ["ebook"];
      const batches = await Promise.allSettled(
        this.#sources.flatMap((source) =>
          kinds.map(async (media) => {
            const params = new URLSearchParams({
              provider: "manual",
              source,
              title: q,
              book_id: "folio-" + digest(q).slice(0, 20),
              author: "",
              content_type: media,
              manual_query: q,
              query: q,
            });
            const result = await shelf.json("releases?" + params, signal);
            if (!Array.isArray(result.releases)) throw Error();
            const errors = Object.keys(result.errors || {}).length > 0;
            if (errors && !result.releases.length) throw Error();
            return { source, media, errors, raw: result.releases };
          }),
        ),
      );
      signal.throwIfAborted();
      if (batches.every((r) => r.status === "rejected")) throw Error();
      let partial = false;
      const rows = new Map<string, Edition>();
      for (const [key, o] of this.#offers)
        if (o.expires < Date.now()) this.#offers.delete(key);
      for (const result of batches) {
        if (result.status === "rejected") {
          partial = true;
          continue;
        }
        const { media, source, errors, raw } = result.value;
        partial ||= errors || raw.length > 350;
        for (const item of raw.slice(0, 350)) {
          if (
            !item ||
            typeof item !== "object" ||
            JSON.stringify(item).length > 32768
          )
            continue;
          const row = edition(item, source, media);
          if (!row || rows.has(row.id)) continue;
          this.#offers.set(row.handle, {
            row,
            raw: item,
            expires: Date.now() + 600000,
          });
          rows.set(row.id, row);
        }
      }
      while (this.#offers.size > 2200)
        this.#offers.delete(this.#offers.keys().next().value!);
      return { rows: [...rows.values()], partial };
    } finally {
      this.#searching = false;
    }
  }

  async #submit(
    shelf: Service,
    handle: string,
    id: unknown,
    signal: AbortSignal,
  ) {
    if (this.#submitting) return { error: "busy" };
    const offer = this.#offers.get(handle);
    if (!offer || id !== offer.row.id || offer.expires < Date.now())
      return { error: "changed" };
    this.#offers.delete(handle);
    this.#submitting = true;
    try {
      const prior = await activity(shelf, signal).catch(() => undefined);
      if (!prior) return { error: "checks" };
      if (
        prior.some(
          (j) =>
            j.id === id && !["cancelled", "failed", "error"].includes(j.state),
        )
      )
        return { error: "duplicate" };
      const payload: Row = {};
      for (const k of [
        "source",
        "source_id",
        "title",
        "format",
        "size_bytes",
        "extra",
        "download_url",
        "protocol",
        "seeders",
        "leechers",
        "info_url",
        "filename",
      ]) {
        if (Object.hasOwn(offer.raw, k)) payload[k] = offer.raw[k];
      }
      const { media, author, language } = offer.row;
      // Failures after this point are uncertain. Never replay a POST.
      const response = await shelf.json("releases/download", signal, {
        ...payload,
        content_type: media,
        author,
        language,
      });
      return { queued: response.status === "queued" };
    } finally {
      this.#submitting = false;
    }
  }
}

export function configuredRelay(env: NodeJS.ProcessEnv) {
  if (!env.ABS_URL && !env.SHELFMARK_URL) return env.FOLIO_RELAY || undefined;
  if (env.FOLIO_RELAY)
    throw Error("Choose either built-in providers or a custom relay.");
  return new Providers(env);
}
