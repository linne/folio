import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  generateVAPIDKeys,
  sendNotification,
  type PushSubscription,
} from "web-push";
import { fold } from "../client/shared/model.ts";
import type {
  Preferences,
  Job,
  Item,
  Edition,
  Phase,
  Results,
  Integrations as State,
} from "../client/private/types.ts";
import { Fault, hash, seal, unseal } from "./security.ts";
import type { LibraryIndex } from "./index.ts";
import { Audio } from "./audio.ts";
import { edition as toCandidate } from "../client/private/collection.ts";
import { call } from "./bridge.ts";

type Update = Item & {
  at: number;
  state: string;
  progress?: number;
  indexed?: boolean;
  album?: string;
  destination?: number;
};
const defaults: Preferences = {
  audio: true,
  find: true,
  language: "en",
  ebook: "epub",
  audiobook: "m4b",
};
const day = 86400000;
const failures: Record<string, string> = {
  busy: "Another request is being checked. Wait a moment.",
  changed: "This edition expired. Search again.",
  storage: "Check storage space and mounts before trying again.",
  sync: "The transfer service needs attention.",
  duplicate: "Already in Shelfmark. Check Activity before trying again.",
  account: "This edition exceeds the current tracker limits.",
  checks: "Couldn’t verify eligibility or storage. Nothing submitted.",
  edition: "Files don’t match the selected edition. Choose another.",
};
function clean(s: string) {
  return fold(s)
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}
export function identity(r: Item) {
  return r.author && clean(r.author)
    ? JSON.stringify([r.media, clean(r.title), clean(r.author)])
    : r.id;
}
export function phase(row: Update, now = Date.now()): Phase {
  if (["error", "cancelled", "failed"].includes(row.state)) return "failed";
  if (row.state === "complete" || row.indexed)
    return now - row.at * 1000 > day ? "attention" : "importing";
  if (row.state === "transfer") return "transfer";
  if (row.state === "downloading") return "downloading";
  if (["queued", "locating", "resolving"].includes(row.state)) return "queued";
  return "unknown";
}
function approvedPush(v: PushSubscription) {
  try {
    const u = new URL(v.endpoint);
    return (
      typeof v.endpoint === "string" &&
      v.endpoint.length < 2048 &&
      u.protocol === "https:" &&
      !u.port &&
      !u.username &&
      !u.password &&
      !u.hash &&
      [
        "web.push.apple.com",
        "fcm.googleapis.com",
        "updates.push.services.mozilla.com",
      ].includes(u.hostname) &&
      /^[\w-]{87}$/.test(v.keys.p256dh) &&
      /^[\w-]{22}$/.test(v.keys.auth)
    );
  } catch {
    return false;
  }
}

export class Integrations {
  lib: LibraryIndex;
  audio: Audio;
  #timer?: NodeJS.Timeout;
  #checking?: Promise<void>;
  changed?: () => void;
  #submissions = new Set<Promise<Job>>();
  #closed = false;
  #lastRefresh = 0;
  #lastPoll = 0;
  #audioKey = "";
  #ebookKey = "";
  #index = new Map<string, string | null>();
  #offers = new Map<
    string,
    { session: string; expires: number; edition: Edition; consumed?: boolean }
  >();
  #keys: { publicKey: string; privateKey: string };
  constructor(lib: LibraryIndex) {
    this.lib = lib;
    this.audio = new Audio(lib);
    lib.db.exec(
      "CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY, record TEXT);CREATE TABLE IF NOT EXISTS devices(id TEXT PRIMARY KEY,session TEXT,secret TEXT)",
    );
    this.#keys = this.keys();
    for (const j of this.jobs())
      if (j.phase === "checking")
        this.save({ ...j, phase: "unknown", updated: Date.now() });
    this.#timer = setInterval(() => this.tick(), 15000).unref();
    this.tick();
  }
  keys() {
    const existing = this.lib.value("vapid", "");
    if (existing) return unseal(this.lib.c.key, existing);
    const keys = generateVAPIDKeys();
    this.lib.set("vapid", seal(this.lib.c.key, keys));
    return keys;
  }
  ready() {
    return !!this.lib.value("connection", "") && !this.#closed;
  }
  get capabilities() {
    const provider = this.lib.c.relay;
    return typeof provider === "object"
      ? provider.capabilities
      : { audio: true, find: true };
  }
  get prefs() {
    const p = this.lib.value<Preferences>("integrations", defaults),
      available = this.capabilities;
    return {
      ...p,
      audio: available.audio && p.audio,
      find: available.find && p.find,
    };
  }
  resetOffers() {
    this.#offers.clear();
    const provider = this.lib.c.relay;
    if (typeof provider === "object") provider.reset();
  }
  jobs(): Job[] {
    return this.lib.db
      .prepare("SELECT record FROM jobs")
      .all()
      .map((r) => JSON.parse(String(r.record)))
      .sort((a, b) => b.created - a.created);
  }
  save(j: Job) {
    this.lib.db
      .prepare("INSERT OR REPLACE INTO jobs VALUES(?,?)")
      .run(j.id, JSON.stringify(j));
  }
  state(session: string): State {
    const lib = this.lib,
      prefs = this.prefs;
    return {
      prefs,
      available: this.capabilities,
      count: prefs.audio ? this.audio.count : 0,
      audioChecked: lib.value("audioChecked", 0),
      audioError: prefs.audio && lib.value("audioError", false),
      audioRevision: this.audio.revision,
      revision: lib.revision,
      syncing: !!this.audio.pending,
      shelfError: prefs.find && lib.value("shelfError", false),
      jobs: prefs.find ? this.jobs() : [],
      key: this.#keys.publicKey,
      subscribed: !!lib.db
        .prepare("SELECT 1 FROM devices WHERE session=?")
        .get(session),
    };
  }
  forget(session: string) {
    this.lib.db.prepare("DELETE FROM devices WHERE session=?").run(session);
    for (const [id, x] of this.#offers)
      if (x.session === session) this.#offers.delete(id);
  }
  clear() {
    this.resetOffers();
    this.#index.clear();
    this.#audioKey = this.#ebookKey = "";
    this.lib.db.exec(
      "DELETE FROM audio; DELETE FROM devices; DELETE FROM jobs",
    );
    this.audio.attempted = 0;
    this.#keys = this.keys();
  }
  async close() {
    this.#closed = true;
    clearInterval(this.#timer);
    await Promise.allSettled([
      this.audio.pending,
      this.#checking,
      ...this.#submissions,
    ]);
  }
  async notify(phase: Phase) {
    if (this.#closed || !this.prefs.find) return;
    const devices = this.lib.db
      .prepare(
        "SELECT d.id,d.secret FROM devices d JOIN sessions s ON d.session=s.id WHERE s.expires>?",
      )
      .all(Date.now());
    await Promise.allSettled(
      devices.map(async (d) => {
        const sub: PushSubscription = unseal(this.lib.c.key, String(d.secret));
        if (!approvedPush(sub)) return;
        try {
          await sendNotification(
            sub,
            JSON.stringify({ ready: phase === "ready" }),
            {
              TTL: 1800,
              timeout: 10000,
              vapidDetails: {
                ...this.#keys,
                subject: "https://github.com/linne/folio",
              },
            },
          );
        } catch (e) {
          if (
            !this.#closed &&
            [404, 410].includes((e as { statusCode: number }).statusCode)
          )
            this.lib.db.prepare("DELETE FROM devices WHERE id=?").run(d.id);
        }
      }),
    );
  }
  #rebuild() {
    if (
      this.#ebookKey === this.lib.revision &&
      this.#audioKey === this.audio.revision
    )
      return;
    this.#index.clear();
    const put = (key: string, id: string) =>
      this.#index.set(
        key,
        this.#index.has(key) && this.#index.get(key) !== id ? null : id,
      );
    for (const r of this.lib.db
      .prepare("SELECT id,title,author,record FROM books")
      .all()) {
      const b = JSON.parse(String(r.record)),
        id = String(r.id);
      if (r.author)
        put(
          identity({
            id,
            title: String(r.title),
            author: String(r.author),
            media: "ebook",
            format: "",
          }),
          id,
        );
      for (const f of b.formats) {
        const no = new URL(f.url).pathname.match(
          /\/opds\/download\/(\d+)\//,
        )?.[1];
        if (no) put("c:" + no, id);
      }
    }
    for (const r of this.lib.db
      .prepare("SELECT id,title,author,album FROM audio")
      .all()) {
      const id = String(r.id);
      put("a:" + r.album, id);
      if (r.author)
        put(
          identity({
            id,
            title: String(r.title),
            author: String(r.author),
            media: "audiobook",
            format: "",
          }),
          id,
        );
    }
    this.#ebookKey = this.lib.revision;
    this.#audioKey = this.audio.revision;
  }
  match(r: Item, receipt?: Update) {
    this.#rebuild();
    return (
      this.#index.get(
        receipt?.destination
          ? "c:" + receipt.destination
          : receipt?.album
            ? "a:" + receipt.album
            : identity(r),
      ) || undefined
    );
  }
  tick(force = false) {
    if (!this.ready()) return;
    const prefs = this.prefs;
    if (prefs.audio) this.audio.sync(force);
    if (!prefs.find || this.#checking) return;
    const active = this.jobs().some(
      (j) => j.mine && !["ready", "failed", "attention"].includes(j.phase),
    );
    if (!force && Date.now() - this.#lastPoll < (active ? 12000 : 55000))
      return;
    this.#lastPoll = Date.now();
    const lib = this.lib,
      signal = lib.controller.signal;
    lib.db
      .prepare(
        "DELETE FROM devices WHERE session NOT IN (SELECT id FROM sessions WHERE expires>?)",
      )
      .run(Date.now());
    this.#checking = call<Update[]>(lib.c.relay!, "activity", {}, signal)
      .then((rows) => {
        if (signal.aborted || !this.prefs.find) return;
        this.merge(rows);
        lib.set("shelfError", false);
      })
      .catch(() => {
        if (!signal.aborted) lib.set("shelfError", true);
      })
      .finally(() => (this.#checking = undefined));
  }
  merge(rows: Update[]) {
    const now = Date.now(),
      local = new Map(this.jobs().map((x) => [x.id, x])),
      events: Phase[] = [];
    let audio = false,
      ebook = false;
    this.lib.transaction(() => {
      for (const r of rows) {
        if (
          !r.title ||
          !["ebook", "audiobook"].includes(r.media) ||
          !/^[0-9a-f]{64}$/.test(r.id)
        )
          continue;
        const previous = local.get(r.id);
        // Ignore an old terminal event when a newer request is still being checked.
        if (
          previous?.mine &&
          r.at * 1000 < previous.created - 30000 &&
          !previous.book
        )
          continue;
        const media = r.media,
          base = phase(r, now);
        if (!previous && base === "attention" && now - r.at * 1000 > 30 * day)
          continue;
        const match =
          media === "ebook" || this.prefs.audio ? this.match(r, r) : undefined;
        const book = match && match !== previous?.priorBook ? match : undefined;
        const next: Phase =
          book && base !== "failed"
            ? "ready"
            : !previous?.mine && base === "attention"
              ? "unverified"
              : base;
        const j: Job = {
          id: r.id,
          title: r.title,
          author: r.author,
          media,
          format: r.format,
          mine: previous?.mine || false,
          dismissed: previous?.dismissed,
          alternatives: previous?.alternatives,
          priorBook: previous?.priorBook,
          prepareKindle: previous?.prepareKindle,
          code: next === "failed" ? r.state : undefined,
          created: previous?.created || Math.round(r.at * 1000),
          updated: previous?.phase === next ? previous.updated : now,
          phase: next,
          book: next === "ready" ? book : undefined,
          progress:
            next === "downloading" && typeof r.progress === "number"
              ? Math.min(100, Math.max(0, Math.round(r.progress)))
              : undefined,
        };
        if (next === "failed")
          j.reason =
            r.state === "cancelled"
              ? "Cancelled in Shelfmark"
              : "Shelfmark reported a failure.";
        if (next === "attention")
          j.reason = "Import not verified. Check the destination library.";
        if (
          j.mine &&
          next !== previous?.phase &&
          ["ready", "attention", "failed"].includes(next)
        )
          events.push(next);
        if (next === "importing" && (j.mine || now - j.created < 3600000)) {
          if (media === "audiobook") audio = true;
          else ebook = true;
        }
        if (JSON.stringify(j) !== JSON.stringify(previous)) this.save(j);
        local.delete(r.id);
      }
      for (const j of local.values()) {
        if (
          !(j.mine && !j.dismissed && j.phase === "failed") &&
          now - j.created > 30 * day &&
          ["failed", "ready", "attention", "unverified", "unknown"].includes(
            j.phase,
          )
        ) {
          this.lib.db.prepare("DELETE FROM jobs WHERE id=?").run(j.id);
          continue;
        }
        if (
          ["failed", "ready", "checking", "attention", "unverified"].includes(
            j.phase,
          )
        )
          continue;
        const book =
          j.media === "audiobook" && !this.prefs.audio
            ? undefined
            : this.match(j);
        if (
          (book && book !== j.priorBook) ||
          (now - j.updated > 180000 && j.phase !== "unknown")
        ) {
          const next = book && book !== j.priorBook ? "ready" : "unknown";
          if (j.mine) events.push(next);
          this.save({
            ...j,
            book: next === "ready" ? book : undefined,
            phase: next,
            updated: now,
          });
        }
      }
    });
    if ((audio || ebook) && now - this.#lastRefresh > 90000) {
      this.#lastRefresh = now;
      if (audio && this.prefs.audio) this.audio.sync(true);
      if (ebook && now - this.lib.checked > 80000) this.lib.start();
    }
    this.changed?.();
    for (const event of new Set(events)) void this.notify(event);
  }
  requireFind() {
    if (!this.ready() || !this.prefs.find)
      throw new Fault("Enable Find more in Settings.", 403);
  }
  async search(q: string, session: string) {
    this.requireFind();
    if (
      typeof q !== "string" ||
      q.trim().length < 2 ||
      q.length > 150 ||
      /[\x00-\x1f]/.test(q)
    )
      throw new Fault("Enter a title or author.");
    const signal = this.lib.controller.signal;
    const data = await call<Results & { busy?: boolean }>(
      this.lib.c.relay!,
      "search",
      typeof this.lib.c.relay === "string"
        ? { q: q.trim() }
        : { q: q.trim(), audio: this.prefs.audio },
      signal,
    ).catch(() => {
      throw new Fault(
        "Can’t reach Shelfmark search. Check the connection and try again.",
        503,
      );
    });
    this.requireFind();
    if (data.busy)
      throw new Fault("Another search is running. Wait a moment.", 409);
    for (const [k, x] of this.#offers)
      if (x.expires < Date.now()) this.#offers.delete(k);
    const rows = data.rows
      .filter((r) => this.prefs.audio || r.media === "ebook")
      .map((r) => {
        const edition = { ...r, book: this.match(r) };
        this.#offers.set(session + ":" + edition.handle, {
          session,
          expires: Date.now() + 590000,
          edition,
        });
        return edition;
      });
    while (this.#offers.size > 2200)
      this.#offers.delete(this.#offers.keys().next().value!);
    return { rows, partial: data.partial };
  }
  offers(session: string) {
    const rows = new Map<string, Edition>();
    for (const x of this.#offers.values())
      if (
        x.expires > Date.now() &&
        x.session === session &&
        (this.prefs.audio || x.edition.media === "ebook")
      )
        rows.set(x.edition.id, x.edition);
    return [...rows.values()];
  }
  async submit(
    handle: string,
    session: string,
    confirm: boolean,
    prepareKindle = false,
  ) {
    return this.begin(handle, session, confirm, { prepareKindle }).settled;
  }
  begin(
    handle: string,
    session: string,
    confirm: boolean,
    options: { prepareKindle?: boolean; allowDuplicate?: boolean } = {},
  ) {
    this.requireFind();
    const offer = this.#offers.get(session + ":" + handle);
    if (
      confirm !== true ||
      !offer ||
      offer.consumed ||
      offer.session !== session ||
      offer.expires < Date.now()
    )
      throw new Fault(
        "Confirm a current edition. Search again if it expired.",
        409,
      );
    const r = offer.edition;
    const existing = this.match(r);
    if (r.media === "audiobook" && !this.prefs.audio)
      throw new Fault("Enable audiobooks first.", 409);
    if (
      (existing && !options.allowDuplicate) ||
      this.jobs().some(
        (j) =>
          j.id === r.id ||
          (identity(j) === identity(r) &&
            j.phase !== "failed" &&
            !(options.allowDuplicate && j.phase === "ready")),
      )
    )
      throw new Fault(
        "Already in your library or downloads. Check its status.",
        409,
      );
    const alternatives = this.offers(session)
      .filter((other) => identity(other) === identity(r))
      .map(toCandidate)
      .slice(0, 100);
    // Retain the group anchor for detail and alternate-edition requests until
    // expiry. Consuming a handle still makes it unusable for another POST.
    offer.consumed = true;
    const job: Job = {
      id: r.id,
      title: r.title,
      author: r.author,
      format: r.format,
      media: r.media,
      created: Date.now(),
      updated: Date.now(),
      mine: true,
      alternatives,
      priorBook: existing,
      prepareKindle: r.media === "ebook" && options.prepareKindle === true,
      phase: "checking",
    };
    this.save(job);
    const settled = this.#submit(job, handle);
    this.#submissions.add(settled);
    const done = () => {
      this.#submissions.delete(settled);
      if (!this.#closed) this.changed?.();
    };
    void settled.then(done, done);
    return { job, settled };
  }
  async #submit(job: Job, handle: string) {
    const signal = this.lib.controller.signal;
    const result = await call<{ queued?: boolean; error?: string }>(
      this.lib.c.relay!,
      "submit",
      { id: job.id, handle },
      signal,
    ).catch(() => ({ queued: false, error: undefined }));
    signal.throwIfAborted();
    const current = this.jobs().find((j) => j.id === job.id);
    if (current && current.phase !== "checking") return current;
    job.updated = Date.now();
    job.phase = result.queued ? "queued" : result.error ? "failed" : "unknown";
    if (result.error) {
      job.code = Object.hasOwn(failures, result.error)
        ? result.error
        : "checks";
      job.reason = failures[job.code];
    }
    this.save(job);
    if (job.phase !== "queued") void this.notify(job.phase);
    this.#lastPoll = 0;
    return job;
  }
  routes(api: FastifyInstance, sid: (req: FastifyRequest) => string) {
    api.get("/integrations", async (req) => {
      this.tick();
      return this.state(sid(req));
    });
    api.patch<{ Body: Preferences }>("/integrations", async (req) => {
      const p = req.body;
      if (
        !p ||
        typeof p.audio !== "boolean" ||
        typeof p.find !== "boolean" ||
        !["en", "de", "any"].includes(p.language) ||
        !["epub", "pdf"].includes(p.ebook) ||
        !["m4b", "mp3"].includes(p.audiobook)
      )
        throw new Fault("Invalid preferences.");
      const { audio, find, language, ebook, audiobook } = p;
      const previous = this.lib.value<Preferences>("integrations", defaults);
      const available = this.capabilities;
      this.lib.set("integrations", {
        audio: available.audio ? audio : previous.audio,
        find: available.find ? find : previous.find,
        language,
        ebook,
        audiobook,
      });
      if (!this.prefs.find) {
        this.resetOffers();
        this.lib.db.exec("DELETE FROM devices");
      }
      this.tick(true);
      return this.state(sid(req));
    });
    api.post<{ Body: { q: string } }>(
      "/find",
      { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
      (req) => this.search(req.body?.q, sid(req)),
    );
    api.post<{ Params: { id: string } }>(
      "/downloads/:id/dismiss",
      async (req) => {
        const job = this.jobs().find((j) => j.id === req.params.id);
        if (
          !job ||
          !job.mine ||
          !["failed", "unknown", "attention", "unverified"].includes(job.phase)
        )
          throw new Fault("No failure to dismiss.", 409);
        this.save({ ...job, dismissed: true });
        return { ok: true };
      },
    );
    api.post<{
      Body: { handle: string; confirm: boolean; prepareKindle?: boolean };
    }>(
      "/downloads",
      { config: { rateLimit: { max: 6, timeWindow: "1 minute" } } },
      (req) =>
        this.submit(
          req.body?.handle,
          sid(req),
          req.body?.confirm,
          req.body?.prepareKindle,
        ),
    );
    api.post<{ Body: PushSubscription }>("/notifications", async (req) => {
      this.requireFind();
      if (!approvedPush(req.body)) throw new Fault("Unsupported push service.");
      const id = sid(req);
      this.lib.transaction(() => {
        this.lib.db.prepare("DELETE FROM devices WHERE session=?").run(id);
        this.lib.db
          .prepare("INSERT OR REPLACE INTO devices VALUES(?,?,?)")
          .run(hash(req.body.endpoint), id, seal(this.lib.c.key, req.body));
      });
      return this.state(id);
    });
    api.delete("/notifications", async (req) => {
      const id = sid(req);
      this.lib.db.prepare("DELETE FROM devices WHERE session=?").run(id);
      return this.state(id);
    });
  }
}
