// What a slicer reads: a posed model placed on the print bed (millimetres, z
// up, its front towards -y), an optional base under its feet, a closed solid
// made of it on request, and the files: STL and 3MF.

import type { Vec3 } from "./pack.ts";

/** How the pack's space lands on the bed: a point p goes to
 *  (p.x, -p.z, p.y) × scale + shift. A turn about x: no triangle turns inside
 *  out. */
export type Placing = { scale: number; shift: Vec3 };

/** The box around `points` (x y z, one after the other): its low and its high
 *  corner. Endless and inside out where there is no point. */
export function boxOf(points: Float32Array): [Vec3, Vec3] {
  const low: Vec3 = [Infinity, Infinity, Infinity];
  const high: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let c = 0; c < points.length; c++) {
    const k = c % 3;
    low[k] = Math.min(low[k]!, points[c]!);
    high[k] = Math.max(high[k]!, points[c]!);
  }
  return [low, high];
}

/** Millimetres: how high a base stands. */
export const BASE_HIGH = 3;
/** Millimetres the feet sink into the base, so that the two print as one. */
export const SINK = 0.4;
/** The share of the height, from the bottom, that counts as the feet: the
 *  figure stands centred over them, whatever it holds out. */
const FEET = 0.03;

/** Places `triangles` (pack space) `height` mm tall, their lowest point at
 *  `lift` mm, centred over their feet. */
export function placing(triangles: Float32Array, height: number, lift = 0): Placing {
  let low = Infinity;
  let high = -Infinity;
  for (let c = 1; c < triangles.length; c += 3) {
    low = Math.min(low, triangles[c]!);
    high = Math.max(high, triangles[c]!);
  }
  if (!(high > low)) return { scale: 1, shift: [0, 0, lift] };
  const scale = height / (high - low);
  const feet = [Infinity, Infinity, -Infinity, -Infinity];
  for (let c = 0; c < triangles.length; c += 3) {
    if (triangles[c + 1]! - low > (high - low) * FEET) continue;
    const [x, y] = [triangles[c]!, -triangles[c + 2]!];
    feet[0] = Math.min(feet[0]!, x);
    feet[1] = Math.min(feet[1]!, y);
    feet[2] = Math.max(feet[2]!, x);
    feet[3] = Math.max(feet[3]!, y);
  }
  const middle = [(feet[0]! + feet[2]!) / 2, (feet[1]! + feet[3]!) / 2];
  return { scale, shift: [-middle[0]! * scale, -middle[1]! * scale, lift - low * scale] };
}

/** `triangles` of the pack's space on the bed. */
export function onBed(triangles: Float32Array, at: Placing): Float32Array {
  const out = new Float32Array(triangles.length);
  const { scale, shift } = at;
  for (let c = 0; c < triangles.length; c += 3) {
    out[c] = triangles[c]! * scale + shift[0];
    out[c + 1] = -triangles[c + 2]! * scale + shift[1];
    out[c + 2] = triangles[c + 1]! * scale + shift[2];
  }
  return out;
}

/** A round base `diameter` mm wide and `thick` mm high, its top edge bevelled,
 *  standing on z = 0 around the origin. */
export function base(diameter: number, thick = BASE_HIGH, sides = 96): Float32Array {
  const r = diameter / 2;
  const bevel = Math.min(0.6, thick / 3, r / 4);
  // The outline from the bottom edge up: radius, height.
  const rings: [number, number][] = [
    [r, 0],
    [r, thick - bevel],
    [r - bevel, thick],
  ];
  const at = (ring: number, side: number): number[] => {
    const a = ((side % sides) / sides) * Math.PI * 2;
    const [radius, z] = rings[ring]!;
    return [radius * Math.cos(a), radius * Math.sin(a), z];
  };
  const out: number[] = [];
  for (let s = 0; s < sides; s++) {
    out.push(0, 0, 0, ...at(0, s + 1), ...at(0, s));
    out.push(0, 0, thick, ...at(2, s), ...at(2, s + 1));
    for (let ring = 0; ring < rings.length - 1; ring++) {
      const [a, b, c, d] = [at(ring, s), at(ring, s + 1), at(ring + 1, s + 1), at(ring + 1, s)];
      out.push(...a, ...b, ...c, ...a, ...c, ...d);
    }
  }
  return new Float32Array(out);
}

/** How many cubes the solid may be cut into, at most: the finer the grid, the
 *  more memory (about 9 bytes a cube). */
const MOST_CUBES = 16e6;
/** Millimetres: the finest grid worth cutting. */
const FINEST = 0.05;
const ODD = [0.31, 0.17, 0.23];

/** A closed solid of `triangles` (on the bed, mm) that a slicer cannot
 *  misread: every hole and gap narrower than `wall` closes, every sheet (a
 *  cape, a strand of hair) is at least `wall` thick, and parts that overlap
 *  become one. The price: the whole figure grows by half of `wall`.
 *
 *  The grid of cubes keeps, per corner, the distance to the nearest triangle.
 *  What a flood from outside reaches without coming nearer than `wall / 2` is
 *  air; everything else is solid. The surface between the two is drawn by
 *  surface nets: one point per cube it passes through, one square per edge
 *  it crosses. */
export function printable(triangles: Float32Array, wall: number): Float32Array {
  const r = wall / 2;
  if (!triangles.length) return new Float32Array();
  const [low, high] = boxOf(triangles);
  const tall = high[2] - low[2];
  // Finer than a printer draws is wasted: about what a resin printer's pixel is.
  let step = Math.max(FINEST, Math.min(r / 2, tall / 400));
  const span = (k: number, s: number) => high[k]! - low[k]! + 2 * (r + 3 * s);
  const volume = (s: number) => span(0, s) * span(1, s) * span(2, s);
  // ponytail: one coarser step for the whole figure; an octree would keep the face fine.
  while (volume(step) / step ** 3 > MOST_CUBES) step *= 1.1;
  const pad = r + 3 * step;
  // Off by an odd share of a step, so that no surface lies on the grid's
  // corners: there two cubes would make one point twice.
  const origin = [0, 1, 2].map((k) => low[k]! - pad - step * ODD[k]!);
  const [nx, ny, nz] = [0, 1, 2].map((k) => Math.ceil(span(k, step) / step) + 2) as Vec3;
  const plane = nx * ny;
  const near = new Float32Array(plane * nz).fill(Infinity);

  // The distance, squared, from each corner near a triangle to the nearest one.
  const reach = r + 2 * step;
  for (let t = 0; t < triangles.length; t += 9) {
    const a = triangles.subarray(t, t + 3);
    const b = triangles.subarray(t + 3, t + 6);
    const c = triangles.subarray(t + 6, t + 9);
    const from = [0, 1, 2].map((k) =>
      Math.max(0, Math.floor((Math.min(a[k]!, b[k]!, c[k]!) - reach - origin[k]!) / step)),
    );
    const to = [nx, ny, nz].map((n, k) =>
      Math.min(n - 1, Math.ceil((Math.max(a[k]!, b[k]!, c[k]!) + reach - origin[k]!) / step)),
    );
    for (let z = from[2]!; z <= to[2]!; z++) {
      for (let y = from[1]!; y <= to[1]!; y++) {
        for (let x = from[0]!; x <= to[0]!; x++) {
          const p = [origin[0]! + x * step, origin[1]! + y * step, origin[2]! + z * step] as Vec3;
          const i = x + y * nx + z * plane;
          const d = toTriangle(p, a, b, c);
          if (d < near[i]!) near[i] = d;
        }
      }
    }
  }

  // Air: what the outside reaches without coming within `r`.
  const air = new Uint8Array(near.length);
  const queue = new Int32Array(near.length);
  let tail = 0;
  const reached = (i: number) => {
    if (air[i] || near[i]! <= r * r) return;
    air[i] = 1;
    queue[tail++] = i;
  };
  reached(0);
  for (let head = 0; head < tail; head++) {
    const i = queue[head]!;
    const [x, y, z] = [i % nx, Math.floor(i / nx) % ny, Math.floor(i / plane)];
    if (x > 0) reached(i - 1);
    if (x < nx - 1) reached(i + 1);
    if (y > 0) reached(i - nx);
    if (y < ny - 1) reached(i + nx);
    if (z > 0) reached(i - plane);
    if (z < nz - 1) reached(i + plane);
  }
  // Where four corners of a square are solid and air by turns, four squares
  // of the surface would meet at one edge, and a slicer cannot tell inside
  // from outside there. Such air turns solid, until there is none left.
  const FILLED = 2;
  const open = (i: number) => air[i] === 1;
  const fill = (i: number, u: number, v: number): boolean => {
    const a = open(i);
    if (a !== open(i + u + v) || a === open(i + u) || open(i + u) !== open(i + v)) return false;
    if (a) air[i] = air[i + u + v] = FILLED;
    else air[i + u] = air[i + v] = FILLED;
    return true;
  };
  for (let changed = true; changed;) {
    changed = false;
    for (let i = 0; i < air.length - plane - nx - 1; i++) {
      // Only where solid and air meet; most of the grid is all one.
      if (open(i) && open(i + 1) && open(i + nx) && open(i + plane)) continue;
      if (fill(i, 1, nx) || fill(i, 1, plane) || fill(i, nx, plane)) changed = true;
    }
  }
  // Above 0 in the air, 0 or below in the solid; the surface lies where it is 0.
  // Filled air lies just inside, so the surface passes close by it.
  const level = (i: number) =>
    air[i] === 1
      ? Math.sqrt(near[i]!) - r
      : air[i] === FILLED
        ? -0.01 * step
        : near[i]! <= r * r
          ? Math.sqrt(near[i]!) - r
          : -r;

  // One point per cube the surface passes through: where it crosses the
  // cube's edges, on average.
  const corners = [0, 1, nx, nx + 1, plane, plane + 1, plane + nx, plane + nx + 1];
  const cornerAt = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => [k & 1, (k >> 1) & 1, k >> 2]);
  const edges = [
    [0, 1],
    [2, 3],
    [4, 5],
    [6, 7],
    [0, 2],
    [1, 3],
    [4, 6],
    [5, 7],
    [0, 4],
    [1, 5],
    [2, 6],
    [3, 7],
  ];
  const points = new Map<number, number>();
  const place: number[] = [];
  const pointOf = (x: number, y: number, z: number): number => {
    const cube = x + y * nx + z * plane;
    const known = points.get(cube);
    if (known !== undefined) return known;
    const values = corners.map((o) => level(cube + o));
    const sum = [0, 0, 0];
    let n = 0;
    for (const [p, q] of edges) {
      const [vp, vq] = [values[p!]!, values[q!]!];
      if (vp > 0 === vq > 0) continue;
      const t = Math.min(0.99, Math.max(0.01, vp / (vp - vq)));
      for (let k = 0; k < 3; k++)
        sum[k]! += cornerAt[p!]![k]! + t * (cornerAt[q!]![k]! - cornerAt[p!]![k]!);
      n++;
    }
    const at = place.length / 3;
    place.push(
      origin[0]! + (x + sum[0]! / n) * step,
      origin[1]! + (y + sum[1]! / n) * step,
      origin[2]! + (z + sum[2]! / n) * step,
    );
    points.set(cube, at);
    return at;
  };

  // One square per edge between solid and air, of the four cubes around it,
  // turned to face the air.
  const out: number[] = [];
  const square = (q: number[], out_: boolean) => {
    const [a, b, c, d] = out_ ? q : [q[3]!, q[2]!, q[1]!, q[0]!];
    for (const i of [a, b, c, a, c, d])
      out.push(place[i! * 3]!, place[i! * 3 + 1]!, place[i! * 3 + 2]!);
  };
  for (let z = 1; z < nz - 1; z++) {
    for (let y = 1; y < ny - 1; y++) {
      for (let x = 1; x < nx - 1; x++) {
        const i = x + y * nx + z * plane;
        const solid = air[i] !== 1;
        if (solid !== (air[i + 1] !== 1)) {
          square(
            [
              pointOf(x, y - 1, z - 1),
              pointOf(x, y, z - 1),
              pointOf(x, y, z),
              pointOf(x, y - 1, z),
            ],
            solid,
          );
        }
        if (solid !== (air[i + nx] !== 1)) {
          square(
            [
              pointOf(x - 1, y, z - 1),
              pointOf(x - 1, y, z),
              pointOf(x, y, z),
              pointOf(x, y, z - 1),
            ],
            solid,
          );
        }
        if (solid !== (air[i + plane] !== 1)) {
          square(
            [
              pointOf(x - 1, y - 1, z),
              pointOf(x, y - 1, z),
              pointOf(x, y, z),
              pointOf(x - 1, y, z),
            ],
            solid,
          );
        }
      }
    }
  }
  return new Float32Array(out);
}

/** The distance, squared, from p to the triangle a b c (Ericson, "Real-Time
 *  Collision Detection", 5.1.5). */
function toTriangle(p: Vec3, a: Float32Array, b: Float32Array, c: Float32Array): number {
  const ab = [b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!];
  const ac = [c[0]! - a[0]!, c[1]! - a[1]!, c[2]! - a[2]!];
  const ap = [p[0] - a[0]!, p[1] - a[1]!, p[2] - a[2]!];
  const dot = (u: number[], v: number[]) => u[0]! * v[0]! + u[1]! * v[1]! + u[2]! * v[2]!;
  const to = (q: number[]) => (q[0]! - p[0]) ** 2 + (q[1]! - p[1]) ** 2 + (q[2]! - p[2]) ** 2;
  const along = (v: number, w: number) => [
    a[0]! + ab[0]! * v + ac[0]! * w,
    a[1]! + ab[1]! * v + ac[1]! * w,
    a[2]! + ab[2]! * v + ac[2]! * w,
  ];
  const d1 = dot(ab, ap);
  const d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return to([a[0]!, a[1]!, a[2]!]);
  const bp = [p[0] - b[0]!, p[1] - b[1]!, p[2] - b[2]!];
  const d3 = dot(ab, bp);
  const d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return to([b[0]!, b[1]!, b[2]!]);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return to(along(d1 / (d1 - d3), 0));
  const cp = [p[0] - c[0]!, p[1] - c[1]!, p[2] - c[2]!];
  const d5 = dot(ab, cp);
  const d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return to([c[0]!, c[1]!, c[2]!]);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return to(along(0, d2 / (d2 - d6)));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return to([
      b[0]! + (c[0]! - b[0]!) * w,
      b[1]! + (c[1]! - b[1]!) * w,
      b[2]! + (c[2]! - b[2]!) * w,
    ]);
  }
  const all = 1 / (va + vb + vc);
  return to(along(vb * all, vc * all));
}

/** Binary STL of `triangles` on the bed. */
export function stl(triangles: Float32Array): ArrayBuffer {
  const p = triangles;
  const count = p.length / 9;
  const out = new DataView(new ArrayBuffer(84 + count * 50));
  new Uint8Array(out.buffer).set(new TextEncoder().encode("plaCast"));
  out.setUint32(80, count, true);
  for (let t = 0; t < count; t++) {
    const at = 84 + t * 50;
    const c = t * 9;
    const u = [p[c + 3]! - p[c]!, p[c + 4]! - p[c + 1]!, p[c + 5]! - p[c + 2]!];
    const v = [p[c + 6]! - p[c]!, p[c + 7]! - p[c + 1]!, p[c + 8]! - p[c + 2]!];
    const n = [
      u[1]! * v[2]! - u[2]! * v[1]!,
      u[2]! * v[0]! - u[0]! * v[2]!,
      u[0]! * v[1]! - u[1]! * v[0]!,
    ];
    const len = Math.hypot(n[0]!, n[1]!, n[2]!) || 1;
    for (let k = 0; k < 3; k++) out.setFloat32(at + k * 4, n[k]! / len, true);
    for (let k = 0; k < 9; k++) out.setFloat32(at + 12 + k * 4, p[c + k]!, true);
  }
  return out.buffer;
}

/** A 3MF of named parts on the bed: one object, a part each, in millimetres.
 *  Corners the triangles share are written once. */
export function threeMf(parts: { name: string; triangles: Float32Array }[]): Promise<Uint8Array> {
  const xml = (text: string) => text.replace(/[<>&"]/g, (c) => `&#${c.charCodeAt(0)};`);
  const objects = parts.map(({ name, triangles }, n) => {
    const index = new Map<string, number>();
    const vertices: string[] = [];
    const faces: string[] = [];
    const corner = (c: number) => {
      const [x, y, z] = [triangles[c]!, triangles[c + 1]!, triangles[c + 2]!].map((v) =>
        String(Math.round(v * 1e4) / 1e4),
      );
      const key = `${x} ${y} ${z}`;
      let at = index.get(key);
      if (at === undefined) {
        at = vertices.length;
        index.set(key, at);
        vertices.push(`<vertex x="${x}" y="${y}" z="${z}"/>`);
      }
      return at;
    };
    for (let c = 0; c < triangles.length; c += 9) {
      const [a, b, d] = [corner(c), corner(c + 3), corner(c + 6)];
      if (a !== b && b !== d && a !== d) faces.push(`<triangle v1="${a}" v2="${b}" v3="${d}"/>`);
    }
    return (
      `<object id="${n + 1}" type="model" name="${xml(name)}"><mesh><vertices>` +
      vertices.join("") +
      "</vertices><triangles>" +
      faces.join("") +
      "</triangles></mesh></object>"
    );
  });
  const whole = parts.length + 1;
  const model =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">' +
    `<resources>${objects.join("")}<object id="${whole}" type="model"><components>` +
    parts.map((_, n) => `<component objectid="${n + 1}"/>`).join("") +
    `</components></object></resources><build><item objectid="${whole}"/></build></model>`;
  const types =
    '<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>';
  const rels =
    '<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>';
  const text = new TextEncoder();
  return zip([
    { name: "[Content_Types].xml", data: text.encode(types) },
    { name: "_rels/.rels", data: text.encode(rels) },
    { name: "3D/3dmodel.model", data: text.encode(model) },
  ]);
}

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of data) c = CRC[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** `data` deflated by the platform's own compression: "deflate-raw" as a zip
 *  keeps it, "deflate" as a PNG does. */
export async function deflate(
  data: Uint8Array,
  format: "deflate" | "deflate-raw",
): Promise<Uint8Array> {
  const stream = new Blob([data.slice()]).stream().pipeThrough(new CompressionStream(format));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** `parts` one after the other. */
export function joined(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** A zip of `files`, deflated. */
export async function zip(files: { name: string; data: Uint8Array }[]): Promise<Uint8Array> {
  const text = new TextEncoder();
  const DOS_DAY = 0x21; // 1 January 1980
  const DEFLATED = 8;
  const local: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let at = 0;
  for (const { name, data: plain } of files) {
    const n = text.encode(name);
    const crc = crc32(plain);
    const data = await deflate(plain, "deflate-raw");
    const head = new DataView(new ArrayBuffer(30 + n.length));
    head.setUint32(0, 0x04034b50, true);
    head.setUint16(4, 20, true);
    head.setUint16(8, DEFLATED, true);
    head.setUint16(12, DOS_DAY, true);
    head.setUint32(14, crc, true);
    head.setUint32(18, data.length, true);
    head.setUint32(22, plain.length, true);
    head.setUint16(26, n.length, true);
    new Uint8Array(head.buffer).set(n, 30);
    const entry = new DataView(new ArrayBuffer(46 + n.length));
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(4, 20, true);
    entry.setUint16(6, 20, true);
    entry.setUint16(10, DEFLATED, true);
    entry.setUint16(14, DOS_DAY, true);
    entry.setUint32(16, crc, true);
    entry.setUint32(20, data.length, true);
    entry.setUint32(24, plain.length, true);
    entry.setUint16(28, n.length, true);
    entry.setUint32(42, at, true);
    new Uint8Array(entry.buffer).set(n, 46);
    local.push(new Uint8Array(head.buffer), data);
    central.push(new Uint8Array(entry.buffer));
    at += 30 + n.length + data.length;
  }
  const size = central.reduce((s, c) => s + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, size, true);
  end.setUint32(16, at, true);
  return joined([...local, ...central, new Uint8Array(end.buffer)]);
}
