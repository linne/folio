// Generate the public tour from the allowlisted, local demo test captures only.
// Visually inspect before running this script and again before deployment.
import fs from "node:fs";
import { createHash } from "node:crypto";
import sharp from "sharp";

const folder = "client/demo/tour-v2";
fs.mkdirSync(folder, { recursive: true });
const hashes = {};
for (const name of [
  "shelf-light-390",
  "top-dark-390",
  "discover-light-390",
  "search-light-390",
  "book-light-390",
  "choose-light-390",
  "progress",
  "recover",
  "arrival",
  "owned-light-390",
  "recording-light-390",
  "shelf-light-1376",
]) {
  const out = await sharp("test-results/v2/" + name + ".png")
    .webp({ lossless: true })
    .toBuffer({ resolveWithObject: true });
  const size = name === "shelf-light-1376" ? [1376, 844] : [390, 844];
  if (out.info.width !== size[0] || out.info.height !== size[1])
    throw new Error("Unexpected size: " + name);
  const f = name + ".webp";
  fs.writeFileSync(folder + "/" + f, out.data);
  hashes[f] = createHash("sha256").update(out.data).digest("hex");
}
fs.writeFileSync(
  "scripts/tour-assets.json",
  JSON.stringify(hashes, null, 2) + "\n",
);
