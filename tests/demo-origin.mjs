import assert from "node:assert/strict";

// Run live checks only against the public demo or a Folio preview.
export function demoOrigin(value) {
  assert.match(
    value,
    /^https:\/\/(?:demo\.foliopocket\.app|folio-[a-z0-9-]+\.vercel\.app)\/?$/,
  );
  return value.replace(/\/$/, "");
}
