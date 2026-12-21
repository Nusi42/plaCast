// The push decision (scripts/lib/push-plan.mjs, CONTRIBUTING.md) for every
// combination of checkout role, remote URL and pushed refs, and the roles
// themselves. Neutral made-up paths only. Run: npm run check
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { LOCAL_ENV, ROLE_KEY, markedAsMaster } from "../lib/checkout-role.mjs";
import {
  CLEAN_TREE,
  FULL_CHECK,
  LINEAR,
  MESSAGES,
  PUBLIC_REMOTE,
  PUBLISH_BRANCH,
  checkoutRole,
  isLocalUrl,
  isMasterUrl,
  masterOf,
  parsePushLines,
  publishCommand,
  publishable,
  pushPlan,
  pushedRange,
  remoteArg,
} from "../lib/push-plan.mjs";

const NETWORK_URL = "https://example.com/repo.git";
const ZERO_SHA = "0".repeat(40);
const LOCAL_URLS = [
  "C:\\work\\master",
  "C:/work/master",
  "\\\\host\\share\\master",
  "/home/sam/master",
  "../master",
  "./master",
  "file:///C:/work/master",
];
const NETWORK_URLS = [NETWORK_URL, "ssh://git@example.com/r.git", "git@example.com:r.git"];

const MAIN = { localRef: "refs/heads/main", remoteRef: "refs/heads/main" };
const TAG = { localRef: "refs/tags/v1.2.3", remoteRef: "refs/tags/v1.2.3" };

/** @param {ReturnType<typeof pushPlan>} plan */
const ids = (plan) => ("steps" in plan ? plan.steps.map((s) => s.id) : plan.refusal);

/** git in `dir`, without the user's hooks. */
const git = (dir, args) =>
  execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

test("a remote URL is local when it names a path", () => {
  for (const url of LOCAL_URLS) assert.equal(isLocalUrl(url), true, url);
  for (const url of NETWORK_URLS) assert.equal(isLocalUrl(url), false, url);
});

test("a plain clone runs the linear check and the full check for every push", () => {
  for (const url of [...LOCAL_URLS, ...NETWORK_URLS]) {
    assert.deepEqual(ids(pushPlan({ role: "plain", url, refs: [MAIN] })), [
      LINEAR.id,
      FULL_CHECK.id,
    ]);
  }
});

test("a work folder pushes to a local path with the messages, the linear check and the full check", () => {
  for (const url of LOCAL_URLS) {
    const branch = { localRef: "refs/heads/WIN2", remoteRef: "refs/heads/WIN2" };
    assert.deepEqual(ids(pushPlan({ role: "work", url, refs: [branch] })), [
      MESSAGES.id,
      LINEAR.id,
      FULL_CHECK.id,
    ]);
  }
});

test("a work folder never pushes to a network remote, and is told the master's command", () => {
  for (const url of NETWORK_URLS) {
    const plan = pushPlan({ role: "work", url, refs: [MAIN], master: "C:\\m" });
    assert.ok("refusal" in plan);
    assert.match(plan.refusal, /a work folder pushes only to a sibling work folder/);
    assert.ok(plan.refusal.includes(publishCommand("C:\\m")));
  }
});

test("release:publish pushes to the same remote and branch", () => {
  const script = fs.readFileSync(
    new URL("../release/publish-release.ps1", import.meta.url),
    "utf8",
  );
  assert.equal(/\$Remote = "([^"]+)"/.exec(script)?.[1], PUBLIC_REMOTE);
  assert.equal(/\$Branch = "([^"]+)"/.exec(script)?.[1], PUBLISH_BRANCH);
});

test("the master never pushes to a local path", () => {
  for (const url of LOCAL_URLS) {
    const plan = pushPlan({ role: "master", url, refs: [MAIN] });
    assert.ok("refusal" in plan);
    assert.match(plan.refusal, /the master pushes only to the public remote/);
  }
});

test("the master publishes main and release tags with checks that build nothing", () => {
  for (const url of NETWORK_URLS) {
    for (const refs of [[MAIN], [TAG], [MAIN, TAG], []]) {
      assert.deepEqual(ids(pushPlan({ role: "master", url, refs })), [
        MESSAGES.id,
        LINEAR.id,
        CLEAN_TREE.id,
      ]);
    }
  }
});

test("the master publishes nothing but main and release tags", () => {
  const others = [
    { localRef: "refs/heads/WIN1", remoteRef: "refs/heads/WIN1" },
    { localRef: "refs/heads/WIN1", remoteRef: "refs/heads/main" },
    { localRef: "refs/heads/main", remoteRef: "refs/heads/other" },
    { localRef: "refs/tags/v1.2", remoteRef: "refs/tags/v1.2" },
    { localRef: "refs/tags/v1.2.3", remoteRef: "refs/tags/v1.2.4" },
  ];
  for (const ref of others) {
    const plan = pushPlan({ role: "master", url: NETWORK_URL, refs: [MAIN, ref] });
    assert.ok("refusal" in plan, ref.localRef);
    assert.ok(plan.refusal.includes(`${ref.localRef} -> ${ref.remoteRef}`));
  }
  assert.equal(publishable(MAIN), true);
  assert.equal(publishable(TAG), true);
  assert.equal(
    publishable({ localRef: "refs/tags/v0.9.3-dev", remoteRef: "refs/tags/v0.9.3-dev" }),
    true,
  );
});

test("git's pre-push ref lines are parsed, blank lines skipped", () => {
  const sha = "a".repeat(40);
  assert.deepEqual(parsePushLines(`refs/heads/main ${sha} refs/heads/main ${ZERO_SHA}\n\n`), [
    {
      localRef: "refs/heads/main",
      localSha: sha,
      remoteRef: "refs/heads/main",
      remoteSha: ZERO_SHA,
    },
  ]);
});

test("what a push adds: not on the remote's tracking branches, not under its old value", () => {
  const local = "a".repeat(40);
  const old = "b".repeat(40);
  assert.equal(
    pushedRange({ localSha: ZERO_SHA, remoteSha: old }, () => true, "origin"),
    undefined,
  );
  assert.deepEqual(
    pushedRange({ localSha: local, remoteSha: ZERO_SHA }, () => true, "origin"),
    [local, "--not", "--remotes=origin"],
  );
  assert.deepEqual(
    pushedRange({ localSha: local, remoteSha: old }, () => true, "origin"),
    [local, "--not", "--remotes=origin", old],
  );
  assert.deepEqual(
    pushedRange({ localSha: local, remoteSha: old }, () => false, "origin"),
    [local, "--not", "--remotes=origin"],
  );
  assert.deepEqual(
    pushedRange({ localSha: local, remoteSha: old }, () => true),
    [local, "--not", old],
  );
  assert.equal(remoteArg(["--push", "--remote", "origin"]), "origin");
  assert.equal(remoteArg(["--push"]), undefined);
});

test("marking the master keeps the other settings and sets the role once", () => {
  assert.equal(markedAsMaster(""), `${ROLE_KEY}=master\n`);
  assert.equal(markedAsMaster(`A=1\n${ROLE_KEY}=work\n`), `A=1\n${ROLE_KEY}=master\n`);
});

test("the role comes from .env.local or the environment and from origin, never from a path", () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "placast-role-"));
  try {
    const master = path.join(base, "master");
    fs.mkdirSync(master);
    git(master, ["init", "-q", "-b", "main"]);
    git(master, [
      "-c",
      "user.name=Sam",
      "-c",
      "user.email=sam@example.net",
      "commit",
      "-q",
      "--allow-empty",
      "-m",
      "chore: start",
    ]);
    const work = path.join(base, "work");
    git(base, ["clone", "-q", master, work]);
    const env = {};
    assert.equal(checkoutRole(master, env), "plain");
    assert.equal(checkoutRole(work, env), "plain");
    assert.equal(checkoutRole(master, { [ROLE_KEY]: "master" }), "master");

    fs.writeFileSync(path.join(master, LOCAL_ENV), `${ROLE_KEY}=master\n`);
    assert.equal(checkoutRole(master, env), "master");
    assert.equal(checkoutRole(work, env), "work");
    assert.equal(path.resolve(masterOf(work) ?? ""), path.resolve(master));

    // A network origin is never a master.
    git(work, ["remote", "set-url", "origin", NETWORK_URL]);
    assert.equal(checkoutRole(work, env), "plain");
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test("nothing pushes into the master, whatever the role", () => {
  for (const role of /** @type {const} */ (["work", "plain", "master"])) {
    const plan = pushPlan({ role, url: "C:\\m", refs: [MAIN], intoMaster: true });
    assert.ok("refusal" in plan, role);
    assert.match(plan.refusal, /nothing pushes into the master/);
  }
});

test("a local URL leads into the master only when that checkout is marked", () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "placast-into-"));
  try {
    const master = path.join(base, "master");
    fs.mkdirSync(master);
    const work = path.join(base, "work");
    fs.mkdirSync(work);
    assert.equal(isMasterUrl(work, master), false);
    fs.writeFileSync(path.join(master, LOCAL_ENV), `${ROLE_KEY}=master\n`);
    assert.equal(isMasterUrl(work, master), true);
    assert.equal(isMasterUrl(work, "../master"), true);
    assert.equal(isMasterUrl(work, NETWORK_URL), false);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});
