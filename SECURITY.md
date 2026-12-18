# Security

## Reporting a problem

If you find a security problem in plaCast, please report it privately, not in
a public issue:

1. Open the [Security tab](https://github.com/Nusi42/plaCast/security) of this
   repository.
2. Choose **Report a vulnerability** and describe what you found.

Only the maintainer sees the report. Please include what is needed to
understand and repeat the problem: the plaCast version or the commit, the
steps, what you expected and what happened, and how serious you think it is.
Never attach files of a game; describe them, or make a small file of your own
that shows the problem.

You will get an answer within a week. Once the problem is fixed, the fix ships
in a release with a short note, and you are named as the finder if you wish.

## What is covered

plaCast is a preview before version 1.0. Fixes go into the newest release and
the `main` branch; older releases are not patched.

The parts most worth a look are the readers of files that come from
elsewhere: the game's bundles (`crates/gameart`), the glTF and GLB files
**Open file…** reads (`viewer/gltf.ts`), and the game data the client caches
(`crates/gameart/src/names.rs`). A damaged or crafted file must give an
error, never a crash or worse.

plaCast reads files and saves what you export where you choose. It sends
nothing over the network. Please test only on your own computer.
