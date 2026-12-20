#!/usr/bin/env node
// The pre-push hook (.githooks/pre-push, CONTRIBUTING.md): decides from
// the checkout's role and the remote's URL what the push runs
// (scripts/lib/push-plan.mjs) and runs it in the pushing checkout. A refusal
// names the command to use instead. git passes the remote's name and URL as
// arguments and the ref lines on stdin.
//
// Runs on load, never behind an "is this the main module" test: a hook that
// silently did nothing would let every push through.
//
// Never bypass it with `git push --no-verify`: fix the finding instead.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { checkoutRoot } from "./lib/checkout-role.mjs";
import {
  REMOTE_OPTION,
  checkoutRole,
  isConfiguredRemote,
  isMasterUrl,
  masterOf,
  parsePushLines,
  pushPlan,
} from "./lib/push-plan.mjs";

/** The checkout these scripts belong to (the hook's own). */
const scriptsRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/**
 * @param {string[]} argv `<remote name> <remote URL>`
 * @returns {number} the exit code
 */
function main(argv) {
  const [remote = "", url = remote] = argv;
  const root = checkoutRoot(process.cwd());
  const input = fs.readFileSync(0, "utf8");
  const plan = pushPlan({
    role: checkoutRole(root),
    url,
    refs: parsePushLines(input),
    master: masterOf(root),
    intoMaster: isMasterUrl(root, url),
  });
  // Only a configured remote has remote-tracking branches to leave out.
  const named = isConfiguredRemote(root, remote) ? [REMOTE_OPTION, remote] : [];
  if ("refusal" in plan) {
    console.error(`pre-push: refused: ${plan.refusal}`);
    return 1;
  }
  for (const step of plan.steps) {
    console.log(`pre-push: ${step.title}`);
    // The script is this checkout's; it checks the pushing one.
    const [script, ...args] = step.args;
    if (step.stdin === true) args.push(...named);
    const result = spawnSync(process.execPath, [path.join(scriptsRoot, script), ...args], {
      cwd: root,
      input: step.stdin === true ? input : "",
      stdio: ["pipe", "inherit", "inherit"],
    });
    if (result.status !== 0) {
      console.error(`pre-push: ${step.id} failed. Fix the findings; never push with --no-verify.`);
      return 1;
    }
  }
  return 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  console.error(`pre-push: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
