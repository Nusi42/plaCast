// The reading side of `crates/gameart/src/pack.rs`: a champion's model or a
// scene as one header and one block of numbers and pictures. The layout is
// written down there; this file only names the fields.

import type { Look } from "./effects.ts";

/** A run of bytes in the block. */
export type Span = { at: number; len: number };

export type PackTexture = {
  format: "rgb" | "rgba" | "dxt1" | "dxt5" | "bc7";
  width: number;
  height: number;
  /** Largest first. */
  levels: Span[];
  repeat: boolean;
};

/** What burns and glows: `effects.ts` knows what stands at which place. */
export type PackEffect = {
  look: Look;
  maps: (number | null)[];
  on: boolean[];
  numbers: Vec4[];
  /** Source and target, by the engine's numbers. */
  blend: [number, number];
};

export type PackMaterial = {
  kind: "body" | "surface" | "cutout" | "clear" | "shade" | "effect";
  map: number | null;
  mapPlace: Vec4;
  normalMap: number | null;
  metalMap: number | null;
  lightMap: number | null;
  /** Mixed into `map` by the vertex colours. */
  layers: [number | null, number | null];
  color: Vec4;
  lightHigh: number;
  lightLow: number;
  /** What the surface gives off where its picture's alpha is not 0. */
  glow: { strength: number; first: number; second: number; colors: [Vec3, Vec3, Vec3] } | null;
  /** A sheen that turns with the eye: the red of `map` at the view-space
   *  normal, times `color`, added to the lit surface times `surface`. */
  matCap: { map: number; color: Vec3; surface: number } | null;
  effect: PackEffect | null;
  /** What is left out below: on a cutout its picture's alpha, on a body its
   *  metal picture's. 0 leaves out nothing. */
  cutoff: number;
  twoSided: boolean;
  fog: boolean;
  order: number;
};

/** How the pieces of a part fall; what each number means, and what the part's
 *  points hold then, is written down on the Rust side. */
export type Fall = {
  life: [number, number];
  spread: number;
  speed: [number, number];
  damp: number;
  way: Vec3;
  turn: [Vec3, Vec3];
  swirl: [number, number];
  ground: number;
  along: boolean;
  slim: number;
  fast: boolean;
  colors: Vec4[];
  place: [Vec3, Vec3, Vec3];
};

export type PackPart = {
  name: string;
  positions: Span;
  normals: Span | null;
  colors: Span | null;
  uv: Span | null;
  uv2: Span | null;
  /** Only for the look that reads it. */
  uv3: Span | null;
  indices: Span;
  skin: { bones: number; ids: Span; weights: Span; matrices: Span } | null;
  fall: Fall | null;
  material: PackMaterial;
};

export type Vec3 = [number, number, number];
export type Vec4 = [number, number, number, number];

/** A number over some time, 0 to 1: evenly spread points of its lowest and its
 *  highest run. Each piece draws its own place between the two. */
export type Curve<T = number> = { low: T[]; high: T[] };
/** With `any`, a piece takes one of the run's colours at random instead. */
export type Colors = Curve<Vec4> & { any: boolean };
export type Curves3 = [Curve, Curve, Curve];

/** A source of sparks or smoke. Its numbers are the game's own, not mirrored;
 *  what each means is written down on the Rust side. */
export type Emitter = {
  name: string;
  material: PackMaterial;
  places: Span;
  wide: Vec3;
  scale: number;
  face: "eye" | "along" | "flat" | "upright" | "world" | "own" | "way";
  stretch: [number, number];
  pivot: Vec3;
  /** What a piece is, where it is no square: 12 numbers per corner, its place,
   *  the way it faces, its place in the picture and its colour. */
  mesh: Span | null;
  seconds: number;
  /** Only one round, this long after the model has come; null: it goes on. */
  once: number | null;
  pace: number;
  world: boolean;
  most: number;
  rate: Curve;
  perLength: Curve;
  bursts: { at: number; count: Curve; rounds: number; every: number; chance: number }[];
  shape: {
    kind:
      "ball" | "dome" | "cone" | "pillar" | "box" | "ring" | "line" | "hoop" | "sheet" | "points";
    place: number[];
    /** Where pieces start, and which way: 6 numbers each. */
    points: Span | null;
    radius: number;
    thick: number;
    tube: number;
    angle: number;
    arc: number;
    long: number;
    anyWay: number;
    outward: number;
    strewn: number;
  } | null;
  life: Curve;
  speed: Curve;
  size: Curves3;
  turn: Curve;
  tip: [Curve, Curve] | null;
  color: Colors;
  gravity: Curve;
  tint: Colors | null;
  grow: Curves3 | null;
  spin: Curve | null;
  tumble: [Curve, Curve] | null;
  drift: { along: Curves3; around: Curves3; out: Curve; pace: Curve; world: boolean } | null;
  force: [Curves3, boolean] | null;
  drag: { most: Curve; dampen: number; drag: Curve; bySize: boolean; bySpeed: boolean } | null;
  noise: { strength: Curves3; often: number; damped: boolean; scroll: Curve } | null;
  /** Where set, this is drawn and not the pieces. Their own emitter has the
   *  same `places`. */
  trail: {
    ratio: number;
    life: Curve;
    apart: number;
    wide: Curve;
    along: Colors;
    color: Colors;
    bySize: boolean;
    byColor: boolean;
  } | null;
  sheet: {
    wide: number;
    high: number;
    first: Curve;
    frame: Curve;
    rounds: number;
    aSecond: number;
  } | null;
  more: [Curve | null, Curve | null];
};

export type Mood = {
  background: Vec3;
  /** From above, from the side, from below. */
  ambient: [Vec3, Vec3, Vec3];
  lights: { direction: Vec3; color: Vec3 }[];
  /** Lights that stand somewhere; a `fire` flickers. */
  lamps: { at: Vec3; color: Vec3; range: number; fire: boolean }[];
  fog: { color: Vec3; start: number; end: number } | null;
  /** How much the scene's own camera sees: degrees, top to bottom. */
  angle: number | null;
};

/** One run of poses. */
export type Motion = {
  first: number;
  frames: number;
  seconds: number;
  /** A move of a fight, not one of the idles. */
  battle: boolean;
  /** Its own name, where the file has one (a glTF's animations do). */
  name?: string;
};

export type Pack = {
  forms: number;
  parts: PackPart[];
  emitters: Emitter[];
  textures: PackTexture[];
  /** The poses of all `motions`, one after the other. */
  frames: number;
  /** The standing pose, what is played now and then between its rounds, then
   *  the moves of a fight, which play only when asked for. */
  motions: Motion[];
  bounds: [Vec3, Vec3];
  mood: Mood | null;
  bytes: (span: Span) => Uint8Array<ArrayBuffer>;
};

export function readPack(buffer: ArrayBuffer): Pack {
  const head = new DataView(buffer).getUint32(0, true);
  const text = new TextDecoder().decode(new Uint8Array(buffer, 4, head));
  const block = 4 + head;
  return {
    ...(JSON.parse(text) as Omit<Pack, "bytes">),
    bytes: (span) => new Uint8Array(buffer, block + span.at, span.len),
  };
}
