// The private-data guard's pattern list. The values that must never reach the
// repository (names of the game's characters, the maintainer's private
// details) live outside every repository, in files read together:
//
//   ~/.config/common/private-patterns.txt   shared by all the owner's repositories
//   ~/.config/placast/private-patterns.txt  this repository's own
//   ~/.config/placast/champion-names.txt    the characters' names, written by a
//                                           tool that reads them off the game
//
// or in the files `PLACAST_PRIVATE_PATTERNS` names (a list, separated like
// PATH). A missing file is skipped; with none, the guard passes with a notice
// (a contributor's clone). One JavaScript regular expression per line, matched
// case-insensitively (`(?-i:…)` makes one case-sensitive); `#` starts a
// comment line.
//
// Findings name the pattern's file and line number, never the value.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const PATTERNS_ENV = "PLACAST_PRIVATE_PATTERNS";
export const PATTERN_FILES = Object.freeze([
  ["common", "private-patterns.txt"],
  ["placast", "private-patterns.txt"],
  ["placast", "champion-names.txt"],
]);

/** @param {NodeJS.ProcessEnv} [env] */
export function patternsPaths(env = process.env) {
  const listed = env[PATTERNS_ENV];
  if (listed !== undefined) return listed.split(path.delimiter).filter(Boolean);
  return PATTERN_FILES.map((parts) => path.join(os.homedir(), ".config", ...parts));
}

/** A pattern file by its folder and name, never the full path (it names the home folder). */
export function patternsLabel(file) {
  return `${path.basename(path.dirname(file))}/${path.basename(file)}`;
}

/**
 * The patterns of one file's text, plus all of them joined, so a clean line
 * costs one match instead of one per pattern.
 *
 * @param {string} text
 * @param {string} [file]
 * @returns {{ any: RegExp, each: { file: string, line: number, re: RegExp }[] }}
 */
export function parsePatterns(text, file = "patterns") {
  const each = text.split(/\r?\n/).flatMap((raw, i) => {
    const source = raw.trim();
    if (source === "" || source.startsWith("#")) return [];
    try {
      return [{ file, line: i + 1, re: new RegExp(source, "i") }];
    } catch {
      // Never echo the pattern itself: it is private.
      throw new Error(`private patterns: ${file}:${i + 1} is not a valid regular expression`);
    }
  });
  return { any: new RegExp(each.map((p) => `(?:${p.re.source})`).join("|") || "(?!)", "i"), each };
}

/** Every pattern file that exists, parsed; `undefined` when none does. */
export function loadPatterns(env = process.env) {
  const files = patternsPaths(env).filter((f) => fs.existsSync(f));
  if (files.length === 0) return undefined;
  return files.map((f) => parsePatterns(fs.readFileSync(f, "utf8"), patternsLabel(f)));
}

/**
 * `text` with the GitHub forms of an account blanked out: its no-reply
 * address (and the login as the name before it) and github.com URLs. The
 * login is a pattern elsewhere; these are the forms it may take in public.
 *
 * @param {string} text
 */
export function maskGitHub(text) {
  const blank = (m) => " ".repeat(m.length);
  return text
    .replace(/\b([\w-]+) <\d+\+\1@users\.noreply\.github\.com>/g, blank)
    .replace(/\d+\+[\w-]+@users\.noreply\.github\.com/g, blank)
    .replace(/github\.com\/[\w./-]+/g, blank);
}

/**
 * The findings in one text: `<where>:<line>:<column>: private pattern <file>:<n>`.
 *
 * @param {string} text
 * @param {ReturnType<typeof parsePatterns>[]} sets
 * @param {string} where
 */
export function findPrivate(text, sets, where) {
  const found = [];
  maskGitHub(text)
    .split(/\r?\n/)
    .forEach((line, i) => {
      for (const { any, each } of sets) {
        if (!any.test(line)) continue;
        for (const p of each) {
          const m = p.re.exec(line);
          if (m)
            found.push(`${where}:${i + 1}:${m.index + 1}: private pattern ${p.file}:${p.line}`);
        }
      }
    });
  return found;
}
