import { build } from "vite";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import sharp from "sharp";
const target = process.argv[2];
if (!["private", "demo"].includes(target))
  throw Error("Choose private or demo");
const demo = target === "demo",
  out = path.resolve("dist", target);
const modules = new Set();
await build({
  root: path.resolve("client", target),
  publicDir: false,
  envDir: false,
  configFile: false,
  plugins: [
    {
      name: "folio-boundaries",
      generateBundle(_, bundle) {
        for (const chunk of Object.values(bundle))
          if (chunk.type === "chunk")
            for (const id of Object.keys(chunk.modules)) {
              const file = path
                .relative(process.cwd(), id.replace(/^\0/, ""))
                .replaceAll("\\", "/");
              if (
                file.includes("client/" + (demo ? "private" : "demo") + "/") ||
                file.includes("/server/")
              )
                throw Error("Unexpected import: " + file);
              if (
                demo &&
                file.startsWith("node_modules/") &&
                !/^node_modules\/(react|scheduler|react-dom|lucide-react|@fontsource)\//.test(
                  file,
                )
              )
                throw Error("Unexpected dependency: " + file);
              modules.add(file);
            }
      },
    },
  ],
  build: {
    outDir: out,
    emptyOutDir: true,
    assetsInlineLimit: 0,
    sourcemap: false,
    reportCompressedSize: false,
  },
});
const write = (name, s) => fs.writeFileSync(path.join(out, name), s);
const mark =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="#f5f6ef"/><g fill="#07594a" transform="translate(115 126) scale(10)"><rect width="6" y="1" height="24" rx="1.7"/><rect x="8" y="5" width="5" height="20" rx="1.5"/><rect x="14" y="2" width="5.5" height="24" rx=".7" transform="rotate(-17 14 2)"/></g></svg>';
const packages = [
  "react",
  "react-dom",
  "scheduler",
  "lucide-react",
  "@fontsource/dm-sans",
  "@fontsource/fraunces",
];
if (!demo) packages.push("papaparse");
write(
  "notices.txt",
  packages
    .map(
      (pkg) =>
        pkg +
        "\n" +
        fs.readFileSync("node_modules/" + pkg + "/LICENSE", "utf8"),
    )
    .join("\n"),
);
const files = () =>
  fs
    .readdirSync(out, { recursive: true })
    .filter((f) => fs.statSync(path.join(out, f)).isFile())
    .sort();
const digest = (f) =>
  createHash("sha256")
    .update(fs.readFileSync(path.join(out, f)))
    .digest("hex");
if (demo) {
  write(
    "mark.svg",
    mark.replace("#07594a", "#c85a32").replace("#f5f6ef", "#faf9f7"),
  );
  write(
    "404.html",
    '<!doctype html><html lang="en"><title>Page not found</title><h1>Page not found</h1><a href="/">Return to the sample library</a></html>',
  );
  fs.copyFileSync("scripts/headers", out + "/_headers");
  fs.cpSync("demo-data", out + "/demo-data", { recursive: true });
  const css = files().find((f) => /^assets\/index-[\w-]+\.css$/.test(f));
  if (!css) throw Error("Demo stylesheet missing");
  write(
    "tour.html",
    fs
      .readFileSync("client/demo/tour.html", "utf8")
      .replace("__APP_CSS__", "/" + css),
  );
  fs.copyFileSync("client/demo/tour.css", out + "/tour.css");
  fs.cpSync("client/demo/tour-v2", out + "/tour", { recursive: true });
  fs.writeFileSync(
    "dist/audit.json",
    JSON.stringify(
      {
        modules: [...modules].sort(),
        files: Object.fromEntries(files().map((f) => [f, digest(f)])),
      },
      null,
      2,
    ),
  );
} else {
  for (const [file, size] of [
    ["apple-touch-icon", 180],
    ["icon-192", 192],
    ["icon-512", 512],
    ["maskable", 512],
  ]) {
    const art =
      file === "maskable"
        ? mark.replace("115 126) scale(10", "129 139) scale(9")
        : mark;
    write(
      file + ".png",
      await sharp(
        Buffer.from(
          art.replace("#07594a", "#c85a32").replace("#f5f6ef", "#faf9f7"),
        ),
      )
        .resize(size)
        .png()
        .toBuffer(),
    );
  }
  for (const f of ["manifest.webmanifest", "offline.html", "offline.css"])
    fs.copyFileSync("client/private/" + f, out + "/" + f);
  const shell = files().filter(
    (f) =>
      (f.startsWith("assets/") && !f.endsWith(".webmanifest")) ||
      f.endsWith(".png") ||
      f === "offline.html" ||
      f === "offline.css",
  );
  const sw = fs.readFileSync("client/private/worker.js", "utf8");
  const version = createHash("sha256")
    .update(sw + files().map(digest).join())
    .digest("hex")
    .slice(0, 16);
  write(
    "sw.js",
    sw
      .replace("__VERSION__", version)
      .replace(
        /\/\*__SHELL__\*\/\s*\[\]/,
        JSON.stringify(shell.map((f) => "/" + f)),
      ),
  );
}
