// Exercise the production entry points with only the files copied to /app.
// Run after npm ci and npm run build. No container, network or live account.
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, basename } from "node:path";
const home = mkdtempSync(join(tmpdir(), "folio-production-"));
try {
  cpSync("package-lock.json", join(home, "package-lock.json"));
  cpSync("dist/private", join(home, "dist/private"), { recursive: true });
  const lines = readFileSync("Dockerfile", "utf8").split("\n");
  for (const line of lines.filter((l) =>
    l.startsWith("COPY --chown=1000:1000 "),
  )) {
    const paths = line.split(" ").slice(2);
    const to = paths.pop();
    for (const from of paths) {
      const dest = to.endsWith("/") ? join(to, basename(from)) : to;
      cpSync(from, join(home, dest), { recursive: true });
    }
  }
  execFileSync(
    "npm",
    [
      "ci",
      "--offline",
      "--no-audit",
      "--no-fund",
      "--omit=dev",
      "--ignore-scripts",
    ],
    { cwd: home, stdio: "inherit" },
  );
  const run = `
    import {buildApp} from "./server/app.ts";
    import {randomBytes} from "node:crypto";
    import assert from "node:assert/strict";
    const key=randomBytes(32).toString("hex");
    const {app}=await buildApp({
      store:":memory:",origin:"https://folio.example.test",pin:"https://calibre.example.test",
      owner:randomBytes(32).toString("hex"),key:randomBytes(32),storefront:"com",
      apiKey:key,mcp:true,sessionSeconds:86400
    });
    try{
      assert.equal((await app.inject("/")).statusCode,200);
      assert.equal((await app.inject("/api/health")).json().status,"degraded");
      assert.equal((await app.inject("/api/library")).statusCode,401);
      assert.equal((await app.inject("/mcp")).statusCode,401);
      const spec=await app.inject({url:"/api/v1/openapi.json",headers:{authorization:"Bearer "+key}});
      assert.equal(spec.json().openapi,"3.1.0");
    }finally{await app.close()}
  `;
  execFileSync(process.execPath, ["--input-type=module", "--eval", run], {
    cwd: home,
    stdio: "inherit",
  });
  console.log(
    "Production files, runtime packages, health, authentication and OpenAPI passed.",
  );
} finally {
  rmSync(home, { recursive: true, force: true });
}
