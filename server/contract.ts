import { z } from "zod";

const id = z
  .string()
  .min(1)
  .max(160)
  .regex(/^[a-zA-Z0-9_-]+$/);
const device = z
  .string()
  .min(1)
  .max(80)
  .describe("Only the fixed device 'default' is supported.")
  .optional();
export const parameters = {
  search_books: z.strictObject({
    q: z.string().trim().max(150).default(""),
    scope: z.enum(["all", "library", "discover"]).default("all"),
    media_type: z.enum(["all", "ebook", "audiobook"]).default("all"),
    limit: z.int().min(1).max(100).default(10),
  }),
  get_book_details: z.strictObject({ book_id: id }),
  acquire_book: z.strictObject({
    book_id: id,
    edition_id: id.optional(),
    exclude_edition_ids: z.array(id).max(100).optional(),
    send_to_kindle: z.boolean().optional(),
    kindle_device_id: device,
    allow_duplicate: z.boolean().optional(),
  }),
  send_book_to_kindle: z.strictObject({
    book_id: id,
    format: z.string().min(1).max(12).optional(),
    kindle_device_id: device,
  }),
  get_job_status: z.strictObject({ job_id: id }),
};
export type Tool = keyof typeof parameters;
export const descriptions: Record<Tool, string> = {
  search_books:
    "Search owned books first and optionally query configured sources. Search results contain short-lived offer IDs.",
  get_book_details:
    "Inspect a library record or a recent search offer, its formats and alternative editions.",
  acquire_book:
    "Request the selected or recommended edition. Confirm the acquisition with the user first. Optional Kindle email follows a verified ebook import.",
  send_book_to_kindle:
    "Submit an owned ebook to the configured Kindle email. Confirm with the user first. Acceptance does not confirm device delivery.",
  get_job_status:
    "Read the latest progress and recovery details for one accepted job.",
};
export const editionSchema = z.strictObject({
  id,
  format: z.string(),
  language: z.string(),
  size_bytes: z.number(),
  label: z.string(),
});
const kind = z.enum(["ebook", "audiobook"]);
const summary = z.strictObject({
  id,
  title: z.string(),
  authors: z.array(z.string()),
  media_type: kind,
  ownership: z.enum(["owned", "acquirable"]),
  formats: z.array(z.string()),
  rating: z.number().nullable(),
  narrator: z.string().nullable(),
  duration_seconds: z.number().nullable(),
});
const job = z.strictObject({
  job_id: id,
  type: z.enum(["acquire", "acquire_and_send", "send_to_kindle"]),
  book_id: id,
  resulting_library_book_id: id.nullable(),
  status: z.enum([
    "queued",
    "downloading",
    "importing",
    "delivering",
    "completed",
    "failed",
  ]),
  progress_percent: z.number().min(0).max(100).nullable(),
  stage_label: z.string(),
  updated_at: z.iso.datetime(),
  error: z
    .strictObject({
      code: z.string(),
      message: z.string(),
      failed_edition_id: id.nullable(),
      next_recommended_edition_id: id.nullable(),
    })
    .nullable(),
});
export type JobStatus = z.infer<typeof job>;
export const responses = {
  BookSummary: summary,
  BookDetail: summary.extend({
    description: z.string().nullable(),
    series: z.string().nullable(),
    series_index: z.number().nullable(),
    can_send_to_kindle: z.boolean(),
    audiobookshelf_url: z.string().nullable(),
    recommended_edition: editionSchema.nullable(),
    editions: z.array(editionSchema),
    alternate_media_match: summary.nullable(),
  }),
  SearchResults: z.strictObject({
    owned: z.array(summary),
    acquirable: z.array(summary),
    partial: z.boolean().optional(),
  }),
  JobStatus: job,
  Error: z.object({ message: z.string(), existing_book_id: id.optional() }),
};
export const output: Record<Tool, keyof typeof responses> = {
  search_books: "SearchResults",
  get_book_details: "BookDetail",
  acquire_book: "JobStatus",
  send_book_to_kindle: "JobStatus",
  get_job_status: "JobStatus",
};
