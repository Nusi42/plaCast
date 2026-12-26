# How a model is read and drawn

plaCast ships nothing of the game. It reads the files the installed client
has downloaded, the moment a user opens a model. The game does not have to
run.

## The way of one model

1. **Where the files are.** `crates/gameart/src/library.rs` lists every
   bundle of the install and of the client's downloads, with the names inside.
   The list is kept in the Windows temp folder and made again when the folders
   change. The first list on a PC takes up to a minute.
2. **What can be opened.** The client files a character under a bundle whose
   name starts with a number and `_`. `prefabs` lists the models such a
   bundle holds (the entries at the top of its container); low-detail copies
   are left out. A bundle filed so that holds no model at all (its pictures
   and sounds, or only a low-detail copy) is found when the list is made and
   left out of it. Showcase scenes are the bundles that start with
   `scenePrefix` in `crates/gameart/showcase.json`.
   The list shows a character's name where the client keeps one: `names.rs`
   reads the game data the server sent, cached in Unity's folder below
   `LocalLow`, and matches a name to the type id in the bundle's name
   (`names` in `showcase.json`). The names are in the player's language and
   stay in memory. Where that file is missing or changed shape, the list shows
   bundle names. The same file says which model each form of a character is and
   which scene she has of her own: `looks` (`names.rs`) answers it by type id,
   for an app that goes by characters instead of bundles.
3. **What is read.** `stage.rs` picks the standing pose, the other idles and
   the moves, the body's parts and their pictures, and works out every frame's
   bone matrices. A clip turns a bone by a quaternion or by degrees in one of
   six orders (`clip.rs`). What is parked deep under the ground does not count
   for the room the view makes. Every word of the game this goes by is in
   `showcase.json`; its `_comment` keys say what each is for
   (notes: `build.rs` strips them, and a release checks that none shipped).
4. **The pack.** `pack.rs` writes one JSON header and one block of bytes;
   `viewer/pack.ts` reads it. Pictures stay in the compressed form the game
   stores, which is the form a graphics card takes. The two files change
   together.
5. **The view.** `viewer/stage.ts` draws a pack with WebGL 2. The model is
   drawn twice: first as the scene's light sees it, for the shadow it casts on
   itself and the ground. The scene's own shadows are painted on. `effects.ts`
   and `sparks.ts` add what burns, glows and flies around it. `idles.ts` says
   which idle plays: the standing pose, and after some rounds of it one of the
   others. `held` stops the model at one pose.
6. **The export.** `viewer/export.ts` poses the shown parts at one frame on
   the processor, with the same matrices the view uses. `viewer/print.ts`
   places them on the bed (millimetres, z up, the front towards -y, centred
   over the feet), adds the base, makes the solid and writes STL and 3MF.
   `viewer/gltf.ts` writes the textured GLB; its pictures come back from the
   graphics card (`Stage.texturePixels`), which reads the packed formats.

## The solid

Game meshes are open shells that overlap, and capes and hair are sheets of
no thickness. `printable` cuts the posed figure into a grid of cubes and
keeps, at each corner, the distance to the nearest triangle. A flood from
outside marks as air what it reaches without coming within half a wall; the
rest is solid. Surface nets draw the border between the two. So every gap
narrower than the wall closes, every sheet gets the wall, and the figure
grows by half of it. Where solid and air meet on a square by turns, four
faces would share an edge; such air turns solid first, so the result has
every edge between exactly two triangles. The grid is at most 16 million
cubes, no finer than 0.05 mm.

## Other models

`viewer/gltf.ts` reads a GLB (or a .gltf with its data inside) as a pack:
each animation sampled at 30 poses a second, idles (by name) first, a mesh
without a skin moving with its node as a skin of one bone. A file holds at
most 2048 poses: longer animations are all sampled more coarsely, and none is
cut short. Parts are named after their node.

## Light

- **The scene's own**: one main light, and in a few scenes a coloured lamp.
- **Flames**: the scenes hold no lamp for them, so the view lets one of its own
  flicker where a flame stands (`fire`). Its colour, range and flicker are
  tuned by eye.
- **What a model gives off** (eyes, runes, blades): `material.glow`.
- **A sheen that turns with the eye** (`material.matCap`): where the
  material asks for it, a dot of a small picture, chosen by where the
  surface faces as the eye sees it, is added to the lit surface. It shows on
  black too, so a part painted black may hold nothing else.

## Fire, lightning, sparks and smoke

- **Surfaces that burn and glow** are meshes with a moving picture. Their
  formulas are written in `effects.ts`, one function each; `effects` in
  `showcase.json` says which shader is which function, and which of its
  properties go in which place. Each function becomes a program of its own,
  made when a part first needs it.
- **Sparks, embers and smoke** are the engine's particle systems.
  `crates/gameart/src/sparks.rs` reads their settings, `viewer/sparks.ts`
  flies the pieces on the processor. The engine's noise is replaced by a few
  waves, so smoke does not curl exactly as in the game.
- **Falling snow, leaves and dust** are one mesh of small squares that the
  graphics card moves (`fall.ts`).

## What is not drawn

- **Of a scene**: a material whose shader is neither in `shaders` nor in
  `effects`. A scene's own animations stand still.
- **Of a model**: what a particle sets off; collisions; masks the game lays
  over a part for its own glow or shadow. The masks for its glow stand on a
  layer of their own (`maskLayer`), which the view leaves out whole: drawn,
  they cover the body.
- **Water and glass** bend a photographed room that the game hands its
  shaders while it runs. `beyond` in `effects.ts` stands in.

## Flat pictures

`sprites.rs` cuts the sprites of one bundle out of the sheets they are packed
on, by the path the game files them under. `bundle_files` finds the newest file
of each bundle by its name, without opening any. The view does not use them;
an app that shows characters may. `--example sprites -- <bundle> <folder>`
writes them as raw pixels.

## After a game update

`cargo run --release -p gameart --example sweep` reads every model and scene
on this PC and prints what failed. A model with no body (a helper the game
places in a fight) fails as `not on this PC: model`, which is right.
`--example pack -- model <bundle> <file>` writes one pack to a file, to look
at the page without the app.
