import { isBody, posed } from "./export.ts";
import { onBed, placing, stl } from "./print.ts";
import type { Pack, PackMaterial, PackPart } from "./pack.ts";

function ok(cond: boolean, what: string): void {
  if (!cond) throw new Error(`FAIL: ${what}`);
}
const near = (a: number, b: number) => Math.abs(a - b) < 1e-5;

/** One block of bytes, laid out the way a pack is: each run starts on 4. */
function block(runs: ArrayBufferView[]) {
  const spans: { at: number; len: number }[] = [];
  let at = 0;
  for (const r of runs) {
    spans.push({ at, len: r.byteLength });
    at += Math.ceil(r.byteLength / 4) * 4;
  }
  const bytes = new Uint8Array(at);
  runs.forEach((r, i) =>
    bytes.set(new Uint8Array(r.buffer, r.byteOffset, r.byteLength), spans[i]!.at),
  );
  return { spans, bytes };
}

const still = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
const moved = [1, 0, 0, 2, 0, 1, 0, 0, 0, 0, 1, 0];
// One triangle, its first corner on bone 1, the others on bone 0. Pose 0 holds
// both bones still; pose 1 moves bone 1 two along x.
const { spans, bytes } = block([
  new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
  new Uint32Array([0, 1, 2]),
  new Uint16Array([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
  new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]),
  new Float32Array([...still, ...still, ...still, ...moved]),
  new Float32Array([5, 5, 5, 6, 5, 5, 5, 6, 5]),
]);
const material = (kind: PackMaterial["kind"]) => ({ kind }) as PackMaterial;
const part = (over: Partial<PackPart>) =>
  ({ indices: spans[1]!, fall: null, skin: null, ...over }) as PackPart;
const pack = {
  frames: 2,
  parts: [
    part({
      positions: spans[0]!,
      material: material("body"),
      skin: { bones: 2, ids: spans[2]!, weights: spans[3]!, matrices: spans[4]! },
    }),
    part({ positions: spans[5]!, material: material("effect") }),
  ],
  bytes: (s: { at: number; len: number }) => new Uint8Array(bytes.buffer, s.at, s.len),
} as unknown as Pack;

const first = posed(pack, 0);
ok(first.length === 9, "only the body is kept by default");
ok(
  [...first].every((v, i) => near(v, [0, 0, 0, 1, 0, 0, 0, 1, 0][i]!)),
  "pose 0 leaves the corners where they are",
);
const second = posed(pack, 1);
ok(near(second[0]!, 2) && near(second[3]!, 1), "pose 1 moves only the corner on bone 1");
ok(posed(pack, 9).length === 9, "a frame past the last is the last");
ok(posed(pack, 0, () => true).length === 18, "keeping everything takes the effect too");
ok(
  !isBody(part({ material: material("body"), fall: {} as PackPart["fall"] })),
  "falling pieces are no body",
);

const file = new DataView(stl(onBed(first, placing(first, 100))));
ok(file.byteLength === 84 + 50, "one triangle is 84 + 50 bytes");
ok(file.getUint32(80, true) === 1, "the count says one");
const z = [0, 1, 2].map((c) => file.getFloat32(84 + 12 + c * 12 + 8, true));
ok(near(Math.min(...z), 0) && near(Math.max(...z), 100), "it stands on z = 0, 100 mm tall");
ok(near(file.getFloat32(84 + 4, true), -1), "a triangle facing the viewer faces -y");
