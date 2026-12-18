import { fixed, PLAIN_EMITTER } from "./plain-emitter.ts";
import type { Emitter } from "./pack.ts";
import { chances, CORNER, read, Sparks } from "./sparks.ts";

function ok(cond: boolean, what: string): void {
  if (!cond) throw new Error(`FAIL: ${what}`);
}
const near = (a: number, b: number, by = 1e-4) => Math.abs(a - b) < by;

const STILL = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];

/** Ten pieces a second, each living two, flying 3 m/s along z. */
const plain: Emitter = {
  ...PLAIN_EMITTER,
  material: {} as Emitter["material"],
  speed: fixed(3),
};
const FRONT = { turn: 0, tilt: 0 };

/** The middle of each piece drawn. */
function middles(s: Sparks, place = STILL, eye = FRONT): number[][] {
  const out = s.write(place, eye);
  return Array.from({ length: s.count }, (_, i) =>
    [0, 1, 2].map((axis) => {
      const at = (corner: number) => out[(i * s.corners + corner) * CORNER + axis]!;
      return (at(0) + at(2)) / 2;
    }),
  );
}

// A curve between its points, and a piece's place between the two runs.
ok(near(read({ low: [0, 2], high: [10, 10] }, 0.5, 0), 1), "half way along the low run");
ok(near(read({ low: [0, 2], high: [10, 10] }, 0.5, 0.5), 5.5), "half way between the runs");
ok(near(read({ low: [0, 2], high: [0, 2] }, 5, 0), 2), "past its end it stays");

{
  const s = new Sparks(plain, STILL, undefined, chances(7));
  ok(Math.abs(s.count - 20) <= 1, `it starts run up, as many as live at once: ${s.count}`);
  s.run(7, STILL);
  ok(Math.abs(s.count - 20) <= 1, `and stays there: ${s.count}`);
  const far = middles(s).map((m) => m[2]!);
  ok(Math.min(...far) >= 0 && Math.max(...far) <= 6.2, "each flies at most its life long");
}
{
  const burst = { at: 0, count: fixed(5), rounds: 1, every: 1, chance: 1 };
  const once = { ...plain, rate: fixed(0), bursts: [burst], seconds: 1, once: 0.5 };
  const s = new Sparks(once, STILL, undefined, chances(7));
  s.run(0.4, STILL);
  ok(s.count === 0, "what plays once waits for its time");
  s.run(0.3, STILL);
  ok(s.count === 5, `then it bursts: ${s.count}`);
  s.run(3, STILL);
  ok(s.count === 0, "and does not come again");
}
{
  const s = new Sparks({ ...plain, most: 4 }, STILL, undefined, chances(7));
  ok(s.count === 4, "never more than the most");
  const none = new Sparks({ ...plain, rate: fixed(0) }, STILL, undefined, chances(7));
  ok(none.count === 0 && none.write(STILL, FRONT).length === 0, "nothing comes of no rate");
}
{
  const bursts = [{ at: 1, count: fixed(6), rounds: 1, every: 0, chance: 1 }];
  const e = { ...plain, rate: fixed(0), life: fixed(0.5), bursts };
  const s = new Sparks(e, STILL, undefined, chances(7));
  let most = 0;
  let times = 0;
  for (let was = s.count, i = 0; i < 300; i++) {
    s.run(0.05, STILL);
    if (was === 0 && s.count > 0) times++;
    was = s.count;
    most = Math.max(most, s.count);
  }
  ok(most === 6 && times === 3, `a burst comes once a round: ${most} × ${times} in 15 s`);
}
{
  // The emitter steps two metres aside. The game's x points the other way.
  const aside = [1, 0, 0, 2, 0, 1, 0, 0, 0, 0, 1, 0];
  const sparks = (world: boolean) =>
    new Sparks({ ...plain, world, rate: fixed(10), speed: fixed(0) }, STILL, undefined, chances(7));
  const x = (world: boolean) => middles(sparks(world), aside).map((m) => m[0]!);
  ok(
    x(true).every((v) => near(v, 0)),
    "in the world a piece stays behind",
  );
  ok(
    x(false).every((v) => near(v, -2)),
    "else it comes along, mirrored",
  );
  const turned = middles(sparks(false), aside, { turn: Math.PI / 2, tilt: 0 });
  ok(
    turned.every((m) => near(m[0]!, 0) && near(m[2]!, 2)),
    "and turns with the champion",
  );
}
{
  const s = new Sparks(
    { ...plain, speed: fixed(0), gravity: fixed(1) },
    STILL,
    undefined,
    chances(7),
  );
  const low = Math.min(...middles(s).map((m) => m[1]!));
  ok(low < -15 && low > -21, `gravity pulls: half g t² is 19.6, got ${low}`);
}
{
  // The second of two by two pictures is the upper right one.
  const sheet = { wide: 2, high: 2, first: fixed(0.25), frame: fixed(0), rounds: 1, aSecond: 0 };
  const out = new Sparks({ ...plain, sheet }, STILL, undefined, chances(7)).write(STILL, FRONT);
  ok(near(out[7]!, 0.5) && near(out[8]!, 0.5), "its lower left corner is the picture's middle");
}
{
  // Along its way: twice its size long, its head where the piece is.
  const e: Emitter = { ...plain, face: "along", stretch: [2, 0], speed: fixed(0) };
  const rising = { ...e, gravity: fixed(-1e-3) };
  const out = new Sparks(rising, STILL, undefined, chances(7)).write(STILL, FRONT);
  const [head, tail] = [out[1]!, out[CORNER + 1]!];
  ok(out[7] === 0 && near(head - tail, 1), `the picture's left end leads: ${head} ${tail}`);
}
{
  // A shader that asks for the piece's turn gets what it has turned so far.
  const e: Emitter = { ...plain, turn: fixed(2), more: [null, fixed(3)] };
  const out = new Sparks(e, STILL, undefined, chances(7)).write(STILL, FRONT);
  ok(near(out[9]!, 2) && near(out[10]!, 3), `its turn, then the number: ${out[9]} ${out[10]}`);
}
{
  // A mesh of one corner, two long along its x, whose emitter lies on its side.
  const corner = new Float32Array([2, 0, 0, 0, 0, 1, 0.5, 0.5, 1, 0, 0, 1]);
  const quarter = [0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0];
  const held = { mesh: corner, points: null };
  const own: Emitter = { ...plain, face: "own", speed: fixed(0), scale: 3 };
  const s = new Sparks(own, STILL, held, chances(7));
  ok(s.corners === 1, "a piece has the corners of its mesh");
  const out = s.write(quarter, FRONT);
  ok(near(out[1]!, 3) && near(out[0]!, 0), "it lies as its emitter does, as large as it is");
  ok(out[3] === 1 && out[4] === 0, "in the colour of its corner");
  ok(near(out[13]!, 1), "and faces where the mesh does");
  const tipped: Emitter = { ...own, face: "world", tip: [fixed(0), fixed(Math.PI / 2)] };
  const turned = new Sparks(tipped, STILL, held, chances(7)).write(STILL, FRONT);
  ok(near(turned[2]!, -3), "a quarter turn about y takes its x to the back");
  // It starts untipped and turns about y on its way only.
  const tumble = [fixed(0), fixed(1)] as Emitter["tumble"];
  const tumbling = new Sparks({ ...own, face: "world", tumble }, STILL, held, chances(7));
  ok(tumbling.write(STILL, FRONT)[2]! < -0.1, "and so does one that only tumbles");
}
{
  const points = new Float32Array([5, 0, 0, 0, 1, 0]);
  const shape = { kind: "points", place: STILL, outward: 0, anyWay: 0, strewn: 0 };
  const e = { ...plain, shape: shape as unknown as Emitter["shape"] };
  const at = middles(new Sparks(e, STILL, { mesh: null, points }, chances(7)));
  ok(
    at.every(([x, y]) => near(x!, -5) && y! >= 0) && at.some(([, y]) => y! > 1),
    "pieces start on the surface and leave it the way it faces",
  );
}
{
  const trail = {
    ratio: 1,
    life: fixed(0.5),
    apart: 0.1,
    wide: { low: [1, 0], high: [1, 0] },
    along: PLAIN_EMITTER.color,
    color: PLAIN_EMITTER.color,
    bySize: true,
    byColor: true,
  };
  const up = { ...plain.shape, kind: "line", place: STILL, radius: 0, arc: 0, thick: 1 };
  const shape = { ...up, outward: 0, anyWay: 0, strewn: 0 } as unknown as Emitter["shape"];
  const e: Emitter = { ...plain, shape, bursts: [], trail };
  const s = new Sparks(e, STILL, undefined, chances(7));
  const out = s.write(STILL, FRONT);
  ok(out.length > 0 && out.length % (6 * CORNER) === 0, "a trail is drawn in pairs of triangles");
  const high = Array.from({ length: out.length / CORNER }, (_, i) => out[i * CORNER + 1]!);
  ok(Math.max(...high) > 3 && Math.min(...high) >= 0, "along the way its piece went");
  const pieces = new Sparks({ ...e, trail: null }, STILL, undefined, chances(7));
  const top = Math.max(...middles(pieces).map((m) => m[1]!));
  ok(near(top, Math.max(...high), 0.01), "and the piece flies at its head");
}
