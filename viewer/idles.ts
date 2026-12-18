import type { Motion } from "./pack.ts";

/** Seconds a champion stands before one of their other idles comes: the least,
 *  and how much chance adds to it. */
const REST = { least: 6, more: 8 };
/** Seconds from the standing pose into a move of a fight and back: those start
 *  and end in the fight's own stance. */
const BRIDGE = 0.25;

/** Which motion runs, how far into it, and which one follows. */
export type Playing = {
  motion: number;
  at: number;
  next: number;
  /** Seconds of standing left before another idle may follow. */
  rest: number;
  /** The other idle played last: it does not come twice in a row. */
  last: number;
  /** A move of a fight that comes after every round of standing. */
  move: number | null;
};

export const START: Playing = {
  motion: 0,
  at: 0,
  next: 0,
  rest: REST.least,
  last: 0,
  move: null,
};

/** Starts with the move, which then comes again and again; null only stands. */
export const startWith = (move: number | null): Playing => ({ ...START, motion: move ?? 0, move });

/** The moves of a fight, by their place in the list. */
export const movesOf = (motions: readonly Motion[]): number[] =>
  motions.flatMap((m, i) => (m.battle ? [i] : []));

const bridge = (motions: readonly Motion[], from: number, to: number) =>
  from !== to && (motions[from]?.battle || motions[to]?.battle) ? BRIDGE : 0;

/** `now`, `seconds` later. A motion always plays to its end: its last pose
 *  leads into the first one of the next. */
export function playOn(
  motions: readonly Motion[],
  now: Playing,
  seconds: number,
  random: () => number = Math.random,
): Playing {
  const long = (i: number) => motions[i]?.seconds ?? 0;
  const others = motions
    .map((_, i) => i)
    .filter((i) => i > 0 && long(i) > 0 && !motions[i]!.battle);
  const { move } = now;
  let { motion, at, next, rest, last } = now;
  at += seconds;
  for (;;) {
    const whole = long(motion) + bridge(motions, motion, next);
    if (long(motion) <= 0 || at < whole) break;
    at -= whole;
    if (motion === 0) rest -= long(0);
    else if (motion !== move) [rest, last] = [REST.least + random() * REST.more, motion];
    motion = next;
    if (move != null) {
      next = motion === 0 ? move : 0;
      continue;
    }
    const free = others.length > 1 ? others.filter((i) => i !== last) : others;
    const due = motion === 0 && rest <= long(0);
    next = (due && free[Math.floor(random() * free.length)]) || 0;
  }
  return { motion, at, next, rest, last, move };
}

/** The two poses to draw, and how far it is from the first to the second. */
export function poseAt(
  motions: readonly Motion[],
  { motion, at, next }: Playing,
): { from: number; to: number; between: number } {
  const now = motions[motion];
  if (!now || now.seconds <= 0) return { from: 0, to: 0, between: 0 };
  if (at >= now.seconds && motions[next]) {
    const between = (at - now.seconds) / BRIDGE;
    return { from: now.first + now.frames - 1, to: motions[next]!.first, between };
  }
  const step = (at / now.seconds) * now.frames;
  const pose = Math.min(Math.floor(step), now.frames - 1);
  const after = bridge(motions, motion, next) ? now.first + pose : motions[next]!.first;
  const to = pose + 1 < now.frames ? now.first + pose + 1 : after;
  return { from: now.first + pose, to, between: Math.min(step - pose, 1) };
}
