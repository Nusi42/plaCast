import type { Curve, Emitter } from "./pack.ts";

export const fixed = (n: number): Curve => ({ low: [n], high: [n] });

/** White pieces that start in the middle and do nothing: ten a second, each
 *  living for two. A test says what differs. */
export const PLAIN_EMITTER: Omit<Emitter, "material"> = {
  name: "test",
  places: { at: 0, len: 0 },
  wide: [1, 1, 1],
  scale: 1,
  face: "eye",
  stretch: [1, 0],
  pivot: [0, 0, 0],
  mesh: null,
  seconds: 5,
  once: null,
  pace: 1,
  world: true,
  most: 100,
  rate: fixed(10),
  perLength: fixed(0),
  bursts: [],
  shape: null,
  life: fixed(2),
  speed: fixed(0),
  size: [fixed(0.5), fixed(0.5), fixed(0.5)],
  turn: fixed(0),
  tip: null,
  color: { low: [[1, 1, 1, 1]], high: [[1, 1, 1, 1]], any: false },
  gravity: fixed(0),
  tint: null,
  grow: null,
  spin: null,
  tumble: null,
  drift: null,
  force: null,
  drag: null,
  noise: null,
  sheet: null,
  trail: null,
  more: [fixed(0), fixed(0)],
};
