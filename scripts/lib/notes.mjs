// The notes of `showcase.json` (its keys with one leading `_`) stay out of what
// ships: `crates/gameart/build.rs` strips them, and check-notes.mjs looks for
// their text in what was built.

/** Too short a text could be in a program by chance. */
const LEAST = 24;

/** A piece of each note to look for: plain characters that JSON writes as they
 *  are. Throws for a note without one, which nobody could look for.
 *  @param {unknown} json
 *  @returns {{ key: string, text: string }[]} */
export function noteTexts(json) {
  /** @type {{ key: string, text: string }[]} */
  const out = [];
  /** @param {unknown} value */
  const walk = (value) => {
    if (value == null || typeof value !== "object") return;
    for (const [key, item] of Object.entries(value)) {
      if (!/^_[^_]/.test(key)) walk(item);
      else {
        const runs = JSON.stringify(item).match(/[ !#-[\]-~]+/g) ?? [];
        const text = runs.sort((a, b) => b.length - a.length)[0] ?? "";
        if (text.length < LEAST) throw new Error(`${key}: no text long enough to look for`);
        out.push({ key, text });
      }
    }
  };
  walk(json);
  if (out.length === 0) throw new Error("no notes found: nothing to look for");
  return out;
}

/** The keys of the notes whose text `bytes` holds.
 *  @param {Buffer} bytes
 *  @param {{ key: string, text: string }[]} notes */
export const notesIn = (bytes, notes) =>
  notes.filter((n) => bytes.includes(n.text)).map((n) => n.key);
