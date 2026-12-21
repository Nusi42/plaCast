import { posed, posedParts } from "./export.ts";
import { glb, png, readGltf } from "./gltf.ts";
import type { PackMaterial } from "./pack.ts";
import { base } from "./print.ts";

function ok(cond: boolean, what: string): void {
  if (!cond) throw new Error(`FAIL: ${what}`);
}
const near = (a: number, b: number) => Math.abs(a - b) < 1e-5;
const decode = () =>
  Promise.resolve({ width: 1, height: 1, data: new Uint8Array([255, 0, 0, 255]) });
const bytesOf = (a: ArrayBufferView) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);

// A node that moves one along x within a second, holding one triangle.
const points = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
const times = new Float32Array([0, 1]);
const places = new Float32Array([0, 0, 0, 1, 0, 0]);
const data = new Uint8Array([...bytesOf(points), ...bytesOf(times), ...bytesOf(places)]);
const gltf = {
  asset: { version: "2.0" },
  buffers: [
    {
      byteLength: data.length,
      uri: `data:application/octet-stream;base64,${btoa(String.fromCharCode(...data))}`,
    },
  ],
  bufferViews: [
    { buffer: 0, byteOffset: 0, byteLength: 36 },
    { buffer: 0, byteOffset: 36, byteLength: 8 },
    { buffer: 0, byteOffset: 44, byteLength: 24 },
  ],
  accessors: [
    { bufferView: 0, componentType: 5126, count: 3, type: "VEC3" },
    { bufferView: 1, componentType: 5126, count: 2, type: "SCALAR" },
    { bufferView: 2, componentType: 5126, count: 2, type: "VEC3" },
  ],
  meshes: [{ name: "one", primitives: [{ attributes: { POSITION: 0 } }] }],
  nodes: [{ mesh: 0, translation: [0, 2, 0] }],
  animations: [
    {
      name: "Wave",
      channels: [{ sampler: 0, target: { node: 0, path: "translation" } }],
      samplers: [{ input: 1, output: 2 }],
    },
  ],
};
const pack = await readGltf(new TextEncoder().encode(JSON.stringify(gltf)), decode);
ok(
  pack.motions.length === 2 && pack.motions[0]!.name === "Rest",
  "without an idle the rest pose comes first",
);
ok(
  pack.motions[1]!.battle && pack.motions[1]!.frames === 31,
  "the animation is 31 poses at 30 a second",
);
const rest = posed(pack, 0);
ok(near(rest[1]!, 2), "the rest pose has the node's own place");
const end = posed(pack, pack.motions[1]!.first + 30);
ok(near(end[0]!, 1) && near(end[3]!, 2), "the last pose has moved one along x");
const half = posed(pack, pack.motions[1]!.first + 15);
ok(near(half[0]!, 0.5), "halfway it is halfway");

// Animations too long for the limit are sampled more coarsely, to their end.
const minutes = new Uint8Array(data);
minutes.set(bytesOf(new Float32Array([0, 600])), 36);
const uri = `data:application/octet-stream;base64,${btoa(String.fromCharCode(...minutes))}`;
const slow = {
  ...gltf,
  buffers: [{ byteLength: minutes.length, uri }],
  animations: [gltf.animations[0], gltf.animations[0]],
};
const long = await readGltf(new TextEncoder().encode(JSON.stringify(slow)), decode);
ok(long.frames <= 2048 && long.frames > 2000, "a long file fills the limit and stays within it");
for (const m of long.motions.slice(1)) {
  ok(m.seconds === 600, "a long animation keeps its length");
  ok(near(posed(long, m.first + m.frames - 1)[0]!, 1), "a long animation keeps its end");
}
const many = { ...gltf, animations: Array.from({ length: 2100 }, () => gltf.animations[0]) };
const crowd = await readGltf(new TextEncoder().encode(JSON.stringify(many)), decode);
ok(crowd.frames <= 2048, "more animations than poses stay within the limit");

// A picture kept in another file is named as the reason, not read as nothing.
const outside = {
  ...gltf,
  images: [{ uri: "skin.png" }],
  textures: [{ source: 0 }],
  materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
  meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
};
const why = await readGltf(new TextEncoder().encode(JSON.stringify(outside)), decode).then(
  () => "",
  (e: unknown) => String(e),
);
ok(why.includes("other files"), "a picture in another file is refused by name");

// Out and in again: the same corners, in metres.
const material = {
  kind: "body",
  color: [1, 1, 1, 1],
  map: null,
  twoSided: false,
} as unknown as PackMaterial;
const parts = posedParts(pack, 0).map((p) => ({ ...p, part: { ...p.part, material } }));
const file = glb(pack, parts, { scale: 1000, shift: [0, 0, 0] }, new Map(), [
  { name: "base", triangles: base(25) },
]);
const back = await readGltf(file, decode);
const again = posed(back, 0, () => true);
ok(again.length === rest.length + base(25).length, "the model and its base come back");
ok(
  [...rest].every((v, i) => near(v, again[i]!)),
  "at the same places",
);

// A PNG keeps its pixels as they are, even where alpha is 0.
const pixels = { width: 2, height: 1, data: new Uint8Array([10, 20, 30, 0, 40, 50, 60, 128]) };
const picture = await png(pixels, false);
ok(picture[0] === 137 && new TextDecoder().decode(picture.subarray(12, 16)) === "IHDR", "a PNG");
const idat = picture.subarray(8 + 25 + 8, picture.length - 12 - 4);
const unpacked = new Uint8Array(
  await new Response(
    new Blob([idat.slice()]).stream().pipeThrough(new DecompressionStream("deflate")),
  ).arrayBuffer(),
);
ok(
  unpacked.join() === [0, 10, 20, 30, 0, 40, 50, 60, 128].join(),
  "its row holds the pixels as they were",
);
const solid = await png(pixels, true);
const solidRow = new Uint8Array(
  await new Response(
    new Blob([solid.subarray(41, solid.length - 16).slice()])
      .stream()
      .pipeThrough(new DecompressionStream("deflate")),
  ).arrayBuffer(),
);
ok(solidRow[4] === 255 && solidRow[8] === 255, "opaque sets every alpha to full");
