import { movesOf, playOn, poseAt, START, startWith } from "./idles.ts";
import type { Motion } from "./pack.ts";

function ok(cond: boolean, what: string): void {
  if (!cond) throw new Error(`FAIL: ${what}`);
}

const motions: Motion[] = [
  { first: 0, frames: 40, seconds: 2, battle: false },
  { first: 40, frames: 100, seconds: 5, battle: false },
  { first: 140, frames: 60, seconds: 3, battle: false },
];

/** The motions played over `seconds`, each once per run. */
function played(
  of: readonly Motion[],
  seconds: number,
  random: () => number,
  start = START,
): number[] {
  const out: number[] = [];
  let now = start;
  for (let t = 0; t < seconds; t += 1 / 60) {
    const then = now;
    now = playOn(of, now, 1 / 60, random);
    if (now.at < then.at) out.push(then.motion);
  }
  return out;
}

const run = played(motions, 120, () => 0);
ok(
  run.slice(0, 4).join() === "0,0,0,1",
  `three rounds of standing, then another idle: ${run.join()}`,
);
const others = run.filter((m) => m > 0);
ok(others.length > 5, "other idles keep coming");
ok(
  others.every((m, i) => m !== others[i + 1]),
  `never the same one twice in a row: ${others.join()}`,
);
ok(
  run.every((m, i) => m === 0 || run[i + 1] === undefined || run[i + 1] === 0),
  "they stand after each",
);

ok(
  played(motions.slice(0, 2), 60, Math.random).includes(1),
  "an only other idle comes again and again",
);
ok(
  played(motions.slice(0, 1), 60, Math.random).every((m) => m === 0),
  "one motion only repeats",
);
ok(playOn([], START, 1).motion === 0, "no motion at all stands still");

const last = poseAt(motions, { ...START, at: 1.99, next: 2 });
ok(last.from === 39 && last.to === 140, "the last pose leads into the next motion");
ok(poseAt(motions, { ...START, at: 1.99 }).to === 0, "or into its own first");
ok(poseAt([], START).to === 0, "a scene has one pose");

const fight: Motion[] = [...motions, { first: 200, frames: 20, seconds: 1, battle: true }];
ok(movesOf(fight).join() === "3", "the moves of a fight");
ok(!played(fight, 200, Math.random).includes(3), "no move of a fight comes unasked");
ok(
  played(fight, 30, Math.random, startWith(3)).slice(0, 5).join() === "3,0,3,0,3",
  "the one asked for comes after every round of standing",
);
const into = poseAt(fight, { ...startWith(3), at: 1.125 });
ok(into.from === 219 && into.to === 0 && into.between === 0.5, "half way back to standing");
ok(poseAt(fight, { ...startWith(3), at: 0.99 }).to === 219, "its last pose holds until then");
