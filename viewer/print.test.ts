import { base, crc32, onBed, placing, printable, SINK, threeMf } from "./print.ts";

function ok(cond: boolean, what: string): void {
  if (!cond) throw new Error(`FAIL: ${what}`);
}

/** Signed volume, and whether every edge is met once each way: closed and
 *  turned outwards alike. */
function solid(t: Float32Array): { volume: number; closed: boolean } {
  let volume = 0;
  const edges = new Map<string, number>();
  const key = (c: number) => [t[c], t[c + 1], t[c + 2]].map((v) => v!.toFixed(4)).join();
  for (let c = 0; c < t.length; c += 9) {
    const [a, b, d] = [c, c + 3, c + 6];
    volume +=
      (t[a]! * (t[b + 1]! * t[d + 2]! - t[b + 2]! * t[d + 1]!) -
        t[a + 1]! * (t[b]! * t[d + 2]! - t[b + 2]! * t[d]!) +
        t[a + 2]! * (t[b]! * t[d + 1]! - t[b + 1]! * t[d]!)) /
      6;
    for (const [p, q] of [
      [a, b],
      [b, d],
      [d, a],
    ]) {
      const e = `${key(p!)}>${key(q!)}`;
      edges.set(e, (edges.get(e) ?? 0) + 1);
    }
  }
  const closed = [...edges].every(([e, n]) => {
    const [p, q] = e.split(">");
    return n === 1 && edges.get(`${q}>${p}`) === 1;
  });
  return { volume, closed };
}

const plate = base(32, 3);
const disc = solid(plate);
ok(disc.closed, "the base is closed");
ok(
  Math.abs(disc.volume - Math.PI * 16 * 16 * 3) / (Math.PI * 16 * 16 * 3) < 0.03,
  "the base has its volume",
);

// A sheet of no thickness, 10 by 10 mm, standing upright: what a cape is.
const sheet = new Float32Array([0, 0, 0, 10, 0, 0, 10, 0, 10, 0, 0, 0, 10, 0, 10, 0, 0, 10]);
const thick = printable(sheet, 1);
const made = solid(thick);
ok(made.closed, "the sheet becomes a closed solid");
let [low, high] = [Infinity, -Infinity];
for (let c = 1; c < thick.length; c += 3)
  [low, high] = [Math.min(low, thick[c]!), Math.max(high, thick[c]!)];
ok(Math.abs(high - low - 1) < 0.1, `the sheet is a wall thick (${(high - low).toFixed(3)} mm)`);
ok(
  made.volume > 100 && made.volume < 125,
  `and has about its volume (${made.volume.toFixed(1)} mm³)`,
);

// Two boxes in one another become one closed solid.
const box = (x: number, y: number, z: number, s: number): number[] => {
  const p = (i: number) => [x + (i & 1) * s, y + ((i >> 1) & 1) * s, z + (i >> 2) * s];
  const quads = [
    [0, 2, 3, 1],
    [4, 5, 7, 6],
    [0, 1, 5, 4],
    [2, 6, 7, 3],
    [0, 4, 6, 2],
    [1, 3, 7, 5],
  ];
  return quads.flatMap(([a, b, c, d]) => [a, b, c, a, c, d].flatMap((i) => p(i!)));
};
const two = printable(new Float32Array([...box(0, 0, 0, 4), ...box(2, 2, 2, 4)]), 0.6);
ok(solid(two).closed, "overlapping parts become one closed solid");

const pose = new Float32Array([0, 0, 0, 1, 0, 0, 0, 2, 0]);
const placed = onBed(pose, placing(pose, 30, 3 - SINK));
const zs = [placed[2]!, placed[5]!, placed[8]!];
ok(
  Math.abs(Math.min(...zs) - (3 - SINK)) < 1e-5 && Math.abs(Math.max(...zs) - (33 - SINK)) < 1e-5,
  "it stands on its base, 30 mm tall",
);

const file = await threeMf([{ name: "figure", triangles: plate }]);
const head = new DataView(file.buffer);
ok(head.getUint32(0, true) === 0x04034b50, "a 3MF is a zip");
ok(head.getUint16(8, true) === 8, "deflated");
const nameLength = head.getUint16(26, true);
const packed = file.subarray(30 + nameLength, 30 + nameLength + head.getUint32(18, true));
const stream = new Blob([packed.slice()])
  .stream()
  .pipeThrough(new DecompressionStream("deflate-raw"));
const first = new Uint8Array(await new Response(stream).arrayBuffer());
ok(first.length === head.getUint32(22, true), "its first file unpacks to its size");
ok(head.getUint32(14, true) === crc32(first), "and has the right check sum");
ok(crc32(new TextEncoder().encode("123456789")) === 0xcbf43926, "the check sum is CRC-32");
