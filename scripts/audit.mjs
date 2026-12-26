import fs from "node:fs";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
execFileSync("python3", ["-B", "tools/check_demo.py", "dist/demo/demo-data"], {
  stdio: "inherit",
});
const { modules, files } = JSON.parse(fs.readFileSync("dist/audit.json"));
const root = "dist/demo/";
for (const f of modules) {
  assert(
    !/(client\/private|server\/|fixtures|\.env|^\.\.\/|api\/)/i.test(f),
    f,
  );
}
const seen = [];
for (const f of fs.readdirSync(root, { recursive: true })) {
  const st = fs.lstatSync(root + f);
  if (st.isDirectory()) {
    assert(
      ["assets", "demo-data", "demo-data/covers", "demo-data/files"].includes(
        f,
      ),
    );
    continue;
  }
  assert(st.isFile());
  const data = fs.readFileSync(root + f);
  seen.push(f);
  assert.equal(createHash("sha256").update(data).digest("hex"), files[f], f);
  if (f.startsWith("demo-data/")) continue;
  assert(
    /^(?:assets\/[\w.-]+\.(?:js|css|woff2)|(?:index|404)\.html|notices\.txt|mark\.svg|_headers)$/.test(
      f,
    ),
    f,
  );
  if (!f.endsWith(".woff2")) {
    assert(
      !/\/api\/|localhost|127\.0\.0\.1|192\.168\.|100\.\d+\.\d+\.|172\.(1[6-9]|2\d|3[01])\.|10\.\d+\.\d+\.\d+|\.ts\.net|BEGIN PRIVATE|SMTP_|CALIBRE_|FOLIO_|sourceMappingURL|demo-only|\.goodreads\.com|amazon\.com|navigator\.(share|canShare)|\/Users\//i.test(
        data.toString(),
      ),
      "Forbidden content in " + f,
    );
  }
}
assert.deepEqual(seen.sort(), Object.keys(files).sort());
assert(
  fs.readFileSync(root + "_headers").equals(fs.readFileSync("scripts/headers")),
);
console.log(
  "Verified",
  seen.length,
  "files and",
  modules.length,
  "client modules.",
);
