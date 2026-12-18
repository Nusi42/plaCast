// A model, posed at one frame, as plain points and triangles: what every
// export starts from. The pack is right-handed with y up, as WebGL draws it.

import type { Pack, PackPart, Span } from "./pack.ts";

/** What goes into a print by default: the body, not what burns or glows on
 *  it, nor falling pieces. */
export const isBody = (part: PackPart): boolean => part.material.kind === "body" && !part.fall;

const view = <T>(
  pack: Pack,
  span: Span,
  of: (b: ArrayBuffer, at: number, n: number) => T,
  size: number,
): T => {
  const bytes = pack.bytes(span);
  return of(bytes.buffer, bytes.byteOffset, bytes.byteLength / size);
};
export const floats = (pack: Pack, span: Span) =>
  view(pack, span, (b, at, n) => new Float32Array(b, at, n), 4);
const whole = (pack: Pack, span: Span) =>
  view(pack, span, (b, at, n) => new Uint32Array(b, at, n), 4);

/** One part at one pose: its points and normals moved by its bones. */
export type Posed = {
  part: PackPart;
  points: Float32Array;
  normals: Float32Array | null;
  indices: Uint32Array;
};

/** The kept parts at pose `frame` (0 to `pack.frames - 1`), in the pack's own
 *  space. */
export function posedParts(
  pack: Pack,
  frame: number,
  keep: (part: PackPart) => boolean = isBody,
): Posed[] {
  return pack.parts.filter(keep).map((part) => {
    const at = floats(pack, part.positions);
    const turned = part.normals && floats(pack, part.normals);
    const indices = whole(pack, part.indices);
    if (!part.skin) return { part, points: at, normals: turned, indices };
    const { bones } = part.skin;
    const ids = view(pack, part.skin.ids, (b, s, n) => new Uint16Array(b, s, n), 2);
    const weights = floats(pack, part.skin.weights);
    const matrices = floats(pack, part.skin.matrices);
    const pose = Math.min(Math.max(0, frame), pack.frames - 1) * bones * 12;
    const points = new Float32Array(at.length);
    const normals = turned && new Float32Array(turned.length);
    for (let v = 0; v < at.length / 3; v++) {
      const [x, y, z] = [at[v * 3]!, at[v * 3 + 1]!, at[v * 3 + 2]!];
      for (let i = 0; i < 4; i++) {
        const w = weights[v * 4 + i]!;
        if (w <= 0) continue;
        // One 3×4 matrix, row by row.
        const m = pose + ids[v * 4 + i]! * 12;
        for (let r = 0; r < 3; r++) {
          const row = m + r * 4;
          const [a, b, c] = [matrices[row]!, matrices[row + 1]!, matrices[row + 2]!];
          points[v * 3 + r]! += w * (a * x + b * y + c * z + matrices[row + 3]!);
          if (normals) {
            const [p, q, s] = [turned![v * 3]!, turned![v * 3 + 1]!, turned![v * 3 + 2]!];
            normals[v * 3 + r]! += w * (a * p + b * q + c * s);
          }
        }
      }
      if (normals) {
        const n = normals.subarray(v * 3, v * 3 + 3);
        const len = Math.hypot(n[0]!, n[1]!, n[2]!) || 1;
        for (let k = 0; k < 3; k++) n[k]! /= len;
      }
    }
    return { part, points, normals, indices };
  });
}

/** The triangles of `parts`: nine numbers each, three corners of x y z. */
export function triangles(parts: Posed[]): Float32Array {
  let count = 0;
  for (const p of parts) count += p.indices.length;
  const out = new Float32Array(count * 3);
  let o = 0;
  for (const { points, indices } of parts) {
    for (const i of indices) {
      out[o++] = points[i * 3]!;
      out[o++] = points[i * 3 + 1]!;
      out[o++] = points[i * 3 + 2]!;
    }
  }
  return out;
}

/** The triangles of the kept parts at pose `frame`, in the pack's space. */
export const posed = (pack: Pack, frame: number, keep?: (part: PackPart) => boolean) =>
  triangles(posedParts(pack, frame, keep));
