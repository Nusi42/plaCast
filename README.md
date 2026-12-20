# plaCast

Pick a character, pose it, and print it.

plaCast reads the character models of a game installed on your PC, or any
glTF model, plays their animations, and exports the pose you hold as a file
your slicer or Blender opens: a closed solid on a base, at the size you want.

![plaCast with a knight held mid-swing, its parts listed on the left](docs/media/app.png)

<p align="center">
  <img src="docs/media/barbarian.png" width="32%" alt="A barbarian with a two-handed axe">
  <img src="docs/media/mage.png" width="32%" alt="A mage casting a spell">
  <img src="docs/media/rogue_hooded.png" width="32%" alt="A hooded rogue with two knives">
</p>
<p align="center"><sub>
  Models: <a href="https://kaylousberg.com">KayKit Adventurers by Kay Lousberg</a>, CC0.
  plaCast shows no picture of a game here.
</sub></p>

## What it does

- **Reads** the Windows client of RAID: Shadow Legends as its launcher installs
  it: every character model, its animations and its showcase scenes, straight
  from the game's Unity bundles. **Open file…** reads any GLB besides.
- **Poses**: pick a motion, hold one frame with the slider.
- **Prints**:
  - **Height** in millimetres, feet to the highest point. The slider snaps
    to the usual scales: 28 mm and 32 mm tabletop, 54 mm, 75 mm display,
    120 mm. Below it stand the width and depth that come with it: a
    four-legged animal is longer than it is tall.
  - **Base**: a round base up to 60 mm, snapping to 25, 32, 40 and 50 mm,
    the feet sunk into it, the figure centred over its feet whatever it
    holds out.
  - **Solid**: game models are made to be seen, not printed. They are several
    shells that overlap, with holes, and capes and hair of no thickness at
    all. Solid turns the pose into one closed, watertight solid: gaps close,
    shells fuse, every sheet gets a wall you choose, 0.8 mm for FDM or
    0.4 mm for resin. The figure grows by half the wall.
  - **Parts**: leave a weapon or a cape out, or print it on its own.
- **Exports**:
  - **3MF**: millimetres and the base as its own part, for PrusaSlicer,
    Bambu Studio, OrcaSlicer, Cura.
  - **STL**: one mesh, for any slicer.
  - **GLB, textured**: the surface with its colours, for Blender, for
    painting, or for a slicer that colours a multi-material print from a
    texture.

## What plaCast is not

- **It ships nothing of the game.** No model, picture, name or text of the game
  is in this repository or in the app. Everything you see is read at run time
  from the files of your own install. The repository holds only code and the
  technical names the code must match (shader and property names, file
  layout).
- **It does not touch the game.** It only reads files on disk. The game does
  not have to run, and nothing is injected into it.
- **It is not affiliated** with, sponsored or endorsed by Plarium or Unity
  Technologies. RAID: Shadow Legends and its characters belong to Plarium.
  Unity is a trademark of Unity Technologies.

A game's models are someone else's work. Print them for yourself; do not
share, upload or sell the exported files or prints.

## Install

Requires Windows 10 or 11; for the game's models, the game installed through
its launcher.

Download `plaCast_<version>_x64-setup.exe` from the
[latest release](https://github.com/Nusi42/plaCast/releases/latest) and run
it. It installs for your Windows user only and asks for no administrator
rights. The installer is not code-signed, so Windows SmartScreen may warn
about an unknown publisher: choose **More info**, then **Run anyway**.
Uninstall it from Windows' **Installed apps**.

## Use

plaCast finds the game where the launcher installs it. If it is elsewhere,
**Game folder…** picks the folder that holds the game's program. The list
shows the characters' names in the game's language once the game has run on
this PC; until then it shows the names of the files.

- Drag to turn the model, Shift+drag to move it, the wheel to zoom,
  double-click to look from the front again.
- **Motion** picks an idle or a move; the slider holds one frame of it.
- By default only the body is exported; **Include effects** adds what glows and
  burns around it.

## Printing tips

- 28–32 mm figures print best in resin. On FDM, 54 mm and up keeps faces and
  hands readable; use a 0.2 mm nozzle if you have one.
- Supports go under arms, weapons and capes. Tree (organic) supports leave the
  fewest marks.
- A large statue in resin: hollow it in the slicer and add drain holes.

## Development

```sh
npm ci
npx playwright install chromium   # once: the browser the viewer tests draw in
npm run dev       # the app, built and started
npm run build     # an installer in target/release/bundle
npm run check     # types, lint, tests, clippy, Rust tests, viewer tests, the commit guard
npm run test:view # the viewer tests alone
node scripts/readme-shots.mjs <folder>   # the pictures above
npm run release:win                      # a release: docs/releasing.md
```

- `crates/gameart`: reads the bundles and writes a pack (`docs/models.md`).
- `viewer/`: draws a pack with WebGL 2, reads glTF, makes the solid and
  writes the files. Plain TypeScript with no dependencies; its tests run with
  `node --test`, and those that draw run in Chromium (`tests/view.spec.ts`):
  made-up packs (`tests/packs.ts`) on a harness page (`tests/view/`), counted
  by colour.
- `app/`: the Tauri app around both.

## License

MIT, see [LICENSE](LICENSE). The pictures in `docs/media` show CC0 models by
Kay Lousberg.
