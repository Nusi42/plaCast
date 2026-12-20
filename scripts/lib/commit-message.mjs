// The commit message rule (CONTRIBUTING.md, "Commit messages"): Conventional
// Commits, a subject of at most 72 characters, no session trailer, no
// claude.ai link. Checked by the commit-msg hook and, for the commits a push
// adds, by the pre-push hook (scripts/check-commit-msg.mjs). Tests in
// scripts/test/commit-message.test.mjs.

/** The longest subject line, type and scope included. */
export const MAX_SUBJECT = 72;

/** Conventional Commits types. */
export const TYPES = [
  "feat",
  "fix",
  "perf",
  "refactor",
  "test",
  "docs",
  "build",
  "ci",
  "chore",
  "style",
  "revert",
];

const SUBJECT = new RegExp(`^(?:${TYPES.join("|")})(?:\\([a-z0-9-]+\\))?!?: \\S`);

/** What a message must not contain, with the reason shown to the writer. */
export const FORBIDDEN = [
  { re: /^claude-session\b/im, why: "no session trailer lines" },
  { re: /claude\.ai\//i, why: "no links to claude.ai pages" },
  { re: /\bwork in progress\b|\bWIP\b/i, why: "commit finished work only" },
];

/**
 * The message as git records it: comment lines and everything below the
 * scissors line removed.
 *
 * @param {string} raw the commit message file
 * @returns {string}
 */
export function messageText(raw) {
  return (raw.split(/^# -+ >8 -+$/m)[0] ?? "")
    .split(/\r?\n/)
    .filter((line) => !line.startsWith("#"))
    .join("\n");
}

/**
 * The problems of a commit message; empty when it follows the rule.
 *
 * @param {string} text the message (comments already removed)
 * @returns {string[]}
 */
export function commitMessageProblems(text) {
  const lines = text.trim().split("\n");
  const subject = lines[0]?.trimEnd() ?? "";
  /** @type {string[]} */
  const problems = [];
  if (!SUBJECT.test(subject)) {
    problems.push(
      `the subject must read "<type>(<scope>): <summary>" with a type of ${TYPES.join(", ")}`,
    );
  }
  if (subject.length > MAX_SUBJECT) {
    problems.push(`the subject is ${subject.length} characters long (at most ${MAX_SUBJECT})`);
  }
  if (subject.endsWith(".")) problems.push("the subject ends with a period");
  if (lines.length > 1 && lines[1].trim() !== "") {
    problems.push("a blank line separates the subject from the body");
  }
  for (const rule of FORBIDDEN) {
    const match = rule.re.exec(text);
    if (match) problems.push(`"${match[0].trim()}": ${rule.why}`);
  }
  return problems;
}
