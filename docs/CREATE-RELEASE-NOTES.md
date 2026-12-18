# Release Notes Prompt

Update `HISTORY.md` with the entry for `v$TARGET_VERSION`. This is a non-interactive automation run; do not ask for confirmation. If something is ambiguous, state your assumption in one line and proceed.

The script that invokes you is `scripts/release/run-release-notes-catchup.ps1`.

## Inputs (env vars)

| Variable         | Meaning                                                                                                    |
| ---------------- | ---------------------------------------------------------------------------------------------------------- |
| `TARGET_VERSION` | Version without leading `v` (e.g. `0.9.0`).                                                                |
| `RELEASE_DATE`   | ISO date for the heading (`yyyy-mm-dd`).                                                                   |
| `COMMIT_RANGE`   | Git range or single ref to inspect. A single ref means: everything up to it, the first release.            |
| `RELEASE_STATUS` | `new-entry` (insert a fresh section) or `unreleased-extend` (amend the existing `v$TARGET_VERSION` block). |

If an **"Additional instruction from the maintainer for this run"** section follows the context block, treat it as steering for this run only. It never overrides the rules below.

## Workflow

1. Read `README.md` and the top of `HISTORY.md`, so tone, structure and ordering match.
2. Run `git log --reverse --stat "$COMMIT_RANGE"`, then `git show <hash>` on every commit that may change what a user experiences. Commit messages are only an introduction: open the diff. Skip pictures and lockfiles.
3. Write the entry. `HISTORY.md` ships with the app: it names no file, script or internal of this repository. Newest first, under the header block:
   - `new-entry`: a new section directly above the newest `## vX.Y.Z` (or below the header, for the first one).
   - `unreleased-extend`: amend the existing `v$TARGET_VERSION` block; do not repeat its heading.

```markdown
## v$TARGET_VERSION — $RELEASE_DATE

- **New: A concrete change in plain words,** then what it does for the user.
- **Fixed: What the user saw go wrong,** and what happens now.
```

The block may end with a line starting with `🎬 ` (a movie quote). A later step writes and replaces it: leave an existing one where it is, last in its block, and never write one yourself.

## Rules

- **Never** stage, commit or amend.
- Write for someone who prints figures, not for a programmer: plain words, short sentences, the app's own button and field names (Height, Base, Solid, Parts, File, Export, Open file…).
- One bullet per distinct change, opened by **New:**, **Improved:** or **Fixed:** in bold.
- Bug fixes: the symptom, not the mechanism.
- Only what a user notices. No tests, scripts, guards, refactors, build or release tooling.
- The first release (`COMMIT_RANGE` a single ref) lists what the app can do, grouped the way the README groups it, in at most ten bullets; there is nothing "fixed" in a first release.
- Drop what was added and removed within the range, and fixes of things added within it.
- **Never name a game's characters** or quote anything of a game: the app ships nothing of one.

## Report

In your final message, list the bullets you wrote, one line each, and anything you were unsure of.
