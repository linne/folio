import fs from "node:fs";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
execFileSync("python3", ["-B", "tools/check_demo.py", "dist/demo/demo-data"], {
  stdio: "inherit",
});
const { modules, files } = JSON.parse(fs.readFileSync("dist/audit.json"));
const root = "dist/demo/";
const tour = JSON.parse(fs.readFileSync("scripts/tour-assets.json", "utf8"));
assert.equal(Object.keys(tour).length, 12);
for (const [name, hash] of Object.entries(tour)) {
  assert.match(name, /^[a-z0-9-]+\.webp$/);
  assert.equal(files["tour/" + name], hash, name);
  assert(fs.readFileSync(root + "tour.html", "utf8").includes("/tour/" + name));
}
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
      [
        "assets",
        "tour",
        "demo-data",
        "demo-data/covers",
        "demo-data/files",
      ].includes(f),
    );
    continue;
  }
  assert(st.isFile());
  const data = fs.readFileSync(root + f);
  seen.push(f);
  assert.equal(createHash("sha256").update(data).digest("hex"), files[f], f);
  if (f.startsWith("demo-data/")) continue;
  if (f.startsWith("tour/")) {
    assert.equal(tour[f.slice(5)], files[f]);
    assert.equal(data.subarray(8, 12).toString(), "WEBP");
    continue;
  }
  assert(
    /^(?:assets\/[\w.-]+\.(?:js|css|woff2)|(?:index|404|tour)\.html|tour\.css|notices\.txt|mark\.svg|_headers)$/.test(
      f,
    ),
    f,
  );
  if (!f.endsWith(".woff2")) {
    assert(
      !/\/api\/|localhost|127\.0\.0\.1|192\.168\.|100\.\d+\.\d+\.|172\.(1[6-9]|2\d|3[01])\.|10\.\d+\.\d+\.\d+|\.ts\.net|BEGIN PRIVATE|SMTP_|CALIBRE_|FOLIO_|sourceMappingURL|demo-only|\.goodreads\.com|amazon\.com|api\.sh|pushManager|serviceWorker\.register|navigator\.(share|canShare|serviceWorker)|\/Users\//i.test(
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
