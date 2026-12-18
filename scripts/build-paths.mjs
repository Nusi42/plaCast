#!/usr/bin/env node
// Prints, as JSON, the environment a shipped build runs under
// (scripts/lib/build-paths.mjs): CARGO_ENCODED_RUSTFLAGS with a
// --remap-path-prefix for every folder of this machine, _CL_ and _LINK_ for
// MSVC. The release script sets these before its first cargo call; the
// values are computed here, at build time, and never committed.
//
//   node scripts/build-paths.mjs [--target-dir <dir>]
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { buildEnv, liveMachinePaths, takeTargetDir } from "./lib/build-paths.mjs";

const root = join(fileURLToPath(import.meta.url), "..", "..");
const targetDir = takeTargetDir(process.argv.slice(2));
const paths = liveMachinePaths({ repoRoot: root, targetDir });
process.stdout.write(JSON.stringify(buildEnv(paths, process.env)));
