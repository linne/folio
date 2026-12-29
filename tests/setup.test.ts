import { test } from "node:test";
import { strict as assert } from "node:assert";
import {
  mkdtempSync,
  copyFileSync,
  readFileSync,
  statSync,
  writeFileSync,
  rmSync,
  existsSync,
  symlinkSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

function setup() {
  const cwd = mkdtempSync(join(tmpdir(), "folio-wizard-"));
  for (const k of [".env.example", "compose.yaml", "Dockerfile"])
    copyFileSync(k, join(cwd, k));
  return {
    cwd,
    read: (f: string) => readFileSync(join(cwd, f), "utf8"),
    run: (input?: string) =>
      spawnSync(
        "sh",
        [
          resolve("scripts/setup.sh"),
          ...(input === undefined ? [] : ["--wizard"]),
        ],
        { cwd, input, encoding: "utf8" },
      ),
    close: () => rmSync(cwd, { recursive: true, force: true }),
  };
}
test("Guided installation creates private config once and supports prebuilt and local images", (t) => {
  for (const choice of ["Y", "n", ""]) {
    const f = setup();
    t.after(f.close);
    const input =
      "https://library.example.test:7443/\nhttps://books.example.test/prefix/opds/\n" +
      choice +
      "\n";
    const result = f.run(input);
    assert.equal(result.status, 0, result.stderr);
    const env = f.read(".env"),
      key = f.read("secrets/storage");
    assert.match(env, /FOLIO_ORIGIN=https:\/\/library.example.test:7443\n/);
    assert.match(
      env,
      /CALIBRE_BASE_URL=https:\/\/books.example.test\/prefix\/opds\n/,
    );
    assert(env.includes("FOLIO_IMAGE=folio:2.2.0"));
    assert(
      result.stdout.includes(
        choice === "Y" ? "scripts/load-image.sh" : "--build --wait",
      ),
    );
    assert.equal(statSync(join(f.cwd, ".env")).mode & 0o777, 0o600);
    assert(!result.stdout.includes(key.trim()));
    assert.notEqual(f.run(input).status, 0);
    assert.equal(f.run().status, 0);
    assert.equal(f.read("secrets/storage"), key);
    assert.equal(f.read(".env"), env);
  }
});
test("Unsafe addresses and symbolic links do not write configuration", (t) => {
  const f = setup();
  t.after(f.close);
  for (const value of [
    "http://library.example.test",
    "https://user@books.example.test",
    "https://example.test/path",
    "https://example.test:70000",
    "https://example.test/#fragment",
    "https://example.test/$HOME",
  ]) {
    assert.notEqual(
      f.run(value + "\nhttps://books.example.test\nY\n").status,
      0,
    );
  }
  assert.notEqual(
    f.run(
      "https://example.test\nhttps://books.example.test/?token=invalid\nY\n",
    ).status,
    0,
  );
  assert(!existsSync(join(f.cwd, ".env")));
  symlinkSync(".env.example", join(f.cwd, ".env"));
  assert.notEqual(f.run().status, 0);
});

test("Release installer selects the daemon architecture and refuses an invalid checksum before loading", (t) => {
  const f = setup();
  t.after(f.close);
  const stub = (name: string, text: string) =>
    writeFileSync(join(f.cwd, name), "#!/bin/sh\nset -eu\n" + text, {
      mode: 0o700,
    });
  stub(
    "docker",
    `case "$1" in
  version) echo arm64 ;;
  image) case "$2" in
   inspect) [ -f "$DEST/loaded" ] && echo linux/arm64 ;;
   load) [ "$4" = folio-2.2.0-linux-arm64.tar.gz ] && touch "$DEST/loaded" ;;
  esac ;;
 esac`,
  );
  stub(
    "curl",
    `while [ "$1" != "--output" ]; do shift; done
 case "$2" in
  SHA256SUMS) printf '%s  %s\\n' "$SUM" folio-2.2.0-linux-arm64.tar.gz > "$2" ;;
  folio-2.2.0-linux-arm64.tar.gz) printf 'fixture' > "$2" ;;
  *) exit 1 ;;
 esac`,
  );
  const run = (sum: string) =>
    spawnSync("sh", [resolve("scripts/load-image.sh")], {
      cwd: f.cwd,
      env: {
        ...process.env,
        PATH: f.cwd + ":" + process.env.PATH,
        DEST: f.cwd,
        SUM: sum,
      },
      encoding: "utf8",
    });
  assert.notEqual(run("0".repeat(64)).status, 0);
  assert(!existsSync(join(f.cwd, "loaded")));
  const good = run(createHash("sha256").update("fixture").digest("hex"));
  assert.equal(good.status, 0, good.stderr);
  assert(existsSync(join(f.cwd, "loaded")));
  assert.notEqual(run("0".repeat(64)).status, 0);
});
