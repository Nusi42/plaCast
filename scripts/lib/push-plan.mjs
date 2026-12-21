// What the pre-push hook runs for a push (CONTRIBUTING.md, "Checkouts and
// pushes"), decided in one function, `pushPlan`, from the pushing
// checkout's role and the remote's URL. scripts/pre-push.mjs runs the plan;
// tests in scripts/test/push-plan.test.mjs.
//
// - The master (`PLACAST_CHECKOUT_ROLE=master`) is the only checkout that
//   publishes: it pushes `main` and release tags (`v<semver>`) to a network
//   remote and runs only checks that build nothing: the public identity and
//   the message rule on every pushed commit, no merge commits, and the
//   content guard on every tracked file. `main` only moves to commits that
//   passed `npm run check` in a work folder, so it is not repeated there.
// - A work folder (its `origin` is the master) pushes only to a local path,
//   a sibling work folder (its `origin` push URL leads nowhere, so the
//   master pulls instead): the identity, the message rule, no merge
//   commits, then `npm run check`.
// - A plain clone (no master, e.g. a contributor's) runs no merge commits and
//   `npm run check` for every push; it is not held to the public identity.
// - Every other combination is refused, with the command to use instead.
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { isMaster, originOf } from "./checkout-role.mjs";

/** The remote the master publishes to, the GitHub repository; the default of
 *  scripts/release/publish-release.ps1 too. */
export const PUBLIC_REMOTE = "github";

/** The branch the master publishes. */
export const PUBLISH_BRANCH = "main";

/** A release tag: `v` and a semantic version. */
export const RELEASE_TAG = /^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

/**
 * The command that publishes `main` from the master.
 *
 * @param {string} master the master checkout's path
 * @returns {string}
 */
export function publishCommand(master) {
  return `git -C "${master}" push ${PUBLIC_REMOTE} ${PUBLISH_BRANCH}`;
}

/** URLs that name a path on this machine; everything else is a network remote. */
const LOCAL_URL = [
  /^[A-Za-z]:[\\/]/, // C:\… or C:/…
  /^\\\\/, // \\host\share
  /^\//, // /…
  /^\.\.?(?:[\\/]|$)/, // ./x, ../x
  /^file:\/\//i,
];

/**
 * Whether a remote URL is a local path; `https://…`, `ssh://…`,
 * `git@host:…` and every other form are network remotes.
 *
 * @param {string} url
 * @returns {boolean}
 */
export function isLocalUrl(url) {
  return LOCAL_URL.some((re) => re.test(url.trim()));
}

/**
 * The directory a local remote URL names, resolved against `root`.
 *
 * @param {string} root the checkout the URL is configured in
 * @param {string} url a URL for which {@link isLocalUrl} holds
 * @returns {string}
 */
export function localPath(root, url) {
  const trimmed = url.trim();
  return /^file:\/\//i.test(trimmed) ? fileURLToPath(trimmed) : path.resolve(root, trimmed);
}

/**
 * The master of a work folder (its local `origin`, marked as the master), or
 * `undefined` when the checkout has none.
 *
 * @param {string} root
 * @returns {string | undefined}
 */
export function masterOf(root) {
  const origin = originOf(root);
  if (origin === undefined || !isLocalUrl(origin)) return undefined;
  const dir = localPath(root, origin);
  // Only the origin's own .env.local counts, not this process's environment.
  return isMaster(dir, {}) ? dir : undefined;
}

/**
 * Whether a remote URL leads into a master: a local path to a checkout marked
 * as one. Nothing pushes there; the master fetches instead.
 *
 * @param {string} root the pushing checkout
 * @param {string} url the remote's URL
 * @returns {boolean}
 */
export function isMasterUrl(root, url) {
  return isLocalUrl(url) && isMaster(localPath(root, url), {});
}

/**
 * The role of the checkout at `root`.
 *
 * @param {string} root
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {"master" | "work" | "plain"}
 */
export function checkoutRole(root, env = process.env) {
  if (isMaster(root, env)) return "master";
  return masterOf(root) === undefined ? "plain" : "work";
}

/**
 * Parses the ref lines git's pre-push hook reads on stdin
 * (`<local ref> <local sha> <remote ref> <remote sha>`).
 *
 * @param {string} text
 * @returns {{ localRef: string, localSha: string, remoteRef: string, remoteSha: string }[]}
 */
export function parsePushLines(text) {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim().split(/\s+/))
    .filter((parts) => parts.length >= 4)
    .map(([localRef, localSha, remoteRef, remoteSha]) => ({
      localRef,
      localSha,
      remoteRef,
      remoteSha,
    }));
}

/** The object id git reports for "no object" (a deletion, a new ref). */
const NO_OBJECT = /^0+$/;

/**
 * Whether the repository at `root` has the commit `sha`.
 *
 * @param {string} root
 * @param {string} sha
 * @returns {boolean}
 */
export function hasCommit(root, sha) {
  try {
    execFileSync("git", ["cat-file", "-e", `${sha}^{commit}`], { cwd: root, stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

/**
 * The revision arguments (`git log`) that select what a ref line adds:
 * commits on no remote-tracking branch OF THE REMOTE PUSHED TO and not under
 * the remote's old value. `undefined` for a deletion. Without a remote name
 * (a push to a bare URL) only the old value is excluded.
 *
 * @param {{ localSha: string, remoteSha: string }} ref
 * @param {(sha: string) => boolean} known whether the repository has that commit
 * @param {string} [remote] the configured remote's name
 * @returns {string[] | undefined}
 */
export function pushedRange(ref, known, remote) {
  if (NO_OBJECT.test(ref.localSha)) return undefined;
  const range = [ref.localSha, "--not"];
  if (remote !== undefined) range.push(`--remotes=${remote}`);
  if (!NO_OBJECT.test(ref.remoteSha) && known(ref.remoteSha)) range.push(ref.remoteSha);
  return range;
}

/**
 * The revision arguments ({@link pushedRange}) of every ref line in git's
 * pre-push `input` that adds commits.
 *
 * @param {string} root
 * @param {string} input
 * @param {string} [remote] the configured remote's name
 * @returns {string[][]}
 */
export function pushedRanges(root, input, remote) {
  return parsePushLines(input)
    .map((ref) => pushedRange(ref, (sha) => hasCommit(root, sha), remote))
    .filter((range) => range !== undefined);
}

/** The option that names the remote a step checks a push to. */
export const REMOTE_OPTION = "--remote";

/**
 * The remote named by `--remote <name>` in a step's arguments.
 *
 * @param {string[]} argv
 * @returns {string | undefined}
 */
export function remoteArg(argv) {
  const at = argv.indexOf(REMOTE_OPTION);
  return at === -1 ? undefined : argv[at + 1];
}

/**
 * Whether `name` is a remote configured in the repository at `root` (git
 * passes a bare URL as the name when a push names no remote).
 *
 * @param {string} root
 * @param {string} name
 * @returns {boolean}
 */
export function isConfiguredRemote(root, name) {
  const remotes = execFileSync("git", ["remote"], { cwd: root, encoding: "utf8" });
  return remotes.split(/\r?\n/).includes(name);
}

/**
 * Whether the master may push this ref: `main` to `main`, or a release tag
 * to itself.
 *
 * @param {{ localRef: string, remoteRef: string }} ref
 * @returns {boolean}
 */
export function publishable(ref) {
  const branch = `refs/heads/${PUBLISH_BRANCH}`;
  if (ref.localRef === branch && ref.remoteRef === branch) return true;
  const tag = ref.localRef.replace(/^refs\/tags\//, "");
  return ref.localRef === ref.remoteRef && tag !== ref.localRef && RELEASE_TAG.test(tag);
}

/**
 * One check of a push: a script of this repository, run with node in the
 * pushing checkout. A step that reads the ref lines (`stdin`) is also told
 * the remote's name ({@link REMOTE_OPTION}) when it is a configured one.
 *
 * @typedef {{ id: string, title: string, args: string[], stdin?: boolean }} PushStep
 */

/** @type {PushStep} */
export const MESSAGES = {
  id: "messages",
  title: "Every pushed commit carries the public identity and a message by the rule",
  args: ["scripts/check-commit-msg.mjs", "--push"],
  stdin: true,
};

/** @type {PushStep} */
export const LINEAR = {
  id: "linear",
  title: "No merge commits in the pushed history",
  args: ["scripts/check-linear.mjs"],
  stdin: true,
};

/** @type {PushStep} */
export const CLEAN_TREE = {
  id: "clean",
  title: "Only code in the tracked files (scripts/check-clean.mjs --all)",
  args: ["scripts/check-clean.mjs", "--all"],
};

/** @type {PushStep} */
export const FULL_CHECK = {
  id: "check",
  title: "npm run check",
  args: ["scripts/run-check.mjs"],
};

/**
 * What a push runs, or why it is refused.
 *
 * @param {{ role: "master" | "work" | "plain", url: string,
 *   refs: { localRef: string, remoteRef: string }[], master?: string,
 *   intoMaster?: boolean }} push
 *   `master`: the master's path, named in a work folder's refusal
 *   `intoMaster`: the remote is a master ({@link isMasterUrl}), refused for every role
 * @returns {{ steps: PushStep[] } | { refusal: string }}
 */
export function pushPlan({ role, url, refs, master = "<master>", intoMaster = false }) {
  const local = isLocalUrl(url);
  if (intoMaster) {
    return {
      refusal:
        `nothing pushes into the master (${url}): it fetches a branch itself.\n` +
        "Push to a sibling work folder, or let the master fetch this one.",
    };
  }
  if (role === "plain") return { steps: [LINEAR, FULL_CHECK] };
  if (role === "work") {
    if (local) return { steps: [MESSAGES, LINEAR, FULL_CHECK] };
    return {
      refusal:
        `a work folder pushes only to a sibling work folder, not to ${url}.\n` +
        "Let the master fetch the branch, bring it onto its main (rebase, then a\n" +
        `fast-forward), then publish from the master:\n  ${publishCommand(master)}`,
    };
  }
  if (local) {
    return {
      refusal:
        `the master pushes only to the public remote, not to ${url}; ` +
        "work folders fetch from it instead.",
    };
  }
  const other = refs.filter((ref) => !publishable(ref));
  if (other.length > 0) {
    return {
      refusal:
        `the master publishes only ${PUBLISH_BRANCH} and release tags, not ` +
        `${other.map((r) => `${r.localRef} -> ${r.remoteRef}`).join(", ")}.`,
    };
  }
  return { steps: [MESSAGES, LINEAR, CLEAN_TREE] };
}
