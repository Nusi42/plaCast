#!/usr/bin/env node
// Fails when a built program holds a note of `showcase.json`, which
// crates/gameart/build.rs strips. release:win runs it on the program.
//
//   node scripts/check-notes.mjs <program>...
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { notesIn, noteTexts } from "./lib/notes.mjs";

const files = process.argv.slice(2);
if (files.length === 0) {
  console.error("usage: node scripts/check-notes.mjs <program>...");
  process.exit(2);
}
const root = join(fileURLToPath(import.meta.url), "..", "..");
const source = readFileSync(join(root, "crates", "gameart", "showcase.json"), "utf8");
const notes = noteTexts(JSON.parse(source));
for (const file of files) {
  const found = notesIn(readFileSync(file), notes);
  if (found.length === 0) continue;
  console.error(`notes: ${file} holds ${found.join(", ")} of showcase.json`);
  process.exitCode = 1;
}
if (!process.exitCode) console.log(`notes: none of ${notes.length} in ${files.length} file(s)`);
