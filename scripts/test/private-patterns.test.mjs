// The private-data guard on made-up patterns only.
import assert from "node:assert/strict";
import test from "node:test";
import { findPrivate, parsePatterns } from "../lib/private-patterns.mjs";

const sets = [
  parsePatterns("# a note\n\\bsecretword\\b\n(?-i:(?<![\\w/-])Zorbo(?![\\w-]))\n", "x/p.txt"),
];

test("a pattern is found, named by file and line, never by value", () => {
  assert.deepEqual(findPrivate("ok\nsee SecretWord here", sets, "a.md"), [
    "a.md:2:5: private pattern x/p.txt:2",
  ]);
});

test("a case-sensitive pattern keeps its case and skips path segments", () => {
  assert.equal(findPrivate("zorbo", sets, "a").length, 0);
  assert.equal(findPrivate("Shader/Zorbo/Steam", sets, "a").length, 0);
  assert.equal(findPrivate("a Zorbo b", sets, "a").length, 1);
});

test("a login is allowed in its GitHub forms only", () => {
  const login = [parsePatterns("\\bsomeone\\b", "x/p.txt")];
  assert.equal(findPrivate("someone <1+someone@users.noreply.github.com>", login, "a").length, 0);
  assert.equal(findPrivate("https://github.com/someone/repo", login, "a").length, 0);
  assert.equal(findPrivate("by someone", login, "a").length, 1);
});
