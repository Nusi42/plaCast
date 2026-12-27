# Contributing to plaCast

Thank you for helping.

## How to contribute

- Open an issue first for anything larger than a small fix, so the approach
  can be agreed on.
- Set up as the README's "Development" says. `npm ci` turns on the git hooks.
- Run `npm run check` before you push: types, lint, tests, clippy, the Rust tests,
  the viewer tests in Chromium and the content guard. A change comes with its test and its doc
  (`docs/models.md` for how a model is read and exported, the README for what
  a user sees).
- Pull requests are squash-merged: the pull request title becomes the commit
  message, so write it as a
  [Conventional Commit](https://www.conventionalcommits.org/) of at most 72
  characters, for example `fix(view): keep the base under the feet`.

## Commit messages

Conventional Commits in plain English: `<type>(<scope>): <summary>`, a type
of feat, fix, perf, refactor, test, docs, build, ci, chore, style or revert,
an optional lower-case scope, an imperative summary, the whole subject at
most 72 characters and without a closing period. A blank line, then a body
that says what changed and why. No session trailer and no claude.ai link.
The commit-msg hook (`scripts/check-commit-msg.mjs`, rule in
`scripts/lib/commit-message.mjs`) checks it.

## Checkouts and pushes

`main` is a straight line: branches are combined by rebasing onto `main` and
a fast-forward, never with a merge commit. GitHub's ruleset on `main` refuses
a force push, a deletion and a merge commit; only the maintainer can bypass it.

A contributor's clone is **plain**: its pushes run the pre-push hook's
no-merge check and `npm run check`. The maintainer keeps more checkouts:

- **The master** is the only checkout that publishes. It is marked by
  `PLACAST_CHECKOUT_ROLE=master` in its gitignored `.env.local`
  (`npm run guard-master` writes it and turns the hooks on). It pushes only
  `main` and release tags (`v<semver>`) to its remote `github`:
  `git push github main`. It builds nothing then: every pushed commit must
  carry the public identity (`scripts/lib/identity.mjs`) and a message by the
  rule, no merge commit, and every tracked file passes the content guard.
- **A work folder**'s `origin` is the master's path, with a push URL that
  leads nowhere (`git remote set-url --push origin no-push-pull-from-the-master`),
  so the master fetches its branch instead. It pushes only to a sibling work
  folder, after the identity, the message rule, the no-merge check and
  `npm run check`.

Nothing pushes into the master, not even by its path: a push whose remote is
a local path to a marked master is refused for every checkout.

`node scripts/checkout-role.mjs role` prints a checkout's role. The pre-push
hook (`scripts/pre-push.mjs`, decided in `scripts/lib/push-plan.mjs`) refuses
every other push and names the command to use. Never push with
`--no-verify`: fix the finding.

## No game content, ever

plaCast ships code only. Everything it shows is read from the user's own
install when they open it. So nothing of a game may enter this repository,
not even for a moment in a commit that is later undone: no models, pictures,
sounds, texts or names of a game's characters, and no file taken from a game.

- Tests use data made up for the test.
- The README's pictures are made by `scripts/readme-shots.mjs` from free
  models, never from a game.
- The game's own technical strings the code needs to find its files (folder
  names, shader and property names, data keys) live in
  `crates/gameart/showcase.json`, each with a note on what it is for.

The pre-commit hook (`scripts/check-clean.mjs`) refuses binary files other
than the app's icons and the README's pictures, and files over 512 KiB. A
pull request that adds game content is closed, and the commits never reach
`main`.

## License of your contribution

plaCast is licensed under the MIT License ([`LICENSE`](LICENSE)). By
submitting a contribution (a pull request, a patch or any other material sent
for inclusion), you agree that:

1. It is licensed under the MIT License, the same as plaCast, so anyone may
   use it on the terms of [`LICENSE`](LICENSE). You keep your copyright.
2. It is your own work, or you have the right to submit it under the MIT
   License (for example, your employer has agreed, or it is code under a
   license that allows it, which you name in the pull request).
3. It holds no game content as described above, and to your knowledge does
   not infringe the rights of others.

There is no separate agreement to sign.
