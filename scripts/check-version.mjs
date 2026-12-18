#!/usr/bin/env node
// Version guard: the app version lives in ONE place, `[workspace.package]
// version` in the root Cargo.toml. Every crate inherits it, the installer
// takes it from the app's crate, and neither tauri.conf.json nor
// package.json carries one of its own: a second copy is a version that
// drifts.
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

const version = table(read("Cargo.toml"), "workspace.package").match(
  /^\s*version\s*=\s*"([^"]+)"/m,
)?.[1];
if (!version) {
  console.error("version guard: no `version` under [workspace.package] in Cargo.toml");
  process.exit(1);
}

for (const dir of ["app/src-tauri", "crates/gameart"]) {
  const own = table(read(...dir.split("/"), "Cargo.toml"), "package").match(
    /^\s*version\s*=\s*"([^"]+)"/m,
  );
  if (own)
    problems.push(`${dir}/Cargo.toml pins version = "${own[1]}": use \`version.workspace = true\``);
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
