#!/usr/bin/env node
// Refuses a commit that would put someone else's material or private data
// into this repository. plaCast ships code only: everything it shows is read
// from the user's own install at run time.
//
//   node scripts/check-clean.mjs                 the staged files (pre-commit)
//   node scripts/check-clean.mjs --all           every file git would see
//   node scripts/check-clean.mjs --message <f>   a commit message and the
//                                                commit's identity (commit-msg)
//
// Rules for files:
// 1. Only text files of the kinds listed below, plus the app's own icons and
//    the README's pictures.
// 2. No file over 512 KiB, apart from the lock files.
// 3. No match of the private patterns (scripts/lib/private-patterns.mjs), in a
//    file's name or text. The patterns live outside the repository.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import {
  findPrivate,
  loadPatterns,
  patternsPaths,
  patternsLabel,
} from "./lib/private-patterns.mjs";

const TEXT =
  /\.(rs|ts|tsx|mjs|js|json|md|toml|html|css|txt|yml|yaml|svg|ps1|gitignore|gitattributes)$/i;
// The app's icons, and the README's pictures (made by scripts/readme-shots.mjs from
// free models, never from a game).
const ICONS = /^(app\/src-tauri\/icons|docs\/media)\/[^/]+\.(png|ico|icns)$/;
const NAMED = new Set([
  "LICENSE",
  "Cargo.lock",
  "package-lock.json",
  "pre-commit",
  "commit-msg",
  "pre-push",
]);
const LOCKS = new Set(["Cargo.lock", "package-lock.json"]);
const MAX = 512 * 1024;

/** git's answer as bytes: a staged file may be larger than node's own limit. */
const gitBytes = (...args) => execFileSync("git", args, { maxBuffer: Infinity });
const git = (...args) => gitBytes(...args).toString("utf8");
const patterns = loadPatterns();
if (!patterns) {
  const looked = patternsPaths().map(patternsLabel).join(", ");
  console.warn(`check-clean: no pattern file (${looked}), the private rule is skipped`);
}
const privateIn = (text, where) => (patterns ? findPrivate(text, patterns, where) : []);

const problems = [];
const at = process.argv.indexOf("--message");
if (at > 0) {
  problems.push(...privateIn(readFileSync(process.argv[at + 1], "utf8"), "commit message"));
  for (const who of ["GIT_AUTHOR_IDENT", "GIT_COMMITTER_IDENT"]) {
    problems.push(...privateIn(git("var", who), who));
  }
} else {
  const all = process.argv.includes("--all");
  // -z: names as they are; git quotes one that is not plain ASCII otherwise.
  const files = (
    all
      ? git("ls-files", "-z", "-co", "--exclude-standard")
      : git("diff", "-z", "--cached", "--name-only", "--diff-filter=ACMR")
  )
    .split("\0")
    // A tracked file deleted from the folder is still listed.
    .filter((f) => f !== "" && (!all || existsSync(f)));
  const read = (f) => (all ? readFileSync(f) : gitBytes("show", `:${f}`));
  for (const file of files) {
    const base = file.split("/").pop();
    problems.push(...privateIn(file, "(file name)").map((p) => `${file} ${p}`));
    if (ICONS.test(file)) continue;
    if (!TEXT.test(file) && !NAMED.has(base)) {
      problems.push(`${file}: not a kind of file this repository holds`);
      continue;
    }
    const bytes = read(file);
    if (bytes.length > MAX && !LOCKS.has(base))
      problems.push(`${file}: ${bytes.length} bytes, more than ${MAX}`);
    problems.push(...privateIn(bytes.toString("utf8"), file));
  }
}
if (problems.length) {
  console.error(problems.join("\n"));
  console.error(
    `\ncheck-clean: ${problems.length} problem(s). Nothing was committed. Remove the value ` +
      "(a finding names its pattern by file and line); never copy it anywhere else.",
  );
  process.exit(1);
}
console.log("check-clean: clean");
