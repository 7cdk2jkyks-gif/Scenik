// Maintained, version/hash-locked security patch. Fail closed on dependency drift.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const root = path.resolve(__dirname, "..");
const manifest = require("../patches/apple-security-manifest.json");
const dependency = path.join(root, "node_modules/@capgo/capacitor-social-login");
const hash = () =>
  crypto
    .createHash("sha256")
    .update(fs.readFileSync(path.join(dependency, manifest.file)))
    .digest("hex");
if (
  JSON.parse(fs.readFileSync(path.join(dependency, "package.json"))).version !== manifest.version
) {
  throw new Error("Apple security patch requires reviewed dependency version 8.3.38");
}
if (hash() !== manifest.after) {
  if (hash() !== manifest.before || process.argv.includes("--check")) {
    throw new Error("Apple security patch missing or dependency source drifted");
  }
  // Apply only exact unified-diff coordinates and context; never search or use fuzz.
  const target = path.join(dependency, manifest.file);
  const source = fs.readFileSync(target, "utf8").split("\n");
  const patch = fs
    .readFileSync(
      path.join(root, "patches/capacitor-social-login-8.3.38-apple-security.patch"),
      "utf8",
    )
    .split("\n");
  const fail = () => {
    throw new Error("Apple security patch does not exactly match reviewed source");
  };
  if (
    patch.shift() !== `--- a/${manifest.file}` ||
    patch.shift() !== `+++ b/${manifest.file}` ||
    patch.pop() !== ""
  ) fail();
  const output = [];
  let cursor = 0;
  let index = 0;
  while (index < patch.length) {
    const header = /^@@ -(\d+),(\d+) \+(\d+),(\d+) @@$/.exec(patch[index++]);
    if (!header) fail();
    const [, oldStart, oldCount, newStart, newCount] = header.map(Number);
    if (oldStart - 1 < cursor || oldStart - 1 > source.length) fail();
    output.push(...source.slice(cursor, oldStart - 1));
    cursor = oldStart - 1;
    if (output.length !== newStart - 1) fail();
    let removed = 0;
    let added = 0;
    while (index < patch.length && !patch[index].startsWith("@@")) {
      const line = patch[index++];
      const kind = line[0];
      const content = line.slice(1);
      if (kind !== " " && kind !== "-" && kind !== "+") fail();
      if (kind !== "+") {
        if (source[cursor++] !== content) fail();
        removed++;
      }
      if (kind !== "-") {
        output.push(content);
        added++;
      }
    }
    if (removed !== oldCount || added !== newCount) fail();
  }
  output.push(...source.slice(cursor));
  const patched = output.join("\n");
  // Validate the complete result before making any change to the installed file.
  if (crypto.createHash("sha256").update(patched).digest("hex") !== manifest.after) fail();
  if (hash() !== manifest.before) fail();
  fs.writeFileSync(target, patched);
}
if (hash() !== manifest.after) throw new Error("Apple security patch verification failed");
console.log("Apple native security patch verified");
