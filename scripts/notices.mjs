import fs from "node:fs";
const lock = JSON.parse(fs.readFileSync("package-lock.json", "utf8"));
const deps = Object.entries(lock.packages).filter(
  ([path, pkg]) => path && !pkg.dev && !pkg.optional,
);
let text =
  "Folio runtime dependencies\n\nGenerated from package-lock.json, the installed npm packages and licenses/.\n";
for (const [path, pkg] of deps) {
  const name = path.split("node_modules/").at(-1);
  const filename = fs
    .readdirSync(path)
    .find((f) => /^licen[sc]e(?:\.|$)/i.test(f));
  const license = filename
    ? fs.readFileSync(path + "/" + filename, "utf8")
    : fs.readFileSync("licenses/" + name + "-" + pkg.version + ".txt", "utf8");
  text +=
    "\n" +
    name +
    " " +
    pkg.version +
    " (" +
    pkg.license +
    ")\n" +
    license.trim().replace(/[ \t]+$/gm, "") +
    "\n";
}
fs.writeFileSync("THIRD_PARTY_NOTICES.txt", text);
console.log(deps.length, "runtime entries");
