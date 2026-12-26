import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { once } from "node:events";
import { token, type Config } from "../server/security.ts";

export async function freePort() {
  const s = createServer().listen(0, "127.0.0.1");
  await once(s, "listening");
  const { port } = s.address() as { port: number };
  await new Promise<void>((resolve) => s.close(() => resolve()));
  return port;
}
export async function setup(native = false, meta = true) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "folio-test-"));
  const scenario = (name: string) =>
    fs.writeFileSync(path.join(dir, "state"), name);
  scenario("ok");
  const port = await freePort();
  const process = spawn(
    "python3",
    [
      "-B",
      "tools/fixture_server.py",
      "--port",
      String(port),
      "--scenario-file",
      path.join(dir, "state"),
      ...(native ? ["--profile", "native", "--auth", "--mount", "/books"] : []),
    ],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
  await once(process.stdout, "data");
  const config: Config = {
    pin: "http://127.0.0.1:" + port + (native ? "/books" : ""),
    ip: "127.0.0.1",
    origin: "http://127.0.0.1:" + (await freePort()),
    sandbox: true,
    store: path.join(dir, "db"),
    owner: token(),
    key: randomBytes(32),
    sessionSeconds: 600,
    storefront: "com",
  };
  if (meta) {
    config.metadata = path.join(dir, "metadata.json");
    fs.copyFileSync("fixtures/ratings/metadata.json", config.metadata);
  }
  return {
    config,
    scenario,
    dir,
    close: () => {
      process.kill();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}
