import { SaxesParser } from "saxes";
import { Parser } from "htmlparser2";
import { Fault, hash, scoped, type Config } from "./security.ts";
import { get, readAll, type Credentials } from "./upstream.ts";

export const mime: Record<string, string> = {
  epub: "application/epub+zip",
  pdf: "application/pdf",
  mobi: "application/x-mobipocket-ebook",
  azw3: "application/vnd.amazon.ebook",
  cbz: "application/vnd.comicbook+zip",
  fb2: "application/x-fictionbook+xml",
};
export type Identifiers = {
  goodreads?: string;
  isbn?: string;
  grrating?: string;
  grvotes?: string;
  conflict?: boolean;
};
export type Original = { url: string; format: string; size?: number };
export type Entry = {
  added?: number;
  series?: string;
  seriesIndex?: number;
  id: string;
  title: string;
  authors: string[];
  summary: string;
  cover?: string;
  formats: Original[];
  keys: Identifiers;
};
type Branch = { id: string; title: string; url: string };
type Page = {
  items: Entry[];
  nav: Branch[];
  next?: string;
  total?: number;
  empty: boolean;
};
type Element = {
  name: string;
  attrs: Record<string, string>;
  text: string;
  children: Element[];
  base: string;
};
const clean = (s: string) => s.replace(/\s+/gu, " ").trim();
function plain(text: string) {
  let out = "",
    skip = 0;
  const parser = new Parser({
    onopentag(tag) {
      if (["script", "style"].includes(tag)) skip++;
    },
    ontext(t) {
      if (!skip) out += t + " ";
    },
    onclosetag(t) {
      if (["script", "style"].includes(t)) skip--;
    },
  });
  parser.end(text);
  return clean(out).slice(0, 8000);
}
export function parse(
  xml: string,
  origin: string,
  pin: string,
  type: string,
): Page {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml))
    throw new Fault("Unsupported XML declarations.");
  const stack: Element[] = [];
  let root: Element | undefined,
    n = 0;
  const parser = new SaxesParser({ xmlns: true });
  parser.on("opentag", (tag) => {
    if (stack.length >= 36 || ++n > 130000)
      throw new Fault("Calibre feed is too complex.");
    if (
      !stack.length &&
      (tag.local !== "feed" || tag.uri !== "http://www.w3.org/2005/Atom")
    )
      throw new Fault(
        "Expected an OPDS catalog. Check the address or sign in again.",
      );
    const attrs = Object.fromEntries(
        Object.values(tag.attributes).map((a) => [a.name, a.value]),
      ),
      parent = stack.at(-1);
    const base = parent?.base ?? origin;
    const el: Element = {
      name: tag.local,
      attrs,
      text: "",
      children: [],
      base: attrs["xml:base"] ? scoped(pin, attrs["xml:base"], base) : base,
    };
    if (parent) parent.children.push(el);
    else root = el;
    stack.push(el);
  });
  const add = (s: string) => {
    if (stack.length) stack.at(-1)!.text += s;
  };
  parser.on("text", add);
  parser.on("cdata", add);
  parser.on("closetag", () => {
    const el = stack.pop()!;
    if (
      stack.length &&
      !["entry", "script", "style"].includes(el.name) &&
      stack.some((x) => ["summary", "content"].includes(x.name))
    )
      add(" " + el.text + " ");
  });
  try {
    parser.write(xml).close();
  } catch (e) {
    if (e instanceof Fault) throw e;
    throw new Fault("Calibre returned incomplete or invalid XML.");
  }
  const feed = root as Element | undefined;
  if (!feed) throw new Fault("Missing OPDS feed.");
  const all = (el: Element, name: string) =>
    el.children.filter((c) => c.name === name);
  const text = (el: Element, name: string) =>
    clean(all(el, name)[0]?.text || "");
  const url = (e: Element) => scoped(pin, e.attrs.href, e.base);
  const next = all(feed, "link").filter((l) => l.attrs.rel === "next");
  if (next.length > 1) throw new Fault("Ambiguous next page.");
  const total = text(feed, "totalResults");
  const result: Page = {
    nav: [],
    items: [],
    next: next[0] && url(next[0]),
    total: total ? Number(total) : undefined,
    empty:
      /kind\s*=\s*"?acquisition/i.test(type) ||
      /\/opds\/(?:new|books)(?:[/?]|$)/.test(origin),
  };
  for (const entry of all(feed, "entry")) {
    const links = all(entry, "link");
    const nav = links.find(
      (l) =>
        /application\/atom\+xml/i.test(l.attrs.type) &&
        (!l.attrs.rel || ["subsection", "alternate"].includes(l.attrs.rel)) &&
        !l.attrs.href?.includes("{"),
    );
    const id = text(entry, "id").replace(/^urn:uuid:/i, ""),
      title = text(entry, "title");
    if (
      nav &&
      !links.some((l) =>
        /opds-spec.org\/(?:image|acquisition)/.test(l.attrs.rel),
      )
    ) {
      result.nav.push({
        id: hash(id || url(nav)).slice(0, 20),
        title,
        url: url(nav),
      });
      continue;
    }
    if (!id || !title) throw new Fault("Missing stable book ID or title.");
    const keys: Identifiers = {};
    for (const field of entry.children) {
      const item = clean(field.text),
        kind = field.attrs["opf:scheme"] || field.attrs.scheme || "";
      const m = item.match(
        /^(?:urn:)?(isbn|goodreads|grrating|grvotes):(.+)$/i,
      );
      const key = (
        field.name === "identifier" ? m?.[1] || kind : field.name
      ).toLowerCase();
      if (["isbn", "goodreads", "grrating", "grvotes"].includes(key)) {
        const k = key as "goodreads" | "isbn" | "grrating" | "grvotes",
          value = m?.[2] || item;
        if (keys[k] && keys[k] !== value) keys.conflict = true;
        keys[k] = value;
      }
    }
    const formats: Original[] = [];
    let cover: string | undefined;
    for (const l of links) {
      const rel = l.attrs.rel || "",
        t = (l.attrs.type || "").split(";")[0].toLowerCase();
      if (
        /\/(?:image|thumbnail|cover|thumbnail_uri|cover_uri)$/.test(rel) &&
        (!t || t.startsWith("image/"))
      ) {
        if (!cover || /thumbnail/.test(rel)) cover = url(l);
      }
      if (
        !/^https?:\/\/opds-spec\.org\/acquisition(?:\/open-access)?$/.test(
          rel,
        ) ||
        l.children.some((x) => x.name === "indirectAcquisition")
      )
        continue;
      const name =
        Object.keys(mime).find((k) => mime[k] === t) ||
        (/^(?:application\/octet-stream|application\/x-zip-compressed|application\/zip|application\/x-mobi8-ebook|application\/x-mobipocket-ebook|application\/epub)$/.test(
          t,
        )
          ? l.attrs.href
              .match(/[/.](epub|azw3|mobi|pdf|cbz|fb2)\/?(?:\?|$)/i)?.[1]
              .toLowerCase()
          : undefined);
      if (!name || formats.some((f) => f.format === name)) continue;
      const size = Number(l.attrs.length);
      formats.push({
        url: url(l),
        format: name,
        size: Number.isSafeInteger(size) && size > 0 ? size : undefined,
      });
    }
    const field = (name: string) =>
      text(entry, name) ||
      all(entry, "meta").find((f) => f.attrs.name === "calibre:" + name)?.attrs
        .content;
    const series = field("series")?.trim().slice(0, 180);
    const number = field("series_index");
    result.items.push({
      ...(series
        ? {
            series,
            seriesIndex:
              number && Number.isFinite(+number) ? +number : undefined,
          }
        : {}),
      id: /^[0-9a-f-]{36}$/i.test(id) ? id.toLowerCase() : id,
      title,
      authors: all(entry, "author")
        .map((a) => text(a, "name"))
        .filter(Boolean),
      added: Date.parse(text(entry, "updated")) || undefined,
      summary: plain(text(entry, "summary") || text(entry, "content")),
      cover,
      formats,
      keys,
    });
  }
  if (result.items.length && result.nav.length)
    throw new Fault(
      "Mixed navigation and book entries. Choose an acquisition feed.",
    );
  return result;
}
export type Connection = {
  source: string;
  cred: Credentials;
  branch: string;
  newest: boolean;
};
export async function readPage(
  c: Config,
  cred: Credentials,
  url: string,
  signal: AbortSignal,
  login = false,
) {
  const p = await get(c, cred, url, signal, false, 0, login),
    type = p.headers.get("content-type") || "";
  if (
    !/^(?:application\/(?:atom\+xml|xml|opds\+xml)|text\/xml)\b/i.test(type)
  ) {
    p.stop();
    throw new Fault("Expected an OPDS feed. Check the Calibre address.");
  }
  return parse(
    (await readAll(p, 8388608)).toString("utf8"),
    p.url,
    c.pin,
    type,
  );
}
export async function verifyLogin(
  c: Config,
  cred: Credentials,
  signal: AbortSignal,
) {
  // Start without preemptive authentication on every login. A public or
  // guest feed cannot establish an authenticated Folio session.
  const root = c.pin + "/opds";
  delete cred.mode;
  const page = await readPage(c, cred, root, signal, true);
  if (!cred.mode)
    throw new Fault(
      "This catalog does not require sign-in. Use your Folio owner key.",
      403,
    );
  return page;
}
export async function discover(
  c: Config,
  cred: Credentials,
  choice: string[],
  signal: AbortSignal,
  requireLogin = false,
) {
  let branch = c.pin + "/opds";
  for (let depth = 0; depth < 6; depth++) {
    const page =
      requireLogin && depth === 0
        ? await verifyLogin(c, cred, signal)
        : await readPage(c, cred, branch, signal);
    if (page.items.length || (!page.nav.length && page.empty))
      return { branch, newest: false };
    const valid = page.nav.filter(
      (b) =>
        !/(discover|random|search|sample|rated|popular|shelf|authors?|categories|publishers?|series|language|formats?|unread|tags?)(?:\b|$)/i.test(
          b.title + " " + b.url,
        ),
    );
    const newest = valid.filter(
      (b) =>
        /\/opds\/new\/?(?:\?|$)/.test(b.url) ||
        /^(?:new books|by newest|recently added|newest|latest books)$/i.test(
          b.title,
        ),
    );
    if (newest.length === 1) return { branch: newest[0].url, newest: true };
    const complete = valid.filter(
      (b) =>
        /\/opds\/books\/?(?:\?|$)/.test(b.url) ||
        /^(?:all books|by title|titles|books)$/i.test(b.title),
    );
    if (complete.length === 1)
      return { branch: complete[0].url, newest: false };
    if (!valid.length)
      throw new Fault(
        "No complete catalog is visible. Enable the newest or all-books feed in Calibre.",
      );
    const selected = valid.find((b) => b.id === choice[depth]);
    if (!selected)
      return { choices: valid.map(({ id, title }) => ({ id, title })), depth };
    branch = selected.url;
  }
  throw new Fault("Too many library selection levels.");
}
class Moving extends Fault {}
export async function scan(
  c: Config,
  conn: Connection,
  signal: AbortSignal,
  preview: (books: Entry[]) => void,
  previous: number,
) {
  const once = async () => {
    const visited = new Set<string>(),
      books = new Map<string, Entry>(),
      heads = new Map<string, string>();
    const load = (url: string) => readPage(c, conn.cred, url, signal);
    const fingerprint = (p: Page) => hash(JSON.stringify(p));
    async function walk(start: string, depth = 0) {
      if (depth > 8) throw new Fault("Too many nested catalog groups.");
      let next: string | undefined = start,
        expected: number | undefined;
      const before = books.size;
      while (next) {
        if (visited.has(next) || visited.size >= 2000)
          throw new Fault(
            "Calibre’s pagination looped or exceeded the page limit.",
          );
        visited.add(next);
        const page: Page = await load(next);
        if (next === start) heads.set(start, fingerprint(page));
        if (!page.items.length && !page.nav.length && !page.empty)
          throw new Fault("Incomplete feed. Check catalog access.");
        if (page.total !== undefined) {
          if (expected !== undefined && expected !== page.total)
            throw new Moving("Catalog changed while indexing.");
          expected = page.total;
        }
        for (const book of page.items) {
          const old = books.get(book.id);
          if (old && JSON.stringify(old) !== JSON.stringify(book))
            throw new Moving("Conflicting book identifiers.");
          books.set(book.id, book);
        }
        if (!previous && page.items.length && books.size === page.items.length)
          preview([...books.values()]);
        for (const nav of page.nav) await walk(nav.url, depth + 1);
        next = page.next;
      }
      if (expected !== undefined && books.size - before !== expected)
        throw new Moving("Catalog size changed during refresh.");
    }
    await walk(conn.branch);
    for (const [url, head] of heads)
      if (fingerprint(await load(url)) !== head)
        throw new Moving("The library changed while indexing. Refresh again.");
    return [...books.values()];
  };
  try {
    const result = await once();
    if (!result.length && previous > 0) return await once();
    return result;
  } catch (e) {
    if (e instanceof Moving) return once();
    throw e;
  }
}
