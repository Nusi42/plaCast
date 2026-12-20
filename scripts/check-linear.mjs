#!/usr/bin/env node
// No merge commits in what a push adds (CONTRIBUTING.md): branches are
// combined by rebasing onto the target and a fast-forward, so `main` stays a
// straight line (GitHub's ruleset on `main` requires it too). Run by the
// pre-push hook (scripts/lib/push-plan.mjs); reads git's ref lines on stdin
// and checks the pushing checkout.
import { execFileSync } from "node:child_process";
import fs from "node:fs";

import { checkoutRoot } from "./lib/checkout-role.mjs";
import { hasCommit, parsePushLines, pushedRange, remoteArg } from "./lib/push-plan.mjs";

const root = checkoutRoot(process.cwd());
const merges = [];
for (const ref of parsePushLines(fs.readFileSync(0, "utf8"))) {
  const range = pushedRange(ref, (sha) => hasCommit(root, sha), remoteArg(process.argv));
  if (range === undefined) continue;
  const out = execFileSync("git", ["log", "--merges", "--format=%h %s", ...range], {
    cwd: root,
    encoding: "utf8",
  });
  merges.push(...out.split("\n").filter(Boolean));
}

if (merges.length === 0) {
  console.log("linear: no merge commits to push");
} else {
  for (const merge of merges) console.error(`merge commit ${merge}`);
  console.error(
    `\nlinear: ${merges.length} merge commit(s) in the push. Combine branches by rebasing ` +
      "onto the target branch (`git rebase <target>`, then `git merge --ff-only`), never " +
      "with a merge commit (CONTRIBUTING.md).",
  );
  process.exitCode = 1;
}
