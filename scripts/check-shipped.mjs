#!/usr/bin/env node
// The release privacy scanner (docs/releasing.md, "No build-machine paths"):
// fails when a shipped file names this machine (its home folder, user name,
// checkout, cargo registry, rustup toolchain, target, temp or cloud-sync
// folder) or matches a private pattern. The search itself is
// scripts/lib/ship-scan.mjs.
//
//   node scripts/check-shipped.mjs [--target-dir <dir>] <file or folder>...
//
// release:win runs it on everything the installer packs and on the
// installer, release:publish on what it uploads. A finding names the file,
// the byte offset and the kind of value, never the value.
import os from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { liveMachinePaths, takeTargetDir } from "./lib/build-paths.mjs";
import { loadPatterns, patternsPaths } from "./lib/private-patterns.mjs";
import { needles, scanPaths, userNames } from "./lib/ship-scan.mjs";

/** How many places of one kind in one file are listed before the rest are counted. */
const SHOWN_PER_KIND = 5;

const args = process.argv.slice(2);
const targetDir = takeTargetDir(args);
const targets = args;
if (targets.length === 0) {
  console.error("usage: node scripts/check-shipped.mjs [--target-dir <dir>] <file or folder>...");
  process.exit(2);
}

const root = join(fileURLToPath(import.meta.url), "..", "..");
// What ships is checked against the patterns, so they must be there.
const sets = loadPatterns();
if (sets === undefined) {
  console.error(
    `shipped: no private-pattern file found (${patternsPaths().join(", ")}); nothing ships unchecked.`,
  );
  process.exit(1);
}
const patterns = sets.flatMap((s) => s.each);

const list = needles({
  paths: liveMachinePaths({ repoRoot: root, targetDir }),
  userNames: userNames(process.env, os.homedir()),
});
const { files, found } = scanPaths(targets, list, patterns);

/** @type {Map<string, typeof found>} */
const groups = new Map();
for (const f of found) {
  const key = `${f.file}\0${f.kind}`;
  groups.set(key, [...(groups.get(key) ?? []), f]);
}
for (const group of groups.values()) {
  for (const f of group.slice(0, SHOWN_PER_KIND)) {
    console.error(`${f.file} @0x${f.offset.toString(16)}: ${f.kind} (${f.encoding})`);
  }
  if (group.length > SHOWN_PER_KIND) {
    console.error(`${group[0].file}: ${group.length - SHOWN_PER_KIND} more ${group[0].kind}`);
  }
}
if (found.length > 0) {
  const kinds = [...new Set(found.map((f) => f.kind))].sort().join(", ");
  console.error(`\nshipped: ${found.length} finding(s) in ${files} file(s): ${kinds}`);
  process.exitCode = 1;
} else {
  console.log(`shipped: clean (${files} file(s))`);
}
