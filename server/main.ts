import { buildApp } from "./app.ts";
import { config } from "./security.ts";
process.umask(0o077);
const { app } = await buildApp(await config());
await app.listen({
  host: process.env.FOLIO_CONTAINER === "1" ? "0.0.0.0" : "127.0.0.1",
  port: 3000,
});
for (const sig of ["SIGINT", "SIGTERM"] as const)
  process.once(sig, async () => {
    await app.close();
  });
