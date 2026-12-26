import Fastify from "fastify";
import serve from "@fastify/static";
import fs from "node:fs";
import path from "node:path";
export async function preview(port = 4173) {
  const app = Fastify({ logger: false, exposeHeadRoutes: true }),
    root = path.resolve("dist/demo");
  const headers = fs
    .readFileSync(root + "/_headers", "utf8")
    .split("\n")
    .slice(1, 7);
  app.addHook("onRequest", async (req, res) => {
    for (const h of headers) {
      const [key, ...rest] = h.trim().split(": ");
      res.header(key, rest.join(": "));
    }
    if (req.url.startsWith("/_")) return res.code(404).send();
  });
  await app.register(serve, { root });
  app.setNotFoundHandler((req, res) => res.code(404).sendFile("404.html"));
  const url = await app.listen({ host: "127.0.0.1", port });
  return { url, app };
}
if (import.meta.main) console.log((await preview()).url);
