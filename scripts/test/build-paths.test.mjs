// The build-path flags (scripts/lib/build-paths.mjs, docs/releasing.md "No
// build-machine paths"). Neutral made-up paths only.
// Run: npm run test:scripts
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  buildEnv,
  encodedRustflags,
  machinePaths,
  msvcLinkFlags,
  msvcTrimFlags,
  remapFlags,
  RUSTFLAGS_SEPARATOR,
  spellings,
} from "../lib/build-paths.mjs";

const WIN = machinePaths({
  env: { TEMP: "C:\\Users\\dev\\AppData\\Local\\Temp" },
  home: "C:\\Users\\dev",
  repoRoot: "C:\\work\\project",
  sysroot: "C:\\Users\\dev\\.rustup\\toolchains\\stable-x86_64-pc-windows-msvc",
});

test("the machine's folders get their defaults from the home folder and the checkout", () => {
  assert.deepEqual(
    WIN.map((p) => [p.kind, p.path]),
    [
      ["home", "C:\\Users\\dev"],
      ["checkout", "C:\\work\\project"],
      ["target", "C:\\work\\project\\target"],
      ["registry", "C:\\Users\\dev\\.cargo"],
      ["toolchain", "C:\\Users\\dev\\.rustup"],
      ["sysroot", "C:\\Users\\dev\\.rustup\\toolchains\\stable-x86_64-pc-windows-msvc"],
      ["temp", "C:\\Users\\dev\\AppData\\Local\\Temp"],
    ],
  );
  const posix = machinePaths({
    env: { CARGO_HOME: "/opt/cargo/" },
    home: "/home/dev",
    repoRoot: "/",
  });
  assert.deepEqual(
    posix.map((p) => [p.kind, p.path]),
    [
      ["home", "/home/dev"],
      ["target", "/target"],
      ["registry", "/opt/cargo"],
      ["toolchain", "/home/dev/.rustup"],
    ],
    "a root checkout is too short to search; trailing separators go",
  );
});

test("a drive letter is spelled both ways", () => {
  assert.deepEqual(spellings("c:\\work\\project\\"), ["c:\\work\\project", "C:\\work\\project"]);
  assert.deepEqual(spellings("/home/dev", "/home/dev"), ["/home/dev"]);
});

test("inner folders are remapped after outer ones, since rustc takes the last match", () => {
  const flags = remapFlags(WIN.filter((p) => ["home", "registry", "checkout"].includes(p.kind)));
  assert.deepEqual(flags, [
    "--remap-path-prefix=C:\\Users\\dev=/home",
    "--remap-path-prefix=c:\\Users\\dev=/home",
    "--remap-path-prefix=C:\\work\\project=/src",
    "--remap-path-prefix=c:\\work\\project=/src",
    "--remap-path-prefix=C:\\Users\\dev\\.cargo=/cargo",
    "--remap-path-prefix=c:\\Users\\dev\\.cargo=/cargo",
  ]);
});

test("flags already set are kept, CARGO_ENCODED_RUSTFLAGS before RUSTFLAGS", () => {
  const s = RUSTFLAGS_SEPARATOR;
  assert.equal(encodedRustflags({}, ["-a"]), "-a");
  assert.equal(
    encodedRustflags({ RUSTFLAGS: " -C  target-cpu=native " }, ["-a"]),
    `-C${s}target-cpu=native${s}-a`,
  );
  assert.equal(
    encodedRustflags({ CARGO_ENCODED_RUSTFLAGS: `-C${s}x=y z`, RUSTFLAGS: "-ignored" }, ["-a"]),
    `-C${s}x=y z${s}-a`,
  );
});

test("MSVC: __FILE__ is trimmed per folder, the PDB is named by file name", () => {
  assert.equal(
    msvcTrimFlags("/nologo", ["C:\\work\\project", "C:\\dev tools\\cargo\\"]),
    '/nologo /d1trimfile:C:\\work\\project\\ "/d1trimfile:C:\\dev tools\\cargo\\\\"',
  );
  assert.equal(msvcLinkFlags(undefined), "/PDBALTPATH:%_PDB%");
  assert.equal(msvcLinkFlags("/LTCG"), "/LTCG /PDBALTPATH:%_PDB%");
});

test("the build environment covers every folder and keeps what was set", () => {
  const env = buildEnv(WIN, { RUSTFLAGS: "-Dwarnings", _CL_: "/W4" });
  const flags = env.CARGO_ENCODED_RUSTFLAGS.split(RUSTFLAGS_SEPARATOR);
  assert.equal(flags[0], "-Dwarnings");
  for (const p of WIN) {
    assert.ok(
      flags.some((f) => f.startsWith(`--remap-path-prefix=${p.path}=`)),
      p.kind,
    );
  }
  assert.ok(env._CL_.startsWith("/W4 /d1trimfile:"));
  assert.ok(!env._CL_.includes("Temp"), "the temp folder holds no C source");
  assert.equal(env._LINK_, "/PDBALTPATH:%_PDB%");
});
