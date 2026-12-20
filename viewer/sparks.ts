// Flies the sparks, embers and smoke a champion gives off: a small stand-in
// for the engine's own particle system, with the settings the game's champions
// use. It reckons in the game's own directions; `write` mirrors the outcome,
// as Rust does with everything else.
//
// Not done, for the few that have it: collisions, pieces that set off others.

import type { Curve, Emitter, Vec3, Vec4 } from "./pack.ts";

const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));

/** A 3×4 matrix, row by row. */
export type Place = ArrayLike<number>;

/** Numbers per corner: place 3, colour 4, place in the picture 2, more 2, the
 *  way it faces 3. */
export const CORNER = 14;
/** Numbers per corner of a mesh, and per place an emitter sprinkles from. */
const OF_MESH = 12;
const OF_POINT = 6;

/** The longest step flown at once, and the longest run-up before the first
 *  picture, in seconds. */
const STEP = 1 / 20;
const RUN_UP = 8;
const GRAVITY = 9.81;

/** What each piece draws a chance of its own for. */
const CHANCES = 28;
const CHANCE = {
  speed: 0,
  color: 1,
  tint: 2,
  grow: 3,
  spin: 4,
  gravity: 5,
  out: 6,
  pace: 7,
  first: 8,
  frame: 9,
  more: 10,
  drag: 12,
  along: 13,
  around: 16,
  force: 19,
  tumble: 22,
  trail: 24,
  trailed: 25,
} as const;

type Spark = {
  at: Vec3;
  /** Its own way, and the one it went last, with all that moves it. */
  way: Vec3;
  went: Vec3;
  age: number;
  life: number;
  size: Vec3;
  turn: number;
  /** A mesh's turn about x and y; `side`: what `turn` is about where the
   *  emitter has neither `tip` nor `tumble`. */
  tip: [number, number];
  side: Vec3;
  color: Vec4;
  chance: number[];
  /** Where it was, the latest first, and how old it was there. */
  trail: { at: Vec3; age: number }[];
};

const add = (a: Vec3, b: Vec3, k = 1): Vec3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const times = (v: Vec3, k: number): Vec3 => [v[0] * k, v[1] * k, v[2] * k];
const length = (v: Vec3) => Math.hypot(v[0], v[1], v[2]);
/** `v` as long as one, or null for next to nothing. */
const unitOr = (v: Vec3): Vec3 | null => {
  const l = length(v);
  return l > 1e-6 ? times(v, 1 / l) : null;
};
const unit = (v: Vec3): Vec3 => unitOr(v) ?? [0, 0, 1];
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** `v` turned by `angle` about `axis`, which is one long. */
const about = (axis: Vec3, angle: number, v: Vec3): Vec3 => {
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  const along = (axis[0] * v[0] + axis[1] * v[1] + axis[2] * v[2]) * (1 - c);
  return add(add(times(v, c), cross(axis, v), s), axis, along);
};
const [X, Y, Z]: [Vec3, Vec3, Vec3] = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
];

const rotated = (m: Place, v: Vec3): Vec3 => [
  m[0]! * v[0] + m[1]! * v[1] + m[2]! * v[2],
  m[4]! * v[0] + m[5]! * v[1] + m[6]! * v[2],
  m[8]! * v[0] + m[9]! * v[1] + m[10]! * v[2],
];
/** The other way round, for a matrix that only turns. */
const turnedBack = (m: Place, v: Vec3): Vec3 => [
  m[0]! * v[0] + m[4]! * v[1] + m[8]! * v[2],
  m[1]! * v[0] + m[5]! * v[1] + m[9]! * v[2],
  m[2]! * v[0] + m[6]! * v[1] + m[10]! * v[2],
];
/** Three numbers of a list, from the `i`th on. */
const three = (of: ArrayLike<number>, i: number): Vec3 => [of[i]!, of[i + 1]!, of[i + 2]!];
const middle = (m: Place): Vec3 => [m[3]!, m[7]!, m[11]!];
const placed = (m: Place, v: Vec3): Vec3 => add(rotated(m, v), middle(m));

function along<T>(run: T[], t: number, between: (a: T, b: T, s: number) => T): T {
  const x = clamp01(t) * (run.length - 1);
  const i = Math.min(Math.floor(x), run.length - 1);
  return i === x ? run[i]! : between(run[i]!, run[i + 1]!, x - i);
}

/** A curve at `t`, `chance` of the way from its lowest to its highest run. */
export const read = (c: Curve, t: number, chance: number): number =>
  mix(along(c.low, t, mix), along(c.high, t, mix), chance);

const mixColor = (a: Vec4, b: Vec4, s: number) => a.map((v, i) => mix(v, b[i]!, s)) as Vec4;
const readColor = (c: Curve<Vec4>, t: number, chance: number): Vec4 =>
  mixColor(along(c.low, t, mixColor), along(c.high, t, mixColor), chance);

/** Chances that come the same for the same `seed`: a piece and its trail are
 *  two emitters that fly alike. */
export function chances(seed: number): () => number {
  let now = (seed % 2147483646) + 1;
  return () => (now = (now * 16807) % 2147483647) / 2147483647;
}

/** Where a new piece starts in the shape, and which way it goes. */
function startIn(
  shape: Emitter["shape"],
  points: Float32Array | null,
  random: () => number,
): { at: Vec3; way: Vec3 } {
  if (!shape) return { at: [0, 0, 0], way: [0, 0, 1] };
  const anyWay = (): Vec3 => {
    const [z, a] = [random() * 2 - 1, random() * 2 * Math.PI];
    const r = Math.sqrt(1 - z * z);
    return [r * Math.cos(a), r * Math.sin(a), z];
  };
  const hollow = 1 - shape.thick;
  const a = random() * shape.arc;
  const round: Vec3 = [Math.cos(a), Math.sin(a), 0];
  const flat = Math.sqrt(mix(hollow * hollow, 1, random()));
  const some = (): number => random() - 0.5;
  let at: Vec3 = [0, 0, 0];
  let way: Vec3 = [0, 0, 1];
  switch (shape.kind) {
    case "ball":
    case "dome": {
      way = anyWay();
      if (shape.kind === "dome") way[2] = Math.abs(way[2]);
      at = times(way, shape.radius * Math.cbrt(mix(hollow ** 3, 1, random())));
      break;
    }
    case "cone":
    case "pillar": {
      at = times(round, shape.radius * flat);
      const lean = shape.angle * flat;
      way = add([0, 0, Math.cos(lean)], round, Math.sin(lean));
      if (shape.kind === "pillar") at = add(at, way, random() * shape.long);
      break;
    }
    case "ring":
      at = times(round, shape.radius * flat);
      way = round;
      break;
    case "hoop": {
      const b = random() * 2 * Math.PI;
      way = add([0, 0, Math.sin(b)], round, Math.cos(b));
      at = add(times(round, shape.radius), way, shape.tube * flat);
      break;
    }
    case "line":
      at = [some() * 2 * shape.radius, 0, 0];
      way = [0, 1, 0];
      break;
    case "box":
      at = [some(), some(), some()];
      break;
    case "sheet":
      at = [some(), some(), 0];
      break;
    case "points": {
      const i = Math.floor(random() * (points!.length / OF_POINT)) * OF_POINT;
      [at, way] = [three(points!, i), three(points!, i + 3)];
      break;
    }
  }
  if (shape.outward > 0) way = add(times(way, 1 - shape.outward), unit(at), shape.outward);
  if (shape.anyWay > 0) way = add(times(way, 1 - shape.anyWay), anyWay(), shape.anyWay);
  if (shape.strewn > 0) at = add(at, anyWay(), shape.strewn * random());
  return { at: placed(shape.place, at), way: unit(rotated(shape.place, way)) };
}

// ponytail: a few waves in place of the engine's noise; swap in a real one if
// smoke looks combed.
function wander(p: Vec3, often: number, time: number): Vec3 {
  const k = often * 2.4;
  const wave = (a: number, b: number, shift: number) =>
    0.6 * Math.sin(k * a + 1.7 * time + shift) * Math.cos(k * 0.8 * b - time + shift * 2) +
    0.4 * Math.sin(k * 2.1 * b + 2.3 * time + shift * 3);
  return [wave(p[1], p[2], 0.3), wave(p[2], p[0], 2.1), wave(p[0], p[1], 4.4)];
}

/** How the eye sees the champion: their turn, and its own tilt. */
export type Eye = { turn: number; tilt: number };

/** What of an emitter lies in the pack's block, read. */
export type Held = { mesh: Float32Array | null; points: Float32Array | null };

export class Sparks {
  private readonly sparks: Spark[] = [];
  private time = 0;
  private due = 0;
  private from: Vec3 | null = null;
  private readonly e: Emitter;
  private readonly held: Held;
  private readonly random: () => number;

  constructor(
    e: Emitter,
    place: Place,
    held: Held = { mesh: null, points: null },
    random: () => number = Math.random,
  ) {
    this.e = e;
    this.held = held;
    this.random = random;
    if (e.once != null) {
      this.time = -e.once;
      return;
    }
    // The champion has stood here for a while.
    const most = Math.max(...e.life.high, ...e.life.low, e.seconds);
    this.run(Math.min(most / Math.max(e.pace, 0.05), RUN_UP), place);
  }

  get count(): number {
    return this.sparks.length;
  }

  /** How many corners each piece is drawn with. */
  get corners(): number {
    return this.held.mesh ? this.held.mesh.length / OF_MESH : SQUARE.length;
  }

  run(seconds: number, place: Place): void {
    for (let left = seconds; left > 1e-6; left -= STEP) this.step(Math.min(left, STEP), place);
  }

  private step(real: number, place: Place): void {
    const { e, random } = this;
    const dt = real * e.pace;
    for (const s of this.sparks) this.move(s, dt, place);
    // Those that are done go; the order of the rest does not matter.
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      if (this.sparks[i]!.age < this.sparks[i]!.life) continue;
      const last = this.sparks.pop()!;
      if (i < this.sparks.length) this.sparks[i] = last;
    }
    // One that plays once gives nothing off before its time and after it.
    const over = e.once != null && (this.time + dt <= 0 || this.time >= e.seconds);
    if (over) {
      this.time += dt;
      return;
    }
    const t = (Math.max(this.time, 0) % e.seconds) / e.seconds;
    this.due += read(e.rate, t, random()) * dt;
    const here = middle(place);
    if (e.world && this.from) {
      this.due += length(add(here, this.from, -1)) * read(e.perLength, t, random());
    }
    this.from = here;
    const until = this.time + dt;
    for (const b of e.bursts) {
      const rounds = b.rounds > 0 ? b.rounds : Math.ceil(e.seconds / Math.max(b.every, 0.01));
      for (let i = 0; i < rounds; i++) {
        const at = b.at + i * b.every;
        if (at >= e.seconds) break;
        // Whether one round's burst falls into this step.
        const past = (x: number) =>
          e.once == null ? Math.ceil((x - at) / e.seconds) : Number(x > at);
        if (Math.max(past(until), 0) <= Math.max(past(this.time), 0)) continue;
        if (random() < b.chance) this.due += Math.round(read(b.count, t, random()));
      }
    }
    this.time = until;
    for (; this.due >= 1; this.due--) {
      if (this.sparks.length < e.most) this.sparks.push(this.born(place, t));
    }
  }

  private born(place: Place, t: number): Spark {
    const { e, random } = this;
    const chance = Array.from({ length: CHANCES }, random);
    const { at, way } = startIn(e.shape, this.held.points, random);
    const here: Vec3 = [at[0] * e.wide[0], at[1] * e.wide[1], at[2] * e.wide[2]];
    const fast = read(e.speed, t, chance[CHANCE.speed]!) * e.scale;
    const own = times(way, fast);
    const big = random();
    const pick = chance[CHANCE.color]!;
    const go = e.world ? rotated(place, own) : own;
    return {
      at: e.world ? placed(place, here) : here,
      way: go,
      went: go,
      age: 0,
      life: Math.max(read(e.life, t, random()), 0.01),
      size: e.size.map((c) => read(c, t, big)) as Vec3,
      turn: read(e.turn, t, random()),
      tip: e.tip ? [read(e.tip[0], t, random()), read(e.tip[1], t, random())] : [0, 0],
      side: [cross(own, Z), cross(here, Z)].map(unitOr).find((v) => v != null) ?? Y,
      color: readColor(e.color, e.color.any ? pick : t, pick),
      chance,
      trail: [],
    };
  }

  private move(s: Spark, dt: number, place: Place): void {
    const { e } = this;
    const t = s.age / s.life;
    const of = (c: Curve, chance: number) => read(c, t, s.chance[chance]!);
    const all = (c: readonly [Curve, Curve, Curve], chance: number) =>
      c.map((one, i) => of(one, chance + i)) as Vec3;
    // A direction of the world's, or of the emitter's, in what this one flies in.
    const here = (v: Vec3, world: boolean) =>
      world === e.world ? v : e.world ? rotated(place, v) : turnedBack(place, v);
    const pull = of(e.gravity, CHANCE.gravity);
    if (pull !== 0) s.way = add(s.way, here([0, -GRAVITY * pull, 0], true), dt);
    if (e.force) s.way = add(s.way, here(all(e.force[0], CHANCE.force), e.force[1]), dt * e.scale);
    if (e.drag) this.slow(s, dt, of(e.drag.most, CHANCE.drag), of(e.drag.drag, CHANCE.drag));
    let go = s.way;
    if (e.noise) {
      const { strength, often, damped, scroll } = e.noise;
      const w = wander(s.at, often, this.time * read(scroll, t, 0.5));
      const k = damped ? 1 / Math.max(often, 0.1) : 1;
      const strong = strength.map((c) => read(c, t, s.chance[CHANCE.out]!) * k) as Vec3;
      go = add(go, [w[0] * strong[0], w[1] * strong[1], w[2] * strong[2]], e.scale);
    }
    if (e.drift) {
      const { drift } = e;
      go = add(go, here(all(drift.along, CHANCE.along), drift.world), e.scale);
      const off = e.world ? add(s.at, middle(place), -1) : s.at;
      const around = here(all(drift.around, CHANCE.around), drift.world);
      go = add(go, cross(around, off));
      const out = of(drift.out, CHANCE.out);
      if (out !== 0 && length(off) > 1e-4) go = add(go, unit(off), out * e.scale);
      go = times(go, of(drift.pace, CHANCE.pace));
    }
    s.at = add(s.at, go, dt);
    s.went = go;
    if (e.trail && s.chance[CHANCE.trail]! < e.trail.ratio) this.leave(s, e.trail);
    if (e.spin) s.turn += of(e.spin, CHANCE.spin) * dt;
    for (const [i, c] of (e.tumble ?? []).entries()) s.tip[i]! += of(c, CHANCE.tumble + i) * dt;
    s.age += dt;
  }

  private slow(s: Spark, dt: number, most: number, drag: number): void {
    const { e } = this;
    const speed = length(s.way);
    if (speed < 1e-6) return;
    const top = most * e.scale;
    let next = speed;
    // The engine takes its share of what is too fast thirty times a second.
    if (next > top) next = top + (next - top) * (1 - e.drag!.dampen) ** (dt * 30);
    if (drag > 0) {
      const wide = e.drag!.bySize ? Math.PI * (Math.max(s.size[0], s.size[1]) / 2) ** 2 : 1;
      next = Math.max(0, next - drag * wide * (e.drag!.bySpeed ? next * next : 1) * dt);
    }
    s.way = times(s.way, next / speed);
  }

  private leave(s: Spark, { life, apart }: NonNullable<Emitter["trail"]>): void {
    const last = s.trail[0];
    if (!last || length(add(s.at, last.at, -1)) >= apart) s.trail.unshift({ at: s.at, age: s.age });
    const old = read(life, s.age / s.life, s.chance[CHANCE.trailed]!) * s.life;
    while (s.trail.length && s.age - s.trail[s.trail.length - 1]!.age > old) s.trail.pop();
  }

  /** The ribbon behind one piece, as triangles. */
  private ribbon(s: Spark, at: Vec3[], wide: number, color: Vec4, toEye: Vec3): number[] {
    const { wide: widths, along: colors } = this.e.trail!;
    const ends = at.map((p, i) => {
      const t = i / (at.length - 1);
      const way = add(at[Math.max(i - 1, 0)]!, at[Math.min(i + 1, at.length - 1)]!, -1);
      const half = (read(widths, t, s.chance[CHANCE.trailed]!) * wide) / 2;
      const side = times(unit(cross(toEye, way)), half);
      const tint = readColor(colors, t, s.chance[CHANCE.trailed]!);
      const dyed = color.map((v, c) => v * tint[c]!);
      return [0, 1].map((y) => [...add(p, side, y * 2 - 1), ...dyed, t, y, 0, 1, ...toEye]);
    });
    return ends.slice(1).flatMap(([c, d], i) => {
      const [a, b] = ends[i]!;
      return [a!, c!, d!, a!, d!, b!].flat();
    });
  }

  /** Every piece's triangles, ready for the graphics card. */
  write(place: Place, eye: Eye): Float32Array<ArrayBuffer> {
    const { e } = this;
    const [cos, sin] = [Math.cos(eye.turn), Math.sin(eye.turn)];
    // Into the view: mirrored, then turned with the champion.
    const shown = ([x, y, z]: Vec3): Vec3 => [-x * cos + z * sin, y, x * sin + z * cos];
    const toEye: Vec3 = [0, Math.sin(eye.tilt), Math.cos(eye.tilt)];
    const ribbons: number[][] = [];
    const out = new Float32Array(e.trail ? 0 : this.sparks.length * this.corners * CORNER);
    let n = 0;
    for (const s of this.sparks) {
      const t = Math.min(s.age / s.life, 1);
      const of = (c: Curve, chance: number) => read(c, t, s.chance[chance]!);
      const at = shown(e.world ? s.at : placed(place, s.at));
      const size = s.size.map(
        (v, i) => v * (e.grow ? of(e.grow[i]!, CHANCE.grow) : 1) * e.scale,
      ) as Vec3;
      let color = s.color;
      if (e.tint) {
        const tint = readColor(e.tint, t, s.chance[CHANCE.tint]!);
        color = color.map((v, i) => v * tint[i]!) as Vec4;
      }
      if (e.trail) {
        const trail = s.trail.map((p) => shown(e.world ? p.at : placed(place, p.at)));
        const tint = readColor(e.trail.color, t, s.chance[CHANCE.trailed]!);
        const dyed = tint.map((v, i) => v * (e.trail!.byColor ? color[i]! : 1)) as Vec4;
        const wide = e.trail.bySize ? size[0] : e.scale;
        if (trail.length) ribbons.push(this.ribbon(s, [at, ...trail], wide, dyed, toEye));
        continue;
      }
      const [x0, y0, x1, y1] = this.part(s, t);
      const more = e.more.map((c, i) => (c ? of(c, CHANCE.more + i) : s.turn));
      const { mesh } = this.held;
      if (mesh) {
        const ways = this.ways(s, place, eye, shown);
        const led = (v: Vec3) => add(add(times(ways[0]!, v[0]), ways[1]!, v[1]), ways[2]!, v[2]);
        for (let i = 0; i < mesh.length; i += OF_MESH) {
          const p = add(three(mesh, i), e.pivot).map((v, axis) => v * size[axis]!) as Vec3;
          out.set(add(at, led(p)), n);
          for (let c = 0; c < 4; c++) out[n + 3 + c] = color[c]! * mesh[i + 8 + c]!;
          out[n + 7] = mix(x0, x1, mesh[i + 6]!);
          out[n + 8] = mix(y0, y1, mesh[i + 7]!);
          out.set(more, n + 9);
          out.set(led(three(mesh, i + 3)), n + 11);
          n += CORNER;
        }
        continue;
      }
      let [wide, high] = size;
      let right: Vec3 = [1, 0, 0];
      let up: Vec3 = [0, Math.cos(eye.tilt), -Math.sin(eye.tilt)];
      let middleAt = at;
      if (e.face === "along") {
        const go = shown(e.world ? s.went : rotated(place, s.went));
        const fast = length(go);
        // Its picture's left end is the head; the rest trails behind.
        right = times(unit(go), -1);
        up = unit(cross(toEye, right));
        [wide, high] = [high * e.stretch[0] + fast * e.stretch[1], wide];
        middleAt = add(at, right, wide / 2);
      } else {
        if (e.face === "flat") [right, up] = [shown([-1, 0, 0]), shown([0, 0, -1])];
        else if (e.face === "upright") up = [0, 1, 0];
        const [c, d] = [Math.cos(s.turn), Math.sin(s.turn)];
        [right, up] = [add(times(right, c), up, -d), add(times(right, d), up, c)];
      }
      middleAt = add(add(middleAt, right, e.pivot[0] * wide), up, e.pivot[1] * high);
      for (const [x, y] of SQUARE) {
        const corner = add(add(middleAt, right, (x - 0.5) * wide), up, (y - 0.5) * high);
        out.set([...corner, ...color, mix(x0, x1, x), mix(y0, y1, y), ...more, ...toEye], n);
        n += CORNER;
      }
    }
    return e.trail ? new Float32Array(ribbons.flat()) : out;
  }

  /** Which way a mesh's x, y and z point in the view now. */
  private ways(s: Spark, place: Place, eye: Eye, shown: (v: Vec3) => Vec3): Vec3[] {
    const { e } = this;
    const [cos, sin] = [Math.cos(eye.tilt), Math.sin(eye.tilt)];
    const lies = (v: Vec3): Vec3 => {
      // The eye looks along z.
      if (e.face === "eye") return [v[0], v[1] * cos - v[2] * sin, -v[1] * sin - v[2] * cos];
      if (e.face === "own") return shown(rotated(place, v));
      if (e.face !== "way") return shown(v);
      const go = unit(e.world ? s.went : rotated(place, s.went));
      const right = unitOr(cross(Y, go)) ?? X;
      return shown(add(add(times(right, v[0]), cross(go, right), v[1]), go, v[2]));
    };
    const [x, y] = s.tip;
    return [X, Y, Z].map((v) =>
      lies(
        e.tip || e.tumble
          ? about(Y, y, about(X, x, about(Z, s.turn, v)))
          : about(s.side, s.turn, v),
      ),
    );
  }

  /** The part of the picture a piece shows now: left, bottom, right, top. */
  private part(s: Spark, t: number): Vec4 {
    const { sheet } = this.e;
    if (!sheet) return [0, 0, 1, 1];
    const all = sheet.wide * sheet.high;
    const run = sheet.aSecond
      ? (s.age * sheet.aSecond) / all
      : read(sheet.frame, t, s.chance[CHANCE.frame]!) * sheet.rounds;
    const frame = Math.floor((read(sheet.first, 0, s.chance[CHANCE.first]!) + run) * all + 1e-4);
    const one = ((frame % all) + all) % all;
    const [x, y] = [one % sheet.wide, sheet.high - 1 - Math.floor(one / sheet.wide)];
    return [x / sheet.wide, y / sheet.high, (x + 1) / sheet.wide, (y + 1) / sheet.high];
  }
}

const SQUARE = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 0],
  [1, 1],
  [0, 1],
] as const;
