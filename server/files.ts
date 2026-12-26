import { Readable } from "node:stream";
import { parse } from "content-disposition";
import { mime, type Original } from "./catalog.ts";
import { get, readAll, type Credentials } from "./upstream.ts";
import { Fault, type Config } from "./security.ts";
export function filename(raw: string, format: string) {
  const stem = raw
    .normalize("NFC")
    .replace(/\.[^.]{1,7}$/, "")
    .replace(/[\x00-\x1f\x7f/\\:*?"<>|\u202a-\u202e\u2066-\u2069]/g, " ")
    .replace(/\.{2,}/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+/, "");
  return (Array.from(stem).slice(0, 60).join("") || "Book") + "." + format;
}
export async function original(
  c: Config,
  cred: Credentials,
  f: Original,
  title: string,
  signal: AbortSignal,
  limit = Infinity,
) {
  if ((f.size || 0) > limit)
    throw new Fault("This file is too large. Download it instead.", 413);
  const p = await get(c, cred, f.url, signal, true);
  try {
    const type = (p.headers.get("content-type") || "")
      .split(";")[0]
      .toLowerCase();
    const expected = mime[f.format];
    if (
      !expected ||
      ![
        expected,
        "application/octet-stream",
        ...(["epub", "cbz"].includes(f.format) ? ["application/zip"] : []),
        ...(f.format === "azw3"
          ? ["application/x-mobi8-ebook", "application/x-mobipocket-ebook"]
          : []),
      ].includes(type)
    )
      throw new Fault("Calibre returned an unexpected file type.", 502);
    if (Number(p.headers.get("content-length")) > limit)
      throw new Fault("This file is too large. Download it instead.", 413);
    let name = filename(title + "." + f.format, f.format);
    try {
      const raw = parse(p.headers.get("content-disposition") || "").parameters
        .filename;
      if (raw) name = filename(raw, f.format);
    } catch {}
    let prefix: Buffer = Buffer.alloc(0);
    while (prefix.length < 100) {
      const part = await p.bytes.next();
      if (part.done) break;
      prefix = Buffer.concat([prefix, part.value]);
    }
    if (prefix.length < 5) throw new Fault("The book file is incomplete.", 502);
    const good =
      f.format === "pdf"
        ? prefix.subarray(0, 5).toString() === "%PDF-"
        : f.format === "fb2"
          ? /<FictionBook\b/.test(prefix.toString())
          : ["azw3", "mobi"].includes(f.format)
            ? prefix.subarray(60, 68).toString() === "BOOKMOBI"
            : prefix.readUInt32LE(0) === 0x04034b50 &&
              (f.format !== "epub" || prefix.includes("application/epub+zip"));
    if (!good)
      throw new Fault("Calibre did not return a valid book file.", 502);
    async function* body() {
      try {
        yield prefix;
        yield* p.bytes;
      } finally {
        p.stop();
      }
    }
    return {
      name,
      type: expected,
      stream: () => Readable.from(body()),
      buffer: () => readAll({ ...p, bytes: body() }, limit),
      cancel: p.stop,
    };
  } catch (e) {
    p.stop();
    throw e;
  }
}
export async function cover(
  c: Config,
  cred: Credentials,
  url: string,
  signal: AbortSignal,
) {
  const p = await get(c, cred, url, signal);
  const type = (p.headers.get("content-type") || "")
      .split(";")[0]
      .toLowerCase(),
    data = await readAll(p, 5 * 1024 * 1024);
  const sig = data.subarray(0, 12).toString("hex");
  if (!(
    (type === "image/png" && sig.startsWith("89504e470d0a1a0a")) ||
    (type === "image/jpeg" && sig.startsWith("ffd8ff")) ||
    (type === "image/webp" &&
      sig.startsWith("52494646") &&
      sig.endsWith("57454250")) ||
    (type === "image/gif" && sig.startsWith("47494638"))
  ))
    throw new Fault("No cover available.", 404);
  return { type, data };
}
