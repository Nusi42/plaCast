import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { notesIn, noteTexts } from "../lib/notes.mjs";

const SOURCE = new URL("../../crates/gameart/showcase.json", import.meta.url);

test("every note of showcase.json is found in the file as it is, and none once stripped", () => {
  const text = readFileSync(SOURCE, "utf8");
  const notes = noteTexts(JSON.parse(text));
  assert.deepEqual(
    notesIn(Buffer.from(text), notes),
    notes.map((n) => n.key),
  );
  const stripped = JSON.stringify(
    JSON.parse(text, (key, value) => (/^_[^_]/.test(key) ? undefined : value)),
  );
  assert.deepEqual(notesIn(Buffer.from(stripped), notes), []);
});

test("a note nobody could look for is an error, and so is a file without notes", () => {
  assert.throws(() => noteTexts({ _short: "too short" }), /_short/);
  assert.throws(() => noteTexts({ __data: "this is data and always ships" }), /no notes/);
});
