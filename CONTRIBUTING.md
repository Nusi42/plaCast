# Contributing to plaCast

Thank you for helping.

## How to contribute

- Open an issue first for anything larger than a small fix, so the approach
  can be agreed on.
- Set up as the README's "Development" says. `npm ci` turns on the git hooks.
- Run `npm run check` before you push: types, lint, tests, clippy, the Rust tests
  and the content guard. A change comes with its test and its doc
  (`docs/models.md` for how a model is read and exported, the README for what
  a user sees).
- Pull requests are squash-merged: the pull request title becomes the commit
  message, so write it as a
  [Conventional Commit](https://www.conventionalcommits.org/) of at most 72
  characters, for example `fix(view): keep the base under the feet`.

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
