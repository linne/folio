import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { Books, Duplicate } from "./books.ts";
import { Fault, hash } from "./security.ts";
import { descriptions, parameters, type Tool } from "./contract.ts";
import { version } from "./health.ts";

function failure(e: unknown) {
  return {
    message:
      e instanceof Fault ? e.message : "Could not complete this request.",
    ...(e instanceof Duplicate ? { existing_book_id: e.existing_book_id } : {}),
  };
}
async function makeHandler(books: Books) {
  const { McpServer, createMcpHandler } =
    await import("@modelcontextprotocol/server");
  return createMcpHandler(
    () => {
      const server = new McpServer({ name: "folio", version });
      for (const name of Object.keys(parameters) as Tool[]) {
        const write = name === "acquire_book" || name === "send_book_to_kindle";
        server.registerTool(
          name,
          {
            description: descriptions[name],
            inputSchema: parameters[name],
            annotations: {
              readOnlyHint: !write,
              idempotentHint: !write,
              destructiveHint: false,
              openWorldHint: write || name === "search_books",
            },
          },
          async (input: unknown) => {
            try {
              const out = await books.run(name, input);
              return {
                content: [{ type: "text" as const, text: JSON.stringify(out) }],
                structuredContent: { ...out },
              };
            } catch (e) {
              const data = {
                status: e instanceof Fault ? e.status : 500,
                ...failure(e),
              };
              return {
                isError: true,
                content: [
                  { type: "text" as const, text: JSON.stringify(data) },
                ],
              };
            }
          },
        );
      }
      return server;
    },
    { responseMode: "auto", legacy: "stateless", maxRequestBodySize: 8192 },
  );
}

export async function automation(app: FastifyInstance, books: Books) {
  const c = books.lib.c;
  const authorize = async (req: FastifyRequest, res: FastifyReply) => {
    const supplied =
      req.headers.authorization?.match(/^Bearer ([^\s]+)$/i)?.[1];
    if (
      !c.apiKey ||
      !supplied ||
      !timingSafeEqual(Buffer.from(hash(c.apiKey)), Buffer.from(hash(supplied)))
    ) {
      res.header("www-authenticate", 'Bearer realm="Folio"');
      throw new Fault("A dedicated Folio API key is required.", 401);
    }
    if (
      (req.headers.origin !== undefined && req.headers.origin !== c.origin) ||
      (req.headers["sec-fetch-site"] &&
        !["same-origin", "none"].includes(
          String(req.headers["sec-fetch-site"]),
        ))
    )
      throw new Fault("Unexpected request origin.", 403);
  };
  const invoke = async (
    res: FastifyReply,
    method: Tool,
    input: unknown,
    code = 200,
  ) => {
    try {
      return res.code(code).send(await books.run(method, input));
    } catch (e) {
      if (e instanceof Fault) return res.code(e.status).send(failure(e));
      throw e;
    }
  };
  const write = { config: { rateLimit: { max: 12, timeWindow: "1 minute" } } };
  await app.register(
    async (api) => {
      api.addHook("onRequest", authorize);
      const spec = JSON.parse(
        readFileSync(new URL("../docs/openapi.yaml", import.meta.url), "utf8"),
      );
      api.get("/openapi.json", async () => spec);
      api.get<{ Querystring: Record<string, unknown> }>(
        "/books",
        { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } },
        (req, res) => {
          const q = { ...req.query };
          if (typeof q.limit === "string" && /^\d+$/.test(q.limit))
            q.limit = Number(q.limit);
          return invoke(res, "search_books", q);
        },
      );
      api.get<{ Params: { id: string } }>("/books/:id", (req, res) =>
        invoke(res, "get_book_details", { book_id: req.params.id }),
      );
      api.post("/acquisitions", write, (req, res) =>
        invoke(res, "acquire_book", req.body, 202),
      );
      api.post<{ Params: { id: string }; Body: Record<string, unknown> }>(
        "/books/:id/send-to-kindle",
        write,
        (req, res) => {
          const body = req.body;
          if (
            body !== undefined &&
            (!body ||
              typeof body !== "object" ||
              Array.isArray(body) ||
              Object.hasOwn(body, "book_id"))
          )
            throw new Fault("Invalid delivery parameters.", 422);
          return invoke(
            res,
            "send_book_to_kindle",
            { ...body, book_id: req.params.id },
            202,
          );
        },
      );
      api.get<{ Params: { id: string } }>("/jobs/:id", (req, res) =>
        invoke(res, "get_job_status", { job_id: req.params.id }),
      );
      api.all("/*", async (_, res) =>
        res.code(404).send({ message: "Unknown endpoint." }),
      );
    },
    { prefix: "/api/v1" },
  );
  if (!c.mcp) return;
  const handler = await makeHandler(books);
  app.addHook("onClose", async () => handler.close());
  app.all(
    "/mcp",
    {
      onRequest: authorize,
      config: { rateLimit: { max: 120, timeWindow: "1 minute" } },
    },
    async (req, res) => {
      if (
        !c.sandbox &&
        req.headers.host?.toLowerCase() !== new URL(c.origin).host
      )
        throw new Fault("Unexpected host.", 403);
      if (req.method !== "POST")
        return res.code(405).header("Allow", "POST").send();
      const headers = new Headers();
      for (const [name, value] of Object.entries(req.headers)) {
        if (
          typeof value === "string" &&
          (["content-type", "accept", "last-event-id"].includes(name) ||
            name.startsWith("mcp-"))
        )
          headers.set(name, value);
      }
      const ctrl = new AbortController();
      res.raw.once("close", () => ctrl.abort());
      const response = await handler.fetch(
        new Request(c.origin + "/mcp", {
          method: "POST",
          headers,
          body: JSON.stringify(req.body),
          signal: ctrl.signal,
        }),
      );
      return res.send(response);
    },
  );
}
