import { createHash } from "node:crypto";
import fs from "node:fs";
import assert from "node:assert/strict";

const url = process.argv[2];
assert.match(url, /^https:\/\/folio-[a-z0-9-]+\.vercel\.app$/);
const { files } = JSON.parse(fs.readFileSync("dist/audit.json"));
const queue = Object.entries(files).filter(([k]) => k !== "_headers");
const verified = [];
const missing = [];
const request = (path) =>
  fetch(url + path, {
    redirect: "manual",
    credentials: "omit",
    signal: AbortSignal.timeout(20000),
  });
async function check() {
  while (queue.length) {
    const [name, digest] = queue.shift();
    const res = await request(name === "index.html" ? "/" : "/" + name);
    const bytes = await res.arrayBuffer();
    if (
      res.status !== 200 ||
      createHash("sha256").update(new Uint8Array(bytes)).digest("hex") !==
        digest
    ) {
      missing.push([name, res.status, bytes.byteLength]);
      continue;
    }
    if (name.endsWith(".html")) {
      assert.match(
        res.headers.get("content-security-policy") ?? "",
        /default-src 'none'.*connect-src 'self'.*form-action 'none'/,
      );
      assert.equal(res.headers.get("referrer-policy"), "no-referrer");
      assert.match(
        res.headers.get("permissions-policy") ?? "",
        /web-share=\(\)/,
      );
      assert.equal(res.headers.get("x-frame-options"), "DENY");
      assert(!res.headers.get("set-cookie"));
    }
    verified.push(name);
  }
}
await Promise.all(Array.from({ length: 4 }, check));
console.log(
  verified.length,
  "public files matched the audited build byte for byte.",
);
assert.deepEqual(missing, []);
for (const path of [
  "/api/session",
  "/api/find",
  "/api/downloads",
  "/missing.epub",
  "/sw.js",
  "/.env",
  "/client/private/main.tsx",
  "/vercel.json",
]) {
  const response = await request(path);
  assert.equal(response.status, 404, path);
  await response.arrayBuffer();
}
console.log(
  "Security headers present, missing paths and private endpoints return 404.",
);
