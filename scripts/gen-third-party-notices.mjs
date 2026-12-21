#!/usr/bin/env node
// Writes app/src-tauri/resources/THIRD_PARTY_NOTICES.txt, the attributions
// the installer ships. Two sources, because two things are distributed:
//
//   1. npm runtime dependencies (package.json `dependencies`), compiled into
//      the page. Dev dependencies never reach a user and are not listed.
//   2. Every Rust crate linked into the program (`cargo metadata` for
//      Windows, workspace members excluded).
//
//   node scripts/gen-third-party-notices.mjs   (also `npm run gen:notices`)
//
// GENERATED, never committed: it follows every lockfile, so a committed copy
// is stale the moment one moves. The release script writes it fresh; any
// other build gets an empty stand-in (app/src-tauri/build.rs).

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(fileURLToPath(import.meta.url), "..", "..");
const OUT = join(ROOT, "app", "src-tauri", "resources", "THIRD_PARTY_NOTICES.txt");

// A crate that uses a license ships its text under one of these names; the
// first linked crate carrying it provides the copy. Looked up at run time, so
// a registry path with a version in it is never written.
const CRATE_LICENSE_FILES = {
  MIT: /^LICENSE-MIT(\.(md|txt))?$/i,
  "Apache-2.0": /^LICENSE-APACHE(\.(md|txt))?$/i,
  Zlib: /^LICENSE-ZLIB/i,
  "Unicode-3.0": /^LICENSE-UNICODE/i,
  "BSL-1.0": /^LICENSE-BOOST/i,
  "0BSD": /^LICENSE-0BSD/i,
  Unlicense: /^UNLICENSE/i,
  "CC0-1.0": /^LICENSE-CC0/i,
  "MIT-0": /^LICENSE-MIT-0/i,
  "MPL-2.0": /^LICENSE-MPL/i,
};

function normalizeUrl(value) {
  if (!value) return "";
  const raw = typeof value === "string" ? value : (value.url ?? "");
  return raw
    .replace(/^git\+/, "")
    .replace(/^git:\/\//, "https://")
    .replace(/^ssh:\/\/git@/, "https://")
    .replace(/\.git$/, "");
}

function npmDependencies(root) {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  return Object.keys(pkg.dependencies ?? {})
    .sort()
    .map((name) => {
      const meta = JSON.parse(
        readFileSync(join(root, "node_modules", ...name.split("/"), "package.json"), "utf8"),
      );
      const license =
        typeof meta.license === "string" ? meta.license : (meta.license?.type ?? "UNKNOWN");
      return {
        name,
        version: meta.version ?? "?",
        license,
        url: normalizeUrl(meta.homepage || meta.repository),
      };
    });
}

/** `manifest` is the workspace's Cargo.toml; `targets` the platforms its
 *  shipped binaries are built for. */
function cargoCrates(manifest, targets) {
  // Resolved for the shipped targets only: the full graph carries gtk/objc2/
  // android crates that never link into a Windows binary.
  const json = execFileSync(
    "cargo",
    [
      "metadata",
      "--format-version",
      "1",
      "--manifest-path",
      manifest,
      ...targets.flatMap((t) => ["--filter-platform", t]),
    ],
    {
      cwd: ROOT,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  const meta = JSON.parse(json);
  const members = new Set(meta.workspace_members);
  const seen = new Map();
  for (const p of meta.packages) {
    if (members.has(p.id)) continue;
    // Only what the build actually resolves — `packages` already is the
    // resolved graph, so this is every crate that can end up linked.
    const key = `${p.name}@${p.version}`;
    if (seen.has(key)) continue;
    seen.set(key, {
      name: p.name,
      version: p.version,
      license: p.license ?? (p.license_file ? `see ${p.license_file}` : "UNKNOWN"),
      url: p.repository ?? p.homepage ?? "",
      dir: dirname(p.manifest_path),
    });
  }
  return [...seen.values()].sort(
    (a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version),
  );
}

function table(rows) {
  const w = (k) => Math.max(...rows.map((r) => String(r[k]).length), k.length);
  const cols = ["name", "version", "license"];
  const line = (r) =>
    cols.map((c) => String(r[c]).padEnd(w(c))).join("  ") + (r.url ? `  ${r.url}` : "");
  return [
    line({ name: "Name", version: "Version", license: "License", url: "Source" }),
    ...rows.map(line),
  ].join("\n");
}

/** The text for one SPDX id: the first linked crate that carries a matching
 *  license file, else one under that license alone with a plain LICENSE. */
function licenseTextFor(spdx, crates) {
  const pattern = CRATE_LICENSE_FILES[spdx];
  if (pattern) {
    for (const c of crates) {
      if (!existsSync(c.dir)) continue;
      const hit = readdirSync(c.dir).find((f) => pattern.test(f));
      if (hit) return readFileSync(join(c.dir, hit), "utf8");
    }
  }
  for (const c of crates) {
    if (c.license !== spdx || !existsSync(c.dir)) continue;
    const hit = readdirSync(c.dir).find((f) => /^LICENSE(\.(md|txt))?$/i.test(f));
    if (hit) return readFileSync(join(c.dir, hit), "utf8");
  }
  return null;
}

function licenseTexts(usedSpdx, crates) {
  const out = [];
  const missing = [];
  for (const spdx of [...usedSpdx].sort()) {
    const text = licenseTextFor(spdx, crates);
    if (text == null) {
      missing.push(spdx);
      continue;
    }
    const rule = "=".repeat(72);
    out.push(`${rule}\n${spdx}\n${rule}\n\n${text.trim()}\n`);
  }
  return { text: out.join("\n"), missing };
}

const npm = npmDependencies(ROOT);
const crates = cargoCrates(join(ROOT, "Cargo.toml"), ["x86_64-pc-windows-msvc"]);

// Which license texts to append. A package offered under a CHOICE ("MIT OR
// Apache-2.0") is used under one of them — the first of PREFERRED it offers —
// so only that text is owed. "AND" means every part applies.
const PREFERRED = ["MIT", "Apache-2.0", "BSD-3-Clause", "BSD-2-Clause", "ISC"];
function chosenLicenses(expr) {
  // The old way to write OR is a slash.
  const words = String(expr).match(/[()/]|[^\s()/]+/g) ?? [];
  return chosen(words.map((w) => (w === "/" ? "OR" : w)));
}
/** The words between each `word` that stands outside parentheses. */
function splitAt(words, word) {
  const parts = [[]];
  let depth = 0;
  for (const w of words) {
    if (w === "(") depth++;
    if (w === ")") depth--;
    if (depth === 0 && w === word) parts.push([]);
    else parts.at(-1).push(w);
  }
  return parts;
}
function chosen(words) {
  // AND binds tighter than OR, so OR splits first.
  const any = splitAt(words, "OR");
  if (any.length > 1) {
    const pick = PREFERRED.find((id) => any.some((a) => a.join(" ") === id));
    return pick ? [pick] : chosen(any[0]);
  }
  const every = splitAt(words, "AND");
  if (every.length > 1) return every.flatMap(chosen);
  return words[0] === "(" ? chosen(words.slice(1, -1)) : [words.join(" ")];
}
const used = new Set();
for (const r of [...npm, ...crates]) for (const id of chosenLicenses(r.license)) used.add(id);
const licenses = licenseTexts(used, crates);

const text = `plaCast: Third-Party Notices
${"=".repeat(72)}

plaCast includes the following third-party software. Each is the work of its
respective authors and is used under the license named beside it. Where a
license requires the full text to accompany the software, it follows at the
end of this file.


1. The page (npm packages compiled into the app)
${"-".repeat(72)}
${table(npm)}


2. The program (Rust crates linked into plaCast.exe)
${"-".repeat(72)}
${table(crates)}


3. License texts
${"-".repeat(72)}
Software offered under a choice of licenses is used under the first of
${PREFERRED.slice(0, -1).join(", ")} or ${PREFERRED.at(-1)} that it offers; that is the
text reproduced here.

${licenses.text}`;

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, text.replace(/\r?\n/g, "\n"), "utf8");
if (licenses.missing.length) {
  console.error(`notices: no license text found for: ${licenses.missing.join(", ")}`);
  process.exit(1);
}
console.log(
  `notices: ${npm.length} npm packages, ${crates.length} crates -> ${OUT.slice(ROOT.length + 1)}`,
);
