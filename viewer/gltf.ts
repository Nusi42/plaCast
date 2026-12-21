// glTF both ways. Out: a posed model as one GLB, with its pictures, for
// Blender, for painting and for slicers that colour a print by its texture.
// In: any GLB (or a .gltf that carries its data) as a pack, its animations
// baked to poses, so that plaCast shows and prints models of every source.

// A glTF's JSON is read untyped (`Json` below) and checked field by field
// where it is used, so the no-unsafe rules would flag every read of it.
/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return -- the glTF JSON is untyped by design, see above */

import { type Posed, posed } from "./export.ts";
import type { Motion, Pack, PackMaterial, PackPart, PackTexture, Span } from "./pack.ts";
import { boxOf, crc32, deflate, joined, onBed, type Placing } from "./print.ts";

// The file is read as it comes: its shape is checked where it is used.
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- a glTF is any JSON a tool wrote; typing every extension would be a schema of its own
type Json = Record<string, any>;

const FLOAT = 5126;
const UINT = 5125;
const REPEAT = 10497;
const CLAMP = 33071;
const ARRAY_BUFFER = 34962;
const ELEMENT_ARRAY_BUFFER = 34963;
const GLB = 0x46546c67;
const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;

/** Points on the bed (millimetres, z up) as glTF has them: metres, y up. */
function upright(bed: Float32Array): Float32Array {
  const out = new Float32Array(bed.length);
  for (let i = 0; i < bed.length; i += 3) {
    out[i] = bed[i]! / 1000;
    out[i + 1] = bed[i + 2]! / 1000;
    out[i + 2] = -bed[i + 1]! / 1000;
  }
  return out;
}

/** One GLB of `parts` posed and placed as on the bed (`at`), in metres with
 *  y up as glTF has it, and `more` meshes already on the bed (a base). A part
 *  wears picture `n` where `pictures` holds a PNG for it. */
export function glb(
  pack: Pack,
  parts: Posed[],
  at: Placing,
  pictures: Map<number, Uint8Array>,
  more: { name: string; triangles: Float32Array }[] = [],
): Uint8Array {
  const views: Uint8Array[] = [];
  const json: Json = {
    asset: { version: "2.0", generator: "plaCast" },
    scene: 0,
    scenes: [{ nodes: [] }],
    nodes: [],
    meshes: [],
    materials: [],
    accessors: [],
    bufferViews: [],
    buffers: [],
  };
  let length = 0;
  const view = (data: Uint8Array, target?: number): number => {
    json.bufferViews.push({ buffer: 0, byteOffset: length, byteLength: data.length, target });
    views.push(data);
    length += Math.ceil(data.length / 4) * 4;
    return json.bufferViews.length - 1;
  };
  const bytes = (a: Float32Array | Uint32Array) =>
    new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  const accessor = (
    data: Float32Array | Uint32Array,
    type: string,
    size: number,
    bounds = false,
  ) => {
    const entry: Json = {
      bufferView: view(
        bytes(data),
        data instanceof Uint32Array ? ELEMENT_ARRAY_BUFFER : ARRAY_BUFFER,
      ),
      componentType: data instanceof Uint32Array ? UINT : FLOAT,
      count: data.length / size,
      type,
    };
    if (bounds && data instanceof Float32Array) [entry.min, entry.max] = boxOf(data);
    json.accessors.push(entry);
    return json.accessors.length - 1;
  };
  const textures = new Map<number, number>();
  const textureOf = (index: number): number | null => {
    const png = pictures.get(index);
    if (!png) return null;
    if (!textures.has(index)) {
      json.images ??= [];
      json.textures ??= [];
      json.samplers ??= [];
      const wrap = pack.textures[index]?.repeat ? REPEAT : CLAMP;
      json.samplers.push({ wrapS: wrap, wrapT: wrap });
      json.images.push({ bufferView: view(png), mimeType: "image/png" });
      json.textures.push({ source: json.images.length - 1, sampler: json.samplers.length - 1 });
      textures.set(index, json.textures.length - 1);
    }
    return textures.get(index)!;
  };
  const meshNode = (name: string, primitive: Json) => {
    json.meshes.push({ name, primitives: [primitive] });
    json.nodes.push({ name, mesh: json.meshes.length - 1 });
    json.scenes[0].nodes.push(json.nodes.length - 1);
  };

  for (const { part, points, normals, indices } of parts) {
    const m = part.material;
    const attributes: Json = { POSITION: accessor(upright(onBed(points, at)), "VEC3", 3, true) };
    if (normals) attributes.NORMAL = accessor(new Float32Array(normals), "VEC3", 3);
    const material: Json = {
      name: part.name,
      pbrMetallicRoughness: { baseColorFactor: m.color, metallicFactor: 0, roughnessFactor: 1 },
      doubleSided: m.twoSided,
    };
    if (m.kind === "cutout") Object.assign(material, { alphaMode: "MASK", alphaCutoff: m.cutoff });
    if (m.kind === "clear" || m.kind === "shade") material.alphaMode = "BLEND";
    const texture = m.map == null || !part.uv ? null : textureOf(m.map);
    if (texture != null && part.uv) {
      const uv = new Float32Array(pack.bytes(part.uv).slice().buffer);
      const [sx, sy, ox, oy] = m.mapPlace;
      for (let i = 0; i < uv.length; i += 2) {
        uv[i] = uv[i]! * sx + ox;
        uv[i + 1] = uv[i + 1]! * sy + oy;
      }
      attributes.TEXCOORD_0 = accessor(uv, "VEC2", 2);
      material.pbrMetallicRoughness.baseColorTexture = { index: texture };
    }
    json.materials.push(material);
    meshNode(part.name, {
      attributes,
      indices: accessor(new Uint32Array(indices), "SCALAR", 1),
      material: json.materials.length - 1,
    });
  }
  for (const { name, triangles } of more) {
    json.materials.push({
      name,
      pbrMetallicRoughness: { baseColorFactor: [0.5, 0.5, 0.5, 1], metallicFactor: 0 },
    });
    meshNode(name, {
      attributes: { POSITION: accessor(upright(triangles), "VEC3", 3, true) },
      material: json.materials.length - 1,
    });
  }
  json.buffers.push({ byteLength: length });
  for (const key of ["materials", "accessors"]) if (!json[key].length) delete json[key];

  const text = new TextEncoder().encode(JSON.stringify(json));
  const head = Math.ceil(text.length / 4) * 4;
  const out = new Uint8Array(12 + 8 + head + 8 + length);
  const d = new DataView(out.buffer);
  d.setUint32(0, GLB, true);
  d.setUint32(4, 2, true);
  d.setUint32(8, out.length, true);
  d.setUint32(12, head, true);
  d.setUint32(16, JSON_CHUNK, true);
  out.fill(0x20, 20, 20 + head);
  out.set(text, 20);
  d.setUint32(20 + head, length, true);
  d.setUint32(24 + head, BIN_CHUNK, true);
  let o = 28 + head;
  for (const v of views) {
    out.set(v, o);
    o += Math.ceil(v.length / 4) * 4;
  }
  return out;
}

/** A picture as its pixels, four bytes each, the top row first. */
export type Pixels = { width: number; height: number; data: Uint8Array };

/** `p` as a PNG, every byte as it is: a canvas would spoil the colour where
 *  alpha is low. `opaque` sets alpha to full, for a body, whose alpha says
 *  where it glows and not what shows through. */
export async function png(p: Pixels, opaque: boolean): Promise<Uint8Array> {
  const row = p.width * 4 + 1;
  const raw = new Uint8Array(row * p.height);
  for (let y = 0; y < p.height; y++) {
    // Each row starts with its filter: 0, none.
    raw.set(p.data.subarray(y * p.width * 4, (y + 1) * p.width * 4), y * row + 1);
    if (opaque) for (let x = 0; x < p.width; x++) raw[y * row + 1 + x * 4 + 3] = 255;
  }
  const packed = await deflate(raw, "deflate");
  const head = new DataView(new ArrayBuffer(13));
  head.setUint32(0, p.width);
  head.setUint32(4, p.height);
  head.setUint8(8, 8); // bits a channel
  head.setUint8(9, 6); // red, green, blue, alpha
  const chunk = (kind: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    const d = new DataView(out.buffer);
    d.setUint32(0, data.length);
    out.set(new TextEncoder().encode(kind), 4);
    out.set(data, 8);
    d.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  return joined([
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", new Uint8Array(head.buffer)),
    chunk("IDAT", packed),
    chunk("IEND", new Uint8Array()),
  ]);
}

/** Poses a second: how finely an animation is sampled. */
const RATE = 30;
/** The most poses a file is read as, as MAX_POSES in crates/gameart/src/stage.rs.
 *  Each is one row of a picture, and every card with WebGL 2 takes this height. */
const MAX_POSES = 2048;
const SIZES: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const COMPONENTS: Record<number, [number, (d: DataView, at: number) => number, number]> = {
  5120: [1, (d, at) => d.getInt8(at), 127],
  5121: [1, (d, at) => d.getUint8(at), 255],
  5122: [2, (d, at) => d.getInt16(at, true), 32767],
  5123: [2, (d, at) => d.getUint16(at, true), 65535],
  5125: [4, (d, at) => d.getUint32(at, true), 4294967295],
  5126: [4, (d, at) => d.getFloat32(at, true), 1],
};

type Mat = Float32Array;
const identity = (): Mat => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
/** a × b, both column by column as glTF keeps them. */
function times(a: Mat, b: Mat): Mat {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++)
      out[c * 4 + r] =
        a[r]! * b[c * 4]! +
        a[4 + r]! * b[c * 4 + 1]! +
        a[8 + r]! * b[c * 4 + 2]! +
        a[12 + r]! * b[c * 4 + 3]!;
  return out;
}
function compose(t: number[], q: number[], s: number[]): Mat {
  const [x, y, z, w] = q as [number, number, number, number];
  return new Float32Array([
    (1 - 2 * (y * y + z * z)) * s[0]!,
    2 * (x * y + z * w) * s[0]!,
    2 * (x * z - y * w) * s[0]!,
    0,
    2 * (x * y - z * w) * s[1]!,
    (1 - 2 * (x * x + z * z)) * s[1]!,
    2 * (y * z + x * w) * s[1]!,
    0,
    2 * (x * z + y * w) * s[2]!,
    2 * (y * z - x * w) * s[2]!,
    (1 - 2 * (x * x + y * y)) * s[2]!,
    0,
    t[0]!,
    t[1]!,
    t[2]!,
    1,
  ]);
}

/** What a `data:` URI holds. A file's name in its place is an error: only the
 *  one file the user picked is read. */
function embedded(uri: unknown): Uint8Array {
  const data = /^data:[^,]*;base64,(.*)$/.exec(typeof uri === "string" ? uri : "");
  if (!data) throw new Error("this file keeps its data in other files: save it as GLB");
  return Uint8Array.from(atob(data[1]!), (c) => c.charCodeAt(0));
}

/** Reads a GLB, or a .gltf with its data inside, as a pack. `decode` turns a
 *  picture's file into its pixels. */
export async function readGltf(
  file: Uint8Array,
  decode: (bytes: Uint8Array, mime: string) => Promise<Pixels>,
): Promise<Pack> {
  const d = new DataView(file.buffer, file.byteOffset, file.byteLength);
  let json: Json;
  let bin: Uint8Array | null = null;
  if (d.getUint32(0, true) === GLB) {
    const size = d.getUint32(12, true);
    json = JSON.parse(new TextDecoder().decode(file.subarray(20, 20 + size)));
    if (20 + size < file.length) {
      const binSize = d.getUint32(20 + size, true);
      bin = file.subarray(28 + size, 28 + size + binSize);
    }
  } else json = JSON.parse(new TextDecoder().decode(file));
  const buffers: Uint8Array[] = (json.buffers ?? []).map((b: Json, i: number) => {
    if (b.uri == null && i === 0 && bin) return bin;
    return embedded(b.uri);
  });
  const viewOf = (n: number): Uint8Array => {
    const v = json.bufferViews[n];
    return buffers[v.buffer]!.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength);
  };
  const read = (n: number): Float32Array => {
    const a = json.accessors[n];
    const size = SIZES[a.type]!;
    const [width, get, most] = COMPONENTS[a.componentType]!;
    const out = new Float32Array(a.count * size);
    if (a.bufferView == null) return out;
    const v = json.bufferViews[a.bufferView];
    const data = viewOf(a.bufferView);
    const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const stride = v.byteStride ?? width * size;
    for (let i = 0; i < a.count; i++)
      for (let k = 0; k < size; k++) {
        const value = get(dv, (a.byteOffset ?? 0) + i * stride + k * width);
        out[i * size + k] = a.normalized ? Math.max(value / most, -1) : value;
      }
    return out;
  };

  // The block of the pack: each run starts on 4.
  const runs: Uint8Array[] = [];
  let length = 0;
  const put = (a: ArrayBufferView): Span => {
    const span = { at: length, len: a.byteLength };
    runs.push(new Uint8Array(a.buffer, a.byteOffset, a.byteLength));
    length += Math.ceil(a.byteLength / 4) * 4;
    return span;
  };

  const textures: PackTexture[] = [];
  const pictureOf = new Map<number, number>();
  const picture = async (index: number | undefined): Promise<number | null> => {
    const t = index == null ? null : json.textures?.[index];
    if (t?.source == null) return null;
    if (!pictureOf.has(t.source)) {
      const image = json.images[t.source];
      const bytes = image.bufferView != null ? viewOf(image.bufferView) : embedded(image.uri);
      const pixels = await decode(bytes, image.mimeType ?? "image/png");
      const sampler = json.samplers?.[t.sampler] ?? {};
      textures.push({
        format: "rgba",
        width: pixels.width,
        height: pixels.height,
        levels: [put(pixels.data)],
        repeat: (sampler.wrapS ?? REPEAT) === REPEAT,
      });
      pictureOf.set(t.source, textures.length - 1);
    }
    return pictureOf.get(t.source)!;
  };
  const materialOf = async (n: number | undefined): Promise<PackMaterial> => {
    const m: Json = n == null ? {} : json.materials[n];
    const pbr = m.pbrMetallicRoughness ?? {};
    return {
      kind: m.alphaMode === "MASK" ? "cutout" : m.alphaMode === "BLEND" ? "clear" : "body",
      map: await picture(pbr.baseColorTexture?.index),
      mapPlace: [1, 1, 0, 0],
      normalMap: null,
      metalMap: null,
      lightMap: null,
      layers: [null, null],
      color: pbr.baseColorFactor ?? [1, 1, 1, 1],
      lightHigh: 1,
      lightLow: 0,
      glow: null,
      matCap: null,
      effect: null,
      cutoff: m.alphaCutoff ?? 0.5,
      twoSided: m.doubleSided ?? false,
      fog: false,
      order: 0,
    };
  };

  // Each node's own place, and its parent.
  const nodes: Json[] = json.nodes ?? [];
  const parent = new Int32Array(nodes.length).fill(-1);
  nodes.forEach((node, i) => (node.children ?? []).forEach((c: number) => (parent[c] = i)));
  const rest = nodes.map((node) => ({
    t: node.translation ?? [0, 0, 0],
    r: node.rotation ?? [0, 0, 0, 1],
    s: node.scale ?? [1, 1, 1],
    m: node.matrix ? new Float32Array(node.matrix) : null,
  }));
  /** Every node's place in the world, with `moved` overriding parts of some. */
  const world = (moved: Map<number, { t?: number[]; r?: number[]; s?: number[] }>): Mat[] => {
    const out: (Mat | null)[] = nodes.map(() => null);
    const of = (i: number): Mat => {
      if (out[i]) return out[i];
      const b = rest[i]!;
      const m = moved.get(i);
      const local = b.m && !m ? b.m : compose(m?.t ?? b.t, m?.r ?? b.r, m?.s ?? b.s);
      out[i] = parent[i]! < 0 ? local : times(of(parent[i]!), local);
      return out[i];
    };
    return nodes.map((_, i) => of(i));
  };

  // The poses: the rest pose where nothing idles, then every animation.
  const animations: Json[] = json.animations ?? [];
  const idle = (a: Json) => /idle/i.test(a.name ?? "");
  const order = [...animations.filter(idle), ...animations.filter((a) => !idle(a))];
  const poses: Mat[][] = [];
  const motions: Motion[] = [];
  if (!order.some(idle)) {
    poses.push(world(new Map()));
    motions.push({ first: 0, frames: 1, seconds: 1, battle: false, name: "Rest" });
  }
  // An animation past the limit would have no pose left to show.
  const room = MAX_POSES - poses.length;
  const sampled = order.slice(0, room).map((a) => {
    const channels = (a.channels as Json[]).flatMap((c) => {
      const s = a.samplers[c.sampler];
      if (c.target.node == null || c.target.path === "weights") return [];
      return [
        {
          node: c.target.node as number,
          path: c.target.path as "translation" | "rotation" | "scale",
          input: read(s.input),
          output: read(s.output),
          how: s.interpolation ?? "LINEAR",
        },
      ];
    });
    const seconds = Math.max(0, ...channels.map((c) => c.input[c.input.length - 1] ?? 0));
    return {
      name: a.name,
      battle: !idle(a),
      channels,
      seconds,
      frames: Math.round(seconds * RATE) + 1,
    };
  });
  // Too long for the limit: all are sampled more coarsely, none is cut short.
  if (sampled.reduce((n, a) => n + a.frames, 0) > room) {
    const rate = (room - sampled.length) / sampled.reduce((n, a) => n + a.seconds, 0);
    for (const a of sampled) a.frames = Math.floor(a.seconds * rate) + 1;
  }
  for (const { name, battle, channels, seconds, frames } of sampled) {
    motions.push({
      first: poses.length,
      frames,
      seconds: Math.max(seconds, 1 / RATE),
      battle,
      name: name ?? `Animation ${motions.length + 1}`,
    });
    for (let f = 0; f < frames; f++) {
      // The last pose is the animation's end, however coarse the steps.
      const time = frames > 1 ? (seconds * f) / (frames - 1) : 0;
      const moved = new Map<number, { t?: number[]; r?: number[]; s?: number[] }>();
      for (const c of channels) {
        const size = c.path === "rotation" ? 4 : 3;
        const cubic = c.how === "CUBICSPLINE";
        const value = (k: number) => {
          const at = (cubic ? k * 3 + 1 : k) * size;
          return Array.from(c.output.subarray(at, at + size));
        };
        let k = 0;
        while (k < c.input.length - 1 && c.input[k + 1]! <= time) k++;
        let v = value(k);
        if (c.how !== "STEP" && k < c.input.length - 1 && time > c.input[k]!) {
          const t = (time - c.input[k]!) / (c.input[k + 1]! - c.input[k]!);
          const next = value(k + 1);
          // The shorter way round for a turn.
          const sign = size === 4 && v.reduce((s, x, i) => s + x * next[i]!, 0) < 0 ? -1 : 1;
          v = v.map((x, i) => x + (next[i]! * sign - x) * Math.min(1, t));
          if (size === 4) {
            const len = Math.hypot(...v) || 1;
            v = v.map((x) => x / len);
          }
        }
        const entry = moved.get(c.node) ?? {};
        entry[c.path === "translation" ? "t" : c.path === "rotation" ? "r" : "s"] = v;
        moved.set(c.node, entry);
      }
      poses.push(world(moved));
    }
  }

  /** The 3×4 matrices of `bones` at every pose, row by row. */
  const matrices = (bones: (pose: Mat[]) => Mat[]): Span => {
    const all = poses.map(bones);
    const out = new Float32Array(all.length * all[0]!.length * 12);
    let o = 0;
    for (const pose of all)
      for (const m of pose)
        for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) out[o++] = m[c * 4 + r]!;
    return put(out);
  };
  const skins = new Map<number, { bones: number; span: Span }>();
  const skinOf = (n: number) => {
    if (!skins.has(n)) {
      const skin = json.skins[n];
      const joints: number[] = skin.joints;
      const inverse = skin.inverseBindMatrices != null ? read(skin.inverseBindMatrices) : null;
      const binds = joints.map((_, j) =>
        inverse ? inverse.slice(j * 16, j * 16 + 16) : identity(),
      );
      skins.set(n, {
        bones: joints.length,
        span: matrices((pose) => joints.map((j, k) => times(pose[j]!, binds[k]!))),
      });
    }
    return skins.get(n)!;
  };

  const parts: PackPart[] = [];
  for (const [n, node] of nodes.entries()) {
    if (node.mesh == null) continue;
    const mesh = json.meshes[node.mesh];
    // A mesh without a skin moves with its node: a skin of one bone.
    const skin =
      node.skin != null ? skinOf(node.skin) : { bones: 1, span: matrices((pose) => [pose[n]!]) };
    for (const primitive of mesh.primitives as Json[]) {
      if ((primitive.mode ?? 4) !== 4) continue;
      const a = primitive.attributes;
      const points = read(a.POSITION);
      const count = points.length / 3;
      const indices =
        primitive.indices != null
          ? Uint32Array.from(read(primitive.indices))
          : Uint32Array.from({ length: count }, (_, i) => i);
      const ids = new Uint16Array(count * 4);
      const weights = new Float32Array(count * 4);
      if (node.skin != null && a.JOINTS_0 != null) {
        ids.set(read(a.JOINTS_0));
        weights.set(read(a.WEIGHTS_0));
      } else for (let v = 0; v < count; v++) weights[v * 4] = 1;
      parts.push({
        // The node's name: what a file calls a sword, its mesh is named after
        // the box it was made from. All of a node's pieces share it.
        name: node.name ?? mesh.name ?? `mesh ${node.mesh}`,
        positions: put(points),
        normals: a.NORMAL != null ? put(read(a.NORMAL)) : null,
        colors: null,
        uv: a.TEXCOORD_0 != null ? put(read(a.TEXCOORD_0)) : null,
        uv2: null,
        uv3: null,
        indices: put(indices),
        skin: { bones: skin.bones, ids: put(ids), weights: put(weights), matrices: skin.span },
        fall: null,
        material: await materialOf(primitive.material),
      });
    }
  }

  const block = new Uint8Array(length);
  let at = 0;
  for (const run of runs) {
    block.set(run, at);
    at += Math.ceil(run.length / 4) * 4;
  }
  const pack: Pack = {
    forms: 1,
    parts,
    emitters: [],
    textures,
    frames: poses.length,
    motions,
    bounds: [
      [0, 0, 0],
      [0, 1, 0],
    ],
    mood: null,
    bytes: (span) => new Uint8Array(block.buffer, span.at, span.len),
  };
  const first = posed(pack, 0, () => true);
  if (first.length) pack.bounds = boxOf(first);
  return pack;
}
