# Release Notes Quote Prompt

Close the `v$TARGET_VERSION` entry of `HISTORY.md` with one movie quote: a small thank-you for whoever read the whole entry. This is a non-interactive automation run; do not ask for confirmation.

The script that invokes you is `scripts/release/run-release-notes-catchup.ps1`. It runs you after the entry is written, so the bullets are final: read them, do not change them.

## Inputs (env vars)

| Variable         | Meaning                                     |
| ---------------- | ------------------------------------------- |
| `TARGET_VERSION` | Version without leading `v` (e.g. `0.9.0`). |

## What to write

1. Read the `## v$TARGET_VERSION` section of `HISTORY.md`.
2. Find the release's theme in its bullets (what it is mostly about).
3. Pick ONE real film line that fits that theme: a wink at the changes, not a summary of them.
4. Put it as the LAST line of the entry, after a blank line below the last bullet:

```markdown
- …last bullet.

🎬 "I love it when a plan comes together." — The A-Team (2010)
```

The example shows the format only; do not reuse its film. Do not repeat a film an earlier entry of the file uses.

## Rules

- **Only a line you are sure is genuine and attributed right.** No invented, paraphrased or misattributed quotes. If no line on theme is one you are certain of, take a well-known line you ARE certain of that fits loosely.
- **Short:** at most 20 words.
- **Plain text only:** the line starts with `🎬 `, then the quote in quotation marks, a space, an em dash and a space, the film title and the year in parentheses. No `>`, no italics, no link.
- **Idempotent:** if the entry already ends with a `🎬 ` line, replace it (keep it if it still fits and was correct). One `🎬 ` line per entry, never two.
- Change nothing else in the file.
- **Never** stage, commit or amend.

## Report

In your final message, give the quote and film you chose and, in one line, why it fits.
