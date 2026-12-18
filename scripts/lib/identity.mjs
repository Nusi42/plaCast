// The one identity every commit of the maintainer's checkouts carries:
// GitHub's no-reply address, so no personal address or machine account name
// reaches the history. Shipped files may name it too (scripts/lib/ship-scan.mjs).

/** GitHub's no-reply address of the maintainer's account. */
const NO_REPLY = "167581605+Nusi42@users.noreply.github.com";

/** The public commit identity: the GitHub login and its no-reply address. */
export const COMMIT_IDENTITY = Object.freeze({
  name: NO_REPLY.slice(NO_REPLY.indexOf("+") + 1, NO_REPLY.indexOf("@")),
  email: NO_REPLY,
});
