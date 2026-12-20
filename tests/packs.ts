// Packs made up for the tests: a triangle, a floor, a falling leaf, green
// sparks. Each is a pack as `crates/gameart/src/pack.rs` writes it, and none
// holds anything of a game. The viewer tests (tests/view.spec.ts) draw them;
// an app that embeds the viewer may build its own tests on them too.
import { PLAIN_EMITTER } from "../viewer/plain-emitter.ts";

/** A pack: its header as JSON, then the block its numbers point into. */
export function pack(block: Uint8Array, head: object): Uint8Array {
  const text = JSON.stringify(head);
  const header = new TextEncoder().encode(text.padEnd(Math.ceil(text.length / 4) * 4));
  const all = new Uint8Array(4 + header.length + block.length);
  new DataView(all.buffer).setUint32(0, header.length, true);
  all.set(header, 4);
  all.set(block, 4 + header.length);
  return all;
}

/** A plain surface of one colour. */
export const surface = (color: number[]) => ({
  kind: "surface",
  map: null,
  mapPlace: [1, 1, 0, 0],
  normalMap: null,
  metalMap: null,
  lightMap: null,
  layers: [null, null],
  color,
  lightHigh: 1,
  lightLow: 1,
  glow: null,
  effect: null,
  cutoff: 0,
  twoSided: true,
  fog: false,
  order: 0,
});

/** What glows in plain green. */
export function green() {
  const effect = {
    look: "plain",
    maps: [null],
    on: [],
    numbers: [
      [1, 1, 0, 0],
      [0, 1, 0, 1],
      [1, 1, 0, 0],
      [1, 1, 0, 0],
    ],
    blend: [1, 10],
  };
  return { ...surface([1, 1, 1, 1]), kind: "effect", effect };
}

/** Green dots that hang beside the model's feet. */
export function sparks() {
  return {
    ...PLAIN_EMITTER,
    material: green(),
    places: { at: 120, len: 48 },
    world: false,
    pivot: [2.5, 1, 0],
  };
}

/** One plain triangle on one bone, as only what has bones turns: a scene stands still. */
export function triangle(
  forms: number,
  color: [number, number, number],
  emitters: object[] = [],
): Uint8Array {
  const block = new Uint8Array(168);
  new Float32Array(block.buffer, 0, 9).set([-0.8, 0, 0, 0.8, 0, 0, 0, 1.8, 0]);
  new Uint32Array(block.buffer, 36, 3).set([0, 1, 2]);
  // Bone 0 alone holds each point, and it stands where it was built.
  new Float32Array(block.buffer, 72, 12).set([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]);
  new Float32Array(block.buffer, 120, 12).set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]);
  return pack(block, {
    forms,
    parts: [
      {
        name: "body",
        positions: { at: 0, len: 36 },
        normals: null,
        colors: null,
        uv: null,
        uv2: null,
        indices: { at: 36, len: 12 },
        skin: {
          bones: 1,
          ids: { at: 48, len: 24 },
          weights: { at: 72, len: 48 },
          matrices: { at: 120, len: 48 },
        },
        material: surface([...color, 1]),
      },
    ],
    emitters,
    textures: [],
    frames: 1,
    motions: [],
    bounds: [
      [-0.8, 0, 0],
      [0.8, 1.8, 0],
    ],
    mood: null,
  });
}

/** A scene: its parts over one block, under a light that shines down and to the viewer. */
export function scene(block: Uint8Array, parts: object[]): Uint8Array {
  return pack(block, {
    forms: 1,
    parts,
    emitters: [],
    textures: [],
    frames: 1,
    motions: [],
    bounds: [
      [-9, 0, -9],
      [9, 0, 9],
    ],
    mood: {
      background: [0, 0, 1],
      ambient: [
        [0, 0, 0],
        [0, 0, 0],
        [0, 0, 0],
      ],
      lights: [{ direction: [0, -0.6, 0.8], color: [1, 1, 1] }],
      lamps: [],
      fog: null,
      angle: 30,
    },
  });
}

/** A scene of one floor without normals, white unless told otherwise. Each
 *  material covers all of it. */
export function floor(materials: object[] = [surface([1, 1, 1, 1])]): Uint8Array {
  const block = new Uint8Array(72);
  new Float32Array(block.buffer, 0, 12).set([-9, 0, -9, 9, 0, -9, 9, 0, 9, -9, 0, 9]);
  new Uint32Array(block.buffer, 48, 6).set([0, 2, 1, 0, 3, 2]);
  const one = {
    name: "floor",
    positions: { at: 0, len: 48 },
    normals: null,
    colors: null,
    uv: null,
    uv2: null,
    indices: { at: 48, len: 24 },
    skin: null,
    fall: null,
  };
  return scene(
    block,
    materials.map((material) => ({ ...one, material })),
  );
}

/** A scene of one green leaf that starts under the ground and bounces off it. */
export function leaf(): Uint8Array {
  const block = new Uint8Array(168);
  const four = (point: number[]) => [point, point, point, point].flat();
  new Float32Array(block.buffer, 0, 12).set(four([-1.4, -2, 0]));
  new Uint32Array(block.buffer, 48, 6).set([0, 2, 1, 0, 3, 2]);
  new Float32Array(block.buffer, 72, 8).set([-0.2, -0.2, 0.2, -0.2, 0.2, 0.2, -0.2, 0.2]);
  new Float32Array(block.buffer, 104, 16).set(four([0.5, 0.5, 0.5, 1]));
  return scene(block, [
    {
      name: "leaf",
      positions: { at: 0, len: 48 },
      normals: null,
      colors: { at: 104, len: 64 },
      uv: null,
      uv2: { at: 72, len: 32 },
      indices: { at: 48, len: 24 },
      skin: null,
      fall: {
        life: [5, 7],
        spread: 2,
        speed: [0, 0],
        damp: 1,
        way: [0, -1, 0],
        turn: [
          [0, 0, 0],
          [0, 0, 0],
        ],
        swirl: [0, 0],
        ground: 0,
        along: false,
        slim: 1,
        fast: false,
        colors: [
          [1, 1, 1, 1],
          [1, 1, 1, 1],
        ],
        place: [
          [-1, 0, 0],
          [0, 1, 0],
          [0, 0, 1],
        ],
      },
      material: green(),
    },
  ]);
}
