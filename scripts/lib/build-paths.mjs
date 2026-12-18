// The build machine's own folders, and the flags that keep them out of what
// a release ships (docs/releasing.md, "No build-machine paths").
//
// rustc writes absolute source paths into a binary: panic locations and debug
// info of every dependency (the cargo registry), of the standard library (the
// rustup sysroot) and of our own crates (the checkout). MSVC's cl.exe does the
// same through __FILE__ (the C sources of zstd-sys, libsqlite3-sys and
// vswhom-sys), and link.exe writes the PDB's absolute path into the PE debug
// directory. The release scripts compute the remapping HERE, on the build
// machine, at build time — nothing absolute is ever committed — and pass it to
// every build that produces shipped output (`scripts/build-paths.mjs`).
//
// The same folder list is what the release privacy scanner searches for
// (scripts/lib/ship-scan.mjs): one list, so a folder the flags cover is a
// folder the scanner proves gone.
//
// Tests: scripts/test/build-paths.test.mjs.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** Separates the flags in CARGO_ENCODED_RUSTFLAGS. */
export const RUSTFLAGS_SEPARATOR = "\x1f";

/**
 * What each kind of folder becomes in a remapped path. Neutral, and the same
 * on every machine, so two builds of one commit name the same paths.
 */
export const NEUTRAL = Object.freeze({
  home: "/home",
  checkout: "/src",
  target: "/target",
  registry: "/cargo",
  toolchain: "/rustup",
  sysroot: "/rust",
  temp: "/tmp",
  "cloud-sync": "/sync",
});

/**
 * The build machine's folders, each with its kind. Missing values are left
 * out; nothing here touches the disk except `rustc --print sysroot`, which the
 * caller passes in (`sysroot`) so tests stay pure.
 *
 * @param {{
 *   env?: NodeJS.ProcessEnv,
 *   home?: string,
 *   repoRoot: string,
 *   targetDir?: string,
 *   sysroot?: string,
 *   tmp?: string,
 * }} o
 * @returns {{ kind: keyof typeof NEUTRAL, path: string }[]}
 */
export function machinePaths(o) {
  const env = o.env ?? {};
  const home = o.home;
  const join = (/** @type {string|undefined} */ base, /** @type {string} */ part) =>
    base === undefined
      ? undefined
      : (base.includes("\\") ? path.win32 : path.posix).join(base, part);
  const list = [
    ["home", home],
    ["checkout", o.repoRoot],
    ["target", o.targetDir ?? env.CARGO_TARGET_DIR ?? join(o.repoRoot, "target")],
    ["registry", env.CARGO_HOME ?? join(home, ".cargo")],
    ["toolchain", env.RUSTUP_HOME ?? join(home, ".rustup")],
    ["sysroot", o.sysroot],
    ["temp", o.tmp ?? env.TEMP ?? env.TMP ?? env.TMPDIR],
    ["cloud-sync", env.OneDrive],
    ["cloud-sync", env.OneDriveConsumer],
    ["cloud-sync", env.OneDriveCommercial],
  ];
  const seen = new Set();
  const out = [];
  for (const [kind, raw] of list) {
    if (!raw) continue;
    const p = trimSeparators(raw);
    // A drive root or a one-letter folder would match everything.
    if (p.length < MIN_PATH_LENGTH || /^[A-Za-z]:$/.test(p)) continue;
    const key = `${kind}\0${p.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ kind: /** @type {keyof typeof NEUTRAL} */ (kind), path: p });
  }
  return out;
}

/** The shortest path worth mapping or searching for: a shorter one (a drive
 *  root, a one-letter folder) would match everything. */
export const MIN_PATH_LENGTH = 4;

/**
 * Takes `--target-dir <dir>` out of a command line's arguments (the cargo
 * target folder `liveMachinePaths` maps); undefined when it is not given.
 *
 * @param {string[]} args changed in place: the option and its value are removed
 * @returns {string | undefined}
 */
export function takeTargetDir(args) {
  const at = args.indexOf("--target-dir");
  return at === -1 ? undefined : args.splice(at, 2)[1];
}

/** `p` without trailing separators (a drive root keeps none either). */
export function trimSeparators(/** @type {string} */ p) {
  return p.replace(/[\\/]+$/, "");
}

/**
 * The spellings of one path a tool may have used: as given, its real casing
 * on disk (`realpath`, when the caller found one), and both cases of a drive
 * letter — cargo hands rustc whatever spelling the shell's working folder had.
 *
 * @param {string} p
 * @param {string} [real]
 * @returns {string[]}
 */
export function spellings(p, real) {
  const out = new Set();
  for (const s of [p, real]) {
    if (!s) continue;
    const t = trimSeparators(s);
    out.add(t);
    if (/^[A-Za-z]:/.test(t)) {
      out.add(t[0].toUpperCase() + t.slice(1));
      out.add(t[0].toLowerCase() + t.slice(1));
    }
  }
  return [...out];
}

/**
 * `--remap-path-prefix` flags for rustc. rustc applies the LAST mapping that
 * matches, so the shorter (outer) folders come first and the longer (inner)
 * ones last: a registry path inside the home folder becomes `/cargo/...`,
 * not `/home/.cargo/...`.
 *
 * @param {{ kind: keyof typeof NEUTRAL, path: string, real?: string }[]} paths
 * @returns {string[]}
 */
export function remapFlags(paths) {
  const pairs = paths.flatMap((p) =>
    spellings(p.path, p.real).map((from) => ({ from, to: NEUTRAL[p.kind] })),
  );
  pairs.sort((a, b) => a.from.length - b.from.length);
  return pairs.map((p) => `--remap-path-prefix=${p.from}=${p.to}`);
}

/**
 * The CARGO_ENCODED_RUSTFLAGS value: the flags already set, then `extra`.
 * cargo reads CARGO_ENCODED_RUSTFLAGS first, then RUSTFLAGS; whichever one
 * the environment carries is kept, so a developer's own flags survive.
 *
 * @param {NodeJS.ProcessEnv} env
 * @param {string[]} extra
 * @returns {string}
 */
export function encodedRustflags(env, extra) {
  let existing = [];
  if (env.CARGO_ENCODED_RUSTFLAGS) {
    existing = env.CARGO_ENCODED_RUSTFLAGS.split(RUSTFLAGS_SEPARATOR);
  } else if (env.RUSTFLAGS) {
    existing = env.RUSTFLAGS.split(/\s+/);
  }
  return [...existing.filter(Boolean), ...extra].join(RUSTFLAGS_SEPARATOR);
}

/**
 * cl.exe options (for the `_CL_` variable, which cl appends to every command
 * line): `/d1trimfile:<folder>\` per folder, so __FILE__ in the C sources the
 * cc crate compiles names a relative path. The flags already in `_CL_` stay.
 *
 * @param {string | undefined} existing
 * @param {string[]} folders
 * @returns {string}
 */
export function msvcTrimFlags(existing, folders) {
  const flags = folders.map((f) => {
    const dir = `${trimSeparators(f)}\\`;
    // A quoted argument ending in a backslash needs it doubled, or the
    // backslash escapes the closing quote.
    return /\s/.test(dir) ? `"/d1trimfile:${dir}\\"` : `/d1trimfile:${dir}`;
  });
  return [existing, ...flags].filter(Boolean).join(" ");
}

/**
 * link.exe options (for `_LINK_`, appended to every link): the PE debug
 * directory names the PDB by file name only, never by its absolute path in
 * the target folder. `%_PDB%` is link.exe's own placeholder, not a variable.
 *
 * @param {string | undefined} existing
 * @returns {string}
 */
export function msvcLinkFlags(existing) {
  return [existing, "/PDBALTPATH:%_PDB%"].filter(Boolean).join(" ");
}

/**
 * This machine's folders, read from the live environment: the home folder,
 * the checkout `repoRoot`, cargo's target folder, CARGO_HOME, RUSTUP_HOME,
 * the rustc sysroot, the temp folder and the cloud-sync folders. Each carries
 * its real casing on disk when the folder exists.
 *
 * @param {{ repoRoot: string, targetDir?: string, env?: NodeJS.ProcessEnv }} o
 * @returns {{ kind: keyof typeof NEUTRAL, path: string, real?: string }[]}
 */
export function liveMachinePaths(o) {
  const env = o.env ?? process.env;
  let sysroot;
  try {
    sysroot = execFileSync("rustc", ["--print", "sysroot"], { encoding: "utf8" }).trim();
  } catch {
    sysroot = undefined; // no Rust here: nothing of it can ship either
  }
  return machinePaths({
    env,
    home: os.homedir(),
    repoRoot: o.repoRoot,
    targetDir: o.targetDir,
    sysroot,
    tmp: os.tmpdir(),
  }).map((p) => {
    let real;
    try {
      real = fs.realpathSync.native(p.path);
    } catch {
      real = undefined;
    }
    return real && real !== p.path ? { ...p, real } : p;
  });
}

/**
 * The environment a shipped build runs under: rustc remaps every machine
 * folder, cl.exe trims them from __FILE__, link.exe names the PDB by file
 * name alone. Values the environment already had are kept.
 *
 * @param {{ kind: keyof typeof NEUTRAL, path: string, real?: string }[]} paths
 * @param {NodeJS.ProcessEnv} env
 * @returns {{ CARGO_ENCODED_RUSTFLAGS: string, _CL_: string, _LINK_: string }}
 */
export function buildEnv(paths, env) {
  const folders = paths
    .filter((p) => p.kind !== "home" && p.kind !== "temp")
    .flatMap((p) => spellings(p.path, p.real));
  return {
    CARGO_ENCODED_RUSTFLAGS: encodedRustflags(env, remapFlags(paths)),
    _CL_: msvcTrimFlags(env._CL_, folders),
    _LINK_: msvcLinkFlags(env._LINK_),
  };
}
