# Releasing

```powershell
npm run release-notes:catchup        # HISTORY.md: the entry for the coming version
git commit -am "docs(history): ..."  # review it first
npm run release:win                  # build, tag, bump
npm run release:publish              # push and make the GitHub release
```

Release and publish run in the master checkout, the only one that pushes to
GitHub. A work folder never does.

## The version

It lives once, in `[workspace.package]` of the root `Cargo.toml`. Every crate
inherits it and the installer takes it from the app's crate;
`tauri.conf.json` and `package.json` carry none (`npm run check:version`
fails on a second copy). `Cargo.lock` records it too:
`scripts/release/version.ps1` writes both together, and the same check fails
when they differ.

Between releases the tree carries `X.Y.Z-dev`. `release:win` ships `X.Y.Z`,
then bumps to the next `-dev`: patch by default, `-- -Bump minor` or
`-- -Bump major` for the others. To ship a number the sequence would not
reach, set it by hand in `Cargo.toml` (keep `-dev`) and run
`cargo update --workspace --offline`.

## `npm run release:win`

`scripts/release/release-win.ps1`, in order:

1. **Preflight**: refuses a dirty tree, a version already tagged, one
   already built into `releases/`, and one without its `HISTORY.md` entry.
2. Strips `-dev` from the version.
3. **Build paths**: `scripts/build-paths.mjs` prints the flags that remap
   this machine's folders out of the binaries (below), set for every compile
   of the run.
4. **From zero**: `npm run clean` (`cargo clean`) and `npm ci`. `-NoClean`
   gives that up, for a re-run after a late failure.
5. **Gates**: the version guard and the commit guard (`check-clean --all`);
   then, unless answered `n` within five seconds or `-SkipTests`,
   `npm run check`, whole. Its viewer tests need Chromium once
   (`npx playwright install chromium`).
6. **Third-party notices**: `scripts/gen-third-party-notices.mjs` writes the
   attributions of every npm runtime package and every crate linked on
   Windows. Generated, never committed; any other build gets an empty
   stand-in from `app/src-tauri/build.rs`, and the release refuses an empty
   one.
7. `npm run build`: the NSIS installer, per user, no elevation.
8. **Notes check**: `scripts/check-notes.mjs` finds none of the notes of
   `crates/gameart/showcase.json` in the program (`build.rs` there strips
   them). Then the **privacy scan** of the program, every file the installer
   carries and the installer.
9. Copies the installer to `releases/plaCast_X.Y.Z_x64-setup.exe`, unless
   the tree changed or `HEAD` moved during the build: then nothing is released.
10. Commits `chore(release): X.Y.Z`, tags it `vX.Y.Z` (local), writes
    `releases/plaCast_X.Y.Z.release.json` for publishing, bumps and commits
    `chore(release): start N-dev`.

A failure before the drop puts `Cargo.toml` and `Cargo.lock` back byte for
byte. `npm run release:win-dev` is the fast loop: it keeps the `-dev`
version, skips clean and tests, and writes nothing to the tree.

The installed program: `plaCast.exe`, `LICENSE.txt`, `HISTORY.txt` and
`THIRD_PARTY_NOTICES.txt`, listed file by file under `bundle.resources` in
`tauri.conf.json`.

## `npm run release:publish`

`scripts/release/publish-release.ps1` reads the newest manifest in
`releases/` (`-- -Version X.Y.Z` picks one) and checks everything first: the
commit on `main`, the tag on it, a `## vX.Y.Z` entry in that commit's
`HISTORY.md`, `gh` logged in, the privacy scan of the installer and of the
release text. It shows the text and asks for `yes` (`-- -Yes` skips that).
Then `git push github main --follow-tags`, and the GitHub release on the
pushed tag with the entry as its text and the installer attached. Each step
accepts work already done, so a re-run continues.

## Release notes

`npm run release-notes:catchup` drives Claude over the commits since the
last `vX.Y.Z` tag and writes the entry for the version in `Cargo.toml` into
`HISTORY.md`, and the entry of any tagged release it lacks (`-All`: every
one). The prompts are `docs/CREATE-RELEASE-NOTES.md` and
`docs/RELEASE-NOTES-QUOTE.md`, which ends the entry with one movie quote
(`-NoQuote` skips it). Claude never commits: review the entry, then commit
it. A clone without tags runs `git fetch --tags` first.

## No build-machine paths

Nothing a user downloads may name the computer it was built on: not the home
folder or the user name, the checkout, the cargo registry, the rustup
toolchain, the target, temp or cloud-sync folders, nor anything in the
private-pattern files. The public GitHub account may appear.

- **At build time** `scripts/lib/build-paths.mjs` gives rustc a
  `--remap-path-prefix` per folder (`CARGO_ENCODED_RUSTFLAGS`), cl.exe a
  `/d1trimfile` per folder (`_CL_`) and link.exe `/PDBALTPATH:%_PDB%`
  (`_LINK_`). Computed on the build machine, never committed.
- **Before anything ships** `scripts/check-shipped.mjs` reads every file as
  UTF-8 and UTF-16LE (zips and `data:` URIs unpacked) and searches for this
  machine's folders, the user name and the private patterns. An NSIS
  installer's payload is compressed, so in it only the folders are searched,
  which is why what it carries is scanned first. A finding names the file,
  the offset and the kind, never the value. `npm run check:shipped -- <path>`
  scans anything by hand.

Tests: `scripts/test/build-paths.test.mjs`, `scripts/test/ship-scan.test.mjs`.

## Not yet automated

Code signing: without it Windows SmartScreen warns on first run.
