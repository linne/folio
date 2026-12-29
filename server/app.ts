import { Books } from "./books.ts";
import { automation } from "./automation.ts";
import { diagnostics, unavailable } from "./health.ts";
import { Integrations } from "./integrations.ts";
import type { Filter } from "../client/private/types.ts";
import Fastify, { type FastifyRequest, type FastifyReply } from "fastify";
import cookie from "@fastify/cookie";
import rateLimit from "@fastify/rate-limit";
import serve from "@fastify/static";
import path from "node:path";
import { timingSafeEqual } from "node:crypto";
import { create } from "content-disposition";
import { type Sort, type DeliveryIssue } from "../client/shared/model.ts";
import { LibraryIndex } from "./index.ts";
import { Fault, hash, token, type Config } from "./security.ts";
import { original } from "./files.ts";
import { MAX_SHARE } from "./upstream.ts";
import { send, status } from "./mail.ts";

export async function buildApp(c: Config) {
  const app = Fastify({
    logger: false,
    bodyLimit: 8192,
    requestTimeout: 30000,
    routerOptions: { maxParamLength: 160 },
  });
  const lib = new LibraryIndex(c),
    db = lib.db;
  if (lib.value("connection", "")) {
    if (c.apiKey && lib.connection.cred.pass === c.apiKey)
      throw Error("Use a separate API key.");
    if (c.calibre) lib.start();
  } else if (c.calibre) {
    // A missing upstream must not stop boot. Ambiguous catalogs still use
    // the existing library chooser and never replace an existing source.
    try {
      const r = await lib.connect({ url: c.pin });
      lib.set("bootstrapError", "choices" in r);
    } catch {
      lib.set("bootstrapError", true);
    }
  }
  const integrations = c.relay ? new Integrations(lib) : undefined;
  const books = new Books(lib, integrations);
  const probes = diagnostics(lib, integrations);
  const cookieName = c.sandbox ? "folio-test" : "__Secure-folio";
  const sessionID = (req: FastifyRequest) =>
    hash(req.cookies[cookieName] || "");
  const protect = {
    httpOnly: true,
    sameSite: "strict" as const,
    path: "/api/",
    secure: !c.sandbox,
  };
  const session = (req: FastifyRequest) =>
    db
      .prepare("SELECT csrf,expires FROM sessions WHERE id=? AND expires>?")
      .get(sessionID(req), Date.now());
  const origin = (req: FastifyRequest) => {
    if (req.headers.origin !== c.origin)
      throw new Fault("Open Folio at its configured address.", 403);
  };
  const requestSignal = (res: FastifyReply) => {
    const controller = new AbortController();
    res.raw.once("close", () => controller.abort());
    return AbortSignal.any([controller.signal, lib.controller.signal]);
  };
  app.addHook("onClose", async () => {
    lib.controller.abort();
    await integrations?.close();
    await books.operations.close();
    await lib.job;
    db.close();
  });
  app.setErrorHandler((e: Error & { statusCode?: number }, req, res) => {
    const code =
      e instanceof Fault
        ? e.status
        : e.statusCode && e.statusCode < 500
          ? e.statusCode
          : 500;
    res.code(code).send({
      message:
        e instanceof Fault
          ? e.message
          : code === 429
            ? "Too many attempts. Wait a minute."
            : code === 413
              ? "File too large."
              : "Couldn’t complete this request. Try again.",
    });
  });
  app.addHook("onRequest", async (req, res) => {
    res.headers({
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
      "x-frame-options": "DENY",
      "referrer-policy": "no-referrer",
      "cross-origin-resource-policy": "same-origin",
      "content-security-policy":
        "default-src 'none'; object-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; manifest-src 'self'; worker-src 'self'",
      "permissions-policy":
        "geolocation=(), microphone=(), camera=(), web-share=(self)",
    });
  });
  await app.register(cookie);
  await app.register(rateLimit, { global: false });
  await automation(app, books);
  app.get("/api/health", async (_, res) => {
    try {
      return probes.health();
    } catch {
      return res.code(503).send(unavailable());
    }
  });
  app.get("/health", async () => ({ ok: true }));
  // Only installations that opt in to OPDS authentication show a catalog
  // address before login. No account, book or connection details are returned.
  app.get("/api/sign-in", async (req) => {
    if (
      req.headers["sec-fetch-site"] &&
      req.headers["sec-fetch-site"] !== "same-origin"
    )
      throw new Fault("Open Folio directly.", 403);
    return c.loginUser
      ? { url: lib.opdsUrl, setup: !lib.value("connection", "") }
      : {};
  });
  app.post<{ Body: { key: string } | Parameters<typeof lib.connect>[0] }>(
    "/api/session",
    { config: { rateLimit: { max: 8, timeWindow: "1 minute" } } },
    async (req, res) => {
      origin(req);
      const body = req.body;
      if (!body || typeof body !== "object")
        throw new Fault("Sign in to Folio.", 401);
      if ("key" in body) {
        if (
          typeof body.key !== "string" ||
          !timingSafeEqual(
            Buffer.from(hash(body.key)),
            Buffer.from(hash(c.owner)),
          )
        )
          throw new Fault("Check the Folio owner key.", 401);
      } else {
        if (!c.loginUser) throw new Fault("Use the Folio owner key.", 401);
        const result = await lib.connect(body, true);
        if ("choices" in result) return result;
      }
      const value = token(),
        csrf = token(),
        expires = Date.now() + c.sessionSeconds * 1000;
      db.prepare("DELETE FROM sessions WHERE id=? OR expires<=?").run(
        sessionID(req),
        Date.now(),
      );
      db.prepare("INSERT INTO sessions VALUES(?,?,?)").run(
        hash(value),
        csrf,
        expires,
      );
      res.setCookie(cookieName, value, {
        ...protect,
        maxAge: c.sessionSeconds,
      });
      return { csrf, expires, ...lib.status() };
    },
  );
  await app.register(
    async (api) => {
      api.addHook("onRequest", async (req) => {
        const sess = session(req);
        if (!sess) throw new Fault("Unlock Folio to continue.", 401);
        if (
          req.headers["sec-fetch-site"] &&
          !["same-origin", "none"].includes(
            String(req.headers["sec-fetch-site"]),
          )
        )
          throw new Fault("Open Folio directly.", 403);
        if (!["GET", "HEAD"].includes(req.method)) {
          origin(req);
          if (req.headers["x-folio-token"] !== sess.csrf)
            throw new Fault("Reload Folio to continue.", 403);
        }
      });
      integrations?.routes(api, sessionID);
      api.post<{ Params: { service: string } }>(
        "/diagnostics/:service",
        { config: { rateLimit: { max: 12, timeWindow: "1 minute" } } },
        (req) => probes.test(req.params.service),
      );
      api.get("/session", async (req) => ({
        ...session(req),
        ...lib.status(),
      }));
      api.delete("/session", async (req, res) => {
        db.prepare("DELETE FROM sessions WHERE id=?").run(sessionID(req));
        integrations?.forget(sessionID(req));
        lib.preview = undefined;
        res.clearCookie(cookieName, protect);
        return { ok: true };
      });
      api.post("/connection", async (req) =>
        lib.connect(req.body as Parameters<typeof lib.connect>[0]),
      );
      api.delete<{ Body: { confirm: boolean } }>(
        "/connection",
        async (req, res) => {
          if (req.body?.confirm !== true)
            throw new Fault("Confirm disconnect.");
          lib.disconnect();
          integrations?.clear();
          probes.clear();
          res.clearCookie(cookieName, protect);
          return { ok: true };
        },
      );
      // Persist a safe reason and an opaque library ID. No files, upstream
      // messages, destination addresses or automatic retries on reload.
      api.post<{ Body: { book: string; format?: string; code?: string } }>(
        "/delivery-issues",
        async (req) => {
          const { book, format, code } = req.body ?? {};
          if (typeof book !== "string" || !/^[\w-]{1,160}$/.test(book))
            throw new Fault("Invalid book.");
          const issues = lib
            .value<DeliveryIssue[]>("deliveryIssues", [])
            .filter((i) => i.book !== book);
          if (code !== undefined) {
            if (
              typeof code !== "string" ||
              !/^(SHARE_UNAVAILABLE|FILE_PREPARATION_FAILED|SMTP_(400|403|413|502)|failed|submitting|unknown)$/.test(
                code,
              ) ||
              (format !== "epub" && format !== "pdf")
            )
              throw new Fault("Invalid delivery issue.");
            lib.book(book);
            issues.unshift({ book, format, code, updated: Date.now() });
          }
          lib.set("deliveryIssues", issues);
          return { ok: true };
        },
      );
      api.get("/library", async () => lib.status());
      api.post<{ Body: { auto?: boolean } }>("/refresh", async (req) => {
        lib.start(req.body?.auto);
        integrations?.tick(!req.body?.auto);
        return lib.status();
      });
      api.get<{
        Querystring: {
          q?: string;
          sort?: Sort;
          after?: string;
          media?: Filter;
        };
      }>("/books", async (req) =>
        integrations?.prefs.audio
          ? integrations.audio.page(
              req.query.q,
              req.query.sort,
              req.query.after,
              req.query.media,
            )
          : lib.page(req.query.q, req.query.sort, req.query.after),
      );
      api.get<{ Params: { id: string } }>("/books/:id", async (req) =>
        integrations && req.params.id.startsWith("a-")
          ? integrations.audio.public(
              req.params.id,
              integrations.audio.read(req.params.id, integrations.prefs.audio),
              true,
            )
          : lib.public(lib.book(req.params.id), req.params.id, true),
      );
      api.post<{
        Params: { id: string };
        Body: { revision?: string; link?: unknown };
      }>(
        "/books/:id/rating",
        {
          bodyLimit: 2048,
          config: { rateLimit: { max: 6, timeWindow: "1 minute" } },
        },
        async (req, res) =>
          lib.fetchRating(
            req.params.id,
            req.body,
            sessionID(req),
            requestSignal(res),
            integrations?.prefs.audio ? integrations.audio : undefined,
          ),
      );
      api.delete("/ratings/apish", async () => lib.clearLookups());
      api.get<{ Params: { id: string } }>(
        "/books/:id/cover",
        async (req, res) => {
          const { data, type } =
            integrations && req.params.id.startsWith("a-")
              ? await integrations.audio.cover(
                  req.params.id,
                  integrations.prefs.audio,
                  requestSignal(res),
                )
              : await lib.image(req.params.id, requestSignal(res));
          return res.type(type).send(data);
        },
      );
      api.get<{
        Params: { id: string; file: string };
        Querystring: { prepare?: string };
      }>("/books/:id/files/:file", async (req, res) => {
        const { b, f } = lib.format(req.params.id, req.params.file);
        const prepare = req.query.prepare === "1";
        const file = await original(
          c,
          lib.connection.cred,
          f,
          b.title,
          requestSignal(res),
          prepare ? MAX_SHARE : Infinity,
        );
        const data = prepare ? await file.buffer() : file.stream();
        return res
          .header("content-disposition", create(file.name))
          .header("x-folio-filename", encodeURIComponent(file.name))
          .type(file.type)
          .send(data);
      });
      api.post(
        "/ratings/preview",
        { bodyLimit: 20 * 1024 * 1024 },
        async (req) => lib.previewRows(req.body, sessionID(req)),
      );
      api.put<{ Body: { id: string } }>("/ratings/import", async (req) =>
        lib.commit(sessionID(req), req.body?.id),
      );
      api.delete("/ratings/import", async (req) =>
        lib.commit(sessionID(req), undefined, true),
      );
      api.patch<{ Body: { preferMail: boolean } }>("/settings", async (req) => {
        if (!c.mail || typeof req.body?.preferMail !== "boolean")
          throw new Fault("Email is not configured.");
        lib.set("preferMail", req.body.preferMail);
        return lib.status();
      });
      api.post("/kindle/attempts", async (req) =>
        send(lib, req.body as Parameters<typeof send>[1]),
      );
      api.get<{ Params: { id: string } }>("/kindle/attempts/:id", async (req) =>
        status(lib, req.params.id),
      );
    },
    { prefix: "/api" },
  );
  await app.register(serve, {
    root: path.resolve("dist/private"),
    cacheControl: false,
    setHeaders(res, name) {
      if (name.includes("/assets/"))
        res.header("cache-control", "public, max-age=31536000, immutable");
      else res.header("cache-control", "no-cache");
    },
  });
  app.setNotFoundHandler((req, res) =>
    res.code(404).send({ message: "Page not found." }),
  );
  return { app, lib, integrations };
}
