#!/usr/bin/env node
// Version guard: the app version lives in ONE place, `[workspace.package]
// version` in the root Cargo.toml. Every crate inherits it, the installer
// takes it from the app's crate, and neither tauri.conf.json nor
// package.json carries one of its own: a second copy is a version that
// drifts. Cargo.lock has to record the version; it must be the same one.
//
//   node scripts/check-version.mjs   (also `npm run check:version`)

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(fileURLToPath(import.meta.url), "..", "..");
const read = (...p) => readFileSync(join(ROOT, ...p), "utf8");
const problems = [];

/** The body of one TOML table, up to the next `[section]` header. */
const table = (toml, name) =>
  toml.split(new RegExp(`^\\[${name.replace(".", "\\.")}\\]$`, "m"))[1]?.split(/^\[/m)[0] ?? "";

/** The string a TOML table sets `key` to; undefined when it sets none. */
const string = (body, key) => body.match(new RegExp(`^\\s*${key}\\s*=\\s*"([^"]+)"`, "m"))?.[1];

const root = read("Cargo.toml");
const version = string(table(root, "workspace.package"), "version");
if (!version) {
  console.error("version guard: no `version` under [workspace.package] in Cargo.toml");
  process.exit(1);
}

const members = table(root, "workspace").match(/^\s*members\s*=\s*\[([^\]]*)\]/m)?.[1] ?? "";
const crates = [...members.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
if (crates.length === 0) problems.push("Cargo.toml lists no workspace members to check");
const lock = read("Cargo.lock");
for (const dir of crates) {
  const crate = table(read(...dir.split("/"), "Cargo.toml"), "package");
  const own = string(crate, "version");
  if (own)
    problems.push(`${dir}/Cargo.toml pins version = "${own}": use \`version.workspace = true\``);
  const name = string(crate, "name");
  const locked = lock.match(new RegExp(`^name = "${name}"\\r?\\nversion = "([^"]+)"`, "m"))?.[1];
  if (locked !== version)
    problems.push(
      `Cargo.lock records ${name} ${locked}: run \`cargo update --workspace --offline\``,
    );
}
if (JSON.parse(read("app", "src-tauri", "tauri.conf.json")).version !== undefined) {
  problems.push('app/src-tauri/tauri.conf.json sets "version": remove the key');
}
if (JSON.parse(read("package.json")).version !== undefined) {
  problems.push('package.json sets "version": remove the key, nothing reads it');
}

if (problems.length === 0) {
  console.log(`version guard: clean, version ${version} (Cargo.toml, one place).`);
  process.exit(0);
}
console.error(`version guard: the version is ${version}, from Cargo.toml; keep it the only one.`);
for (const p of problems) console.error(`  ${p}`);
process.exit(1);
