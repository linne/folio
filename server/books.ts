import type { z } from "zod";
import type { LibraryIndex } from "./index.ts";
import { identity, type Integrations } from "./integrations.ts";
import { Fault } from "./security.ts";
import { parameters, type Tool } from "./contract.ts";
import { Operations, preferences, requireMail, fileFor } from "./operations.ts";
import { library, results, sameTitle } from "../client/private/collection.ts";
import type { Edition } from "../client/shared/types.ts";
import type { Volume } from "../client/shared/v2/domain.ts";
import { formats } from "../client/shared/v2/domain.ts";
import {
  selectBestEdition,
  buildHumanLabel,
  type EditionCandidate,
} from "../client/shared/v2/ranker.ts";

export class Duplicate extends Fault {
  existing_book_id: string;
  constructor(id: string) {
    super("Already in your library in this format.", 409);
    this.existing_book_id = id;
  }
}
const session = "folio-api-v1";
const formatEdition = (e: EditionCandidate) => ({
  id: e.id,
  format: e.format,
  language: e.language,
  size_bytes: e.sizeBytes,
  label: buildHumanLabel(e),
});
const summary = (v: Volume) => ({
  id: v.id,
  title: v.title,
  authors: v.authors,
  media_type: v.kind,
  ownership: v.added ? "owned" : "acquirable",
  formats: v.added
    ? formats(v)
    : Array.from(new Set(v.editions.map((e) => e.format))),
  rating: v.rating,
  narrator: v.narrator ?? null,
  duration_seconds: v.duration ?? null,
});
export class Books {
  lib: LibraryIndex;
  manager?: Integrations;
  operations: Operations;
  constructor(lib: LibraryIndex, manager?: Integrations) {
    this.lib = lib;
    this.manager = manager;
    this.operations = new Operations(lib, manager);
  }
  owned(id: string) {
    const i = this.manager;
    if (id.startsWith("a-")) {
      if (!i?.prefs.audio) throw new Fault("Audiobook unavailable.", 404);
      return library([i.audio.public(id, i.audio.read(id, true), true)])[0];
    }
    return library([this.lib.public(this.lib.book(id), id, true)])[0];
  }
  available() {
    if (!this.manager?.ready() || !this.manager.prefs.find) return [];
    return this.manager.offers(session);
  }
  offer(id: string) {
    const rows = this.available();
    const seed = rows.find((x) => "offer-" + x.id === id);
    if (!seed) throw new Fault("Offer expired. Search again.", 404);
    const group = rows.filter((r) => sameTitle(seed, r));
    const volume = results(
      group.map((r) => ({ ...r, book: undefined })),
      [],
    )[0];
    return { volume: { ...volume, id }, group, seed };
  }
  async search(a: z.infer<typeof parameters.search_books>) {
    const i = this.manager;
    const owned: ReturnType<typeof summary>[] = [];
    if (
      a.scope !== "discover" &&
      (a.media_type !== "audiobook" || i?.prefs.audio)
    ) {
      let after: string | undefined;
      do {
        const page = i?.prefs.audio
          ? i.audio.page(a.q, "newest", after, a.media_type)
          : this.lib.page(a.q, "newest", after);
        owned.push(...library(page.books).map(summary));
        after = page.next;
      } while (after && owned.length < a.limit);
      owned.splice(a.limit);
    }
    let partial = false;
    const acquirable: ReturnType<typeof summary>[] = [];
    if (
      a.scope !== "library" &&
      a.q.length >= 2 &&
      i?.prefs.find &&
      i.ready()
    ) {
      try {
        const r = await i.search(a.q, session);
        partial = r.partial;
        acquirable.push(
          ...results(
            r.rows.filter(
              (x) => a.media_type === "all" || x.media === a.media_type,
            ),
            [],
          )
            .slice(0, a.limit)
            .map(summary),
        );
      } catch (e) {
        if (a.scope === "discover") throw e;
        partial = true;
      }
    }
    return { owned, acquirable, ...(partial ? { partial: true } : {}) };
  }
  alternate(v: Volume) {
    const i = this.manager;
    if (!i || !v.authors.length || !i.prefs.audio) return null;
    const other = {
      title: v.title,
      author: v.authors.join(", "),
      media: v.kind === "ebook" ? ("audiobook" as const) : ("ebook" as const),
      id: "",
      format: "",
    };
    const id = i.match(other);
    if (id) return summary(this.owned(id));
    const choices = results(
      this.available().filter((r) => identity(r) === identity(other)),
      [],
    );
    return choices.length === 1 ? summary(choices[0]) : null;
  }
  best(v: Volume, exclude: string[] = []) {
    if (!this.manager || !v.editions.length) return;
    const failed = this.manager
      .jobs()
      .filter((j) => j.phase === "failed")
      .map((j) => j.id);
    return selectBestEdition(v.editions, preferences(this.manager), [
      ...failed,
      ...exclude,
    ])?.edition;
  }
  details(id: string) {
    const offer = id.startsWith("offer-") ? this.offer(id) : undefined;
    const match = offer && this.manager?.match(offer.seed);
    const v = match ? this.owned(match) : (offer?.volume ?? this.owned(id));
    const best = this.best(v);
    return {
      ...summary(v),
      description: v.summary ?? null,
      series: v.series ?? null,
      series_index: v.seriesIndex ?? null,
      can_send_to_kindle:
        !!this.lib.c.mail &&
        v.kind === "ebook" &&
        summary(v).formats.some((f) => ["epub", "pdf"].includes(f)),
      audiobookshelf_url: v.audiobookUrl ?? null,
      recommended_edition: best ? formatEdition(best) : null,
      editions: v.editions.map(formatEdition),
      alternate_media_match: this.alternate(v),
    };
  }
  async acquire(a: z.infer<typeof parameters.acquire_book>) {
    const i = this.manager;
    let id = a.book_id;
    if (!id.startsWith("offer-")) {
      const v = this.owned(id);
      if (v.kind === "audiobook" && a.send_to_kindle)
        throw new Fault("Audiobooks cannot be sent to Kindle.", 422);
      if (!a.allow_duplicate) throw new Duplicate(id);
      if (!i) throw new Fault("Configure Shelfmark first.", 422);
      const r = await i.search(v.title.slice(0, 150), session);
      const row = r.rows.find((x) => x.book === id && x.media === v.kind);
      if (!row) throw new Fault("No matching offer was verified.", 422);
      id = "offer-" + row.id;
    }
    if (!i) throw new Fault("Configure Shelfmark first.", 422);
    const { volume, group, seed } = this.offer(id);
    if (volume.kind === "audiobook" && a.send_to_kindle)
      throw new Fault("Audiobooks cannot be sent to Kindle.", 422);
    const existing = i.match(seed);
    if (existing && !a.allow_duplicate) throw new Duplicate(existing);
    if (a.kindle_device_id && !a.send_to_kindle)
      throw new Fault("Select Kindle delivery to specify a device.", 422);
    if (a.send_to_kindle) requireMail(this.lib, a.kindle_device_id);
    const exclude = a.exclude_edition_ids ?? [];
    const choice = a.edition_id ?? this.best(volume, exclude)?.id;
    const row = group.find((r) => r.id === choice && !exclude.includes(r.id));
    if (!row || (a.send_to_kindle && !["epub", "pdf"].includes(row.format)))
      throw new Fault(
        "No eligible edition. Search again or choose another edition.",
        422,
      );
    const { job } = i.begin(row.handle, session, true, {
      allowDuplicate: a.allow_duplicate,
    });
    const op = this.operations.create(
      a.send_to_kindle ? "acquire_and_send" : "acquire",
      a.book_id,
      job.id,
      exclude,
    );
    return op.public;
  }
  send(a: z.infer<typeof parameters.send_book_to_kindle>) {
    if (a.book_id.startsWith("offer-"))
      throw new Fault("Acquire the ebook first.", 422);
    const file = fileFor(this.lib, a.book_id, a.format);
    requireMail(this.lib, a.kindle_device_id);
    const op = this.operations.create("send_to_kindle", a.book_id);
    this.operations.deliver(op, a.book_id, file);
    return op.public;
  }
  async run(method: Tool, input: unknown) {
    const parse = <T extends z.ZodType>(schema: T) => {
      const r = schema.safeParse(input);
      if (!r.success)
        throw new Fault("Invalid parameters for " + method + ".", 422);
      return r.data;
    };
    switch (method) {
      case "search_books":
        return this.search(parse(parameters.search_books));
      case "get_book_details":
        return this.details(parse(parameters.get_book_details).book_id);
      case "acquire_book":
        return this.acquire(parse(parameters.acquire_book));
      case "send_book_to_kindle":
        return this.send(parse(parameters.send_book_to_kindle));
      case "get_job_status":
        return this.operations.get(parse(parameters.get_job_status).job_id);
    }
  }
}
