// Draws one champion, and the scene around them, with WebGL 2. Everything
// comes ready from Rust (`pack.ts`): poses as matrices, pictures in the form
// the graphics card takes. What burns, smokes and glows has a program of its own
// (`effects.ts`), and so have the flight of sparks (`sparks.ts`) and the fall of
// snow (`fall.ts`).

import { EFFECT_MAPS, effectOf, LEAN, type Look, ROWS } from "./effects.ts";
import { playOn, poseAt, START, startWith } from "./idles.ts";
import { chances, CORNER, cross, type Eye, Sparks } from "./sparks.ts";
import { FALL, fallOf } from "./fall.ts";
import type { Emitter, Fall, Mood, Pack, PackEffect, PackPart, Span, Vec3 } from "./pack.ts";

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** Where the eye is. `turn` turns the champion, not the eye: the scenes are
 *  built to be seen from the front only. */
export type View = { turn: number; tilt: number; zoom: number; x: number; y: number };

/** Seen a little from above, as the game does it: the scenes' skies end not
 *  far over the champion's head. */
export const FRONT: View = { turn: 0, tilt: 0.13, zoom: 1, x: 0, y: 0 };

const TILT = { min: -0.15, max: 0.9 };
const ZOOM = { min: 0.6, max: 8 };
/** How far the view can be moved, in heights of the champion. */
const REACH = 0.75;
/** The eye's angle without a scene, and how much of the height is air. */
const ANGLE = 30;
const ROOM = 1.22;

/** A view inside what the eye may do. */
export function boundView(v: View): View {
  return {
    turn: v.turn,
    tilt: clamp(v.tilt, TILT.min, TILT.max),
    zoom: clamp(v.zoom, ZOOM.min, ZOOM.max),
    x: clamp(v.x, -REACH, REACH),
    y: clamp(v.y, -REACH, REACH),
  };
}

/** The light where no scene brings its own. */
const PLAIN: Mood = {
  background: [0, 0, 0],
  ambient: [
    [0.8, 0.82, 0.88],
    [0.55, 0.55, 0.58],
    [0.3, 0.28, 0.26],
  ],
  lights: [{ direction: [-0.45, -0.55, -0.7], color: [0.95, 0.92, 0.86] }],
  lamps: [],
  fog: null,
  angle: null,
};

/** Each kind's number in the fragment shader. An effect has its own one. */
const KINDS = { body: 0, surface: 1, cutout: 2, clear: 3, shade: 4, effect: -1 } as const;
/** The champion as the light sees them: only how far away each point is. */
const DEPTH_ONLY = 5;
/** Dots across the shadow's picture, and how much of the scene's light stays
 *  where the champion stands in it. The scene's own shadows are painted on. */
const SHADOW = { size: 2048, left: 0.45 };
/** The light sees this much more than the champion's box: arms swing out. */
const SWING = 1.25;

/** How many of a scene's lights and lamps are worked out per dot: the first
 *  ones it sends. */
const LIGHTS = 2;
const LAMPS = 6;
/** How much of a flame's light comes and goes. */
const FLICKER = 0.35;

/** How far a flame's light is from its middle now, -1 to 1: several slow and
 *  quick waves at once, each flame's its own. */
const flicker = (time: number, lamp: number) =>
  0.55 * Math.sin(time * 7.3 + lamp * 2.1) * Math.sin(time * 3.1 + lamp) +
  0.45 * Math.sin(time * 12.7 + lamp * 4.3);

/** Where each number of a point goes into the vertex shader. */
const INPUT = {
  position: 0,
  normal: 1,
  color: 2,
  uv: 3,
  uv2: 4,
  bone: 5,
  weight: 6,
  extra: 7,
} as const;

const VERTEX = `#version 300 es
precision highp float;
// A glow lies on the body's own points: both programs must place them alike.
invariant gl_Position;
layout(location=${INPUT.position}) in vec3 position;
layout(location=${INPUT.normal}) in vec3 normal;
layout(location=${INPUT.color}) in vec4 color;
layout(location=${INPUT.uv}) in vec2 uv;
layout(location=${INPUT.uv2}) in vec2 uv2;
layout(location=${INPUT.bone}) in uvec4 bone;
layout(location=${INPUT.weight}) in vec4 weight;
layout(location=${INPUT.extra}) in vec2 extra;
uniform highp sampler2D poses;
uniform bool skinned;
uniform ivec2 frame;
uniform float between;
uniform mat4 view;
uniform vec2 turn;
uniform vec4 place;
uniform vec3 wave;
${FALL}
out vec3 at;
out vec3 facing;
out vec4 tint;
out vec2 where;
out vec2 lit;
out vec2 more;
mat4 pose(int b, int f) {
  return transpose(mat4(
    texelFetch(poses, ivec2(b * 3, f), 0),
    texelFetch(poses, ivec2(b * 3 + 1, f), 0),
    texelFetch(poses, ivec2(b * 3 + 2, f), 0),
    vec4(0, 0, 0, 1)));
}
void main() {
  if (falls) {
    vec2 tile;
    vec3 p = fallen(position, uv2, color.xyz, tint, tile);
    at = p;
    facing = vec3(0, 0, 1);
    where = (uv * place.xy + place.zw + tile) / n[3].xy;
    lit = uv2;
    more = extra;
    gl_Position = view * vec4(p, 1);
    return;
  }
  vec3 n = normal;
  vec3 p = position + n * sin(uv2.x * wave.y + wave.z) * wave.x * color.r;
  if (skinned) {
    mat4 m = mat4(0);
    for (int i = 0; i < 4; i++) {
      if (weight[i] > 0.0) {
        int b = int(bone[i]);
        m += weight[i] * (pose(b, frame.x) * (1.0 - between) + pose(b, frame.y) * between);
      }
    }
    p = (m * vec4(p, 1)).xyz;
    n = mat3(m) * n;
    mat3 r = mat3(turn.x, 0, -turn.y, 0, 1, 0, turn.y, 0, turn.x);
    p = r * p;
    n = r * n;
  }
  at = p;
  facing = n;
  tint = color;
  where = uv * place.xy + place.zw;
  lit = uv2;
  more = extra;
  gl_Position = view * vec4(p, 1);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
in vec3 at;
in vec3 facing;
in vec4 tint;
in vec2 where;
in vec2 lit;
uniform sampler2D map, normalMap, metalMap, lightMap, layer1, layer2, matCap;
uniform highp sampler2DShadow shadow;
uniform mat4 fromLight;
uniform float shadowStep;
uniform bvec4 has;
uniform bvec2 mixed;
uniform int kind;
uniform vec4 color;
uniform vec2 light;
uniform float cutoff;
uniform vec3 eye;
uniform vec3 ambient[3];
uniform vec3 lightTo[${LIGHTS}];
uniform vec3 lightColor[${LIGHTS}];
uniform vec4 lampAt[${LAMPS}];
uniform vec3 lampColor[${LAMPS}];
uniform float lampWave[${LAMPS}];
uniform vec3 glow;
uniform vec3 glowColor[3];
// Whether a body has a sheen; its colour, and what the lit surface is multiplied by under it.
uniform bool capped;
uniform vec4 capColor;
// The eye's tilt, as its cosine and sine: what turns a normal into the eye's.
// A vec2, as the vertex shaders that link with this one declare it
// (viewer/fall.ts): a uniform's type must match across the stages.
uniform vec2 tilt;
// -1 for a mirror's eye, which sees heights upside down; 1 otherwise.
uniform float flip;
uniform vec3 fogColor;
uniform vec2 fogRange;
out vec4 result;
const int BODY = ${KINDS.body}, CUTOUT = ${KINDS.cutout}, CLEAR = ${KINDS.clear}, SHADE = ${KINDS.shade};

// How much of the first light gets here past the champion: 0 to 1.
float reached() {
  // Some scenes' ground comes without normals.
  float size = length(facing);
  vec3 p = size > 0.0 ? at + facing / size * shadowStep * 2.0 : at;
  vec3 s = (fromLight * vec4(p, 1)).xyz * 0.5 + 0.5;
  if (any(lessThan(s.xy, vec2(0))) || any(greaterThan(s.xy, vec2(1)))) return 1.0;
  float sum = 0.0;
  for (int x = -1; x <= 1; x++)
    for (int y = -1; y <= 1; y++)
      sum += texture(shadow, vec3(s.xy + vec2(x, y) * ${1.5 / SHADOW.size}, min(s.z, 1.0)));
  return sum / 9.0;
}

// What is left of a lamp's light here, as the engine lets it fade.
float lampLeft(int i) {
  float far = distance(at, lampAt[i].xyz) / max(lampAt[i].w, 0.001);
  return far < 1.0 ? (1.0 - far * far * far * far) / (1.0 + 25.0 * far * far) : 0.0;
}

// What the surface gives off: its picture's alpha says where, and through
// which of three colours.
vec3 given(float a) {
  if (glow.x <= 0.0) return vec3(0);
  vec3 g = mix(glowColor[0], glowColor[1], clamp(2.0 * a / max(glow.y, 0.001), 0.0, 1.0));
  float top = 1.0 - clamp((2.0 - 2.0 * a) / max(glow.z, 0.001), 0.0, 1.0);
  return clamp(a * glow.x * mix(g, glowColor[2], top), 0.0, 1.0);
}

// What a light towards l makes of a surface that faces n, seen from v.
vec3 litBy(vec3 l, vec3 n, vec3 v, vec3 base, vec3 shine, float metal, float power) {
  float d = max(0.0, dot(n, l));
  if (d == 0.0) return vec3(0);
  float s = (power + 2.0) / 8.0 * pow(max(0.0, dot(n, normalize(l + v))), power);
  return d * (base * (1.0 - 0.75 * metal) + shine * min(s, 6.0));
}

${LEAN}
// The normal the body was lit with.
vec3 shaded;
vec3 body(vec3 c) {
  vec3 n = normalize(facing);
  vec3 v = normalize(eye - at);
  if (dot(n, v) < 0.0 && !gl_FrontFacing) n = -n;
  if (has.y) n = leaned(n, dent(texture(normalMap, where)), where);
  shaded = n;
  vec3 m = has.z ? texture(metalMap, where).rgb : vec3(0.0, 1.0, 0.3);
  // Red metal, green ambient shade, blue smooth.
  vec3 base = pow(c, vec3(2.2));
  vec3 around = n.y > 0.0 ? mix(ambient[1], ambient[0], n.y) : mix(ambient[1], ambient[2], -n.y);
  vec3 shine = mix(vec3(0.04), base, m.r);
  vec3 sum = around * m.g * (base * (1.0 - 0.6 * m.r) + shine * 0.35);
  float rough = clamp(1.0 - m.b, 0.25, 1.0);
  float power = 2.0 / (rough * rough * rough * rough + 0.02);
  for (int i = 0; i < ${LIGHTS}; i++) {
    float left = i == 0 ? reached() : 1.0;
    sum += lightColor[i] * 1.6 * left * litBy(-lightTo[i], n, v, base, shine, m.r, power);
  }
  for (int i = 0; i < ${LAMPS}; i++) {
    float left = lampLeft(i);
    if (left <= 0.0) continue;
    vec3 l = normalize(lampAt[i].xyz - at);
    sum += lampColor[i] * (1.0 + lampWave[i]) * left * litBy(l, n, v, base, shine, m.r, power);
  }
  // A thin light from behind lifts them off the background.
  sum += around * base * 0.8 * pow(1.0 - max(0.0, dot(n, v)), 3.0);
  return pow(sum / (1.0 + sum * 0.2), vec3(1.0 / 2.2));
}

void main() {
  // A body leaves out what its metal picture's alpha puts below the cutoff,
  // in its shadow too (that pass leaves the cutoff 0 for any other kind).
  if ((kind == BODY || kind == ${DEPTH_ONLY}) && has.z && texture(metalMap, where).a < cutoff)
    discard;
  if (kind == ${DEPTH_ONLY}) return;
  vec4 c = has.x ? texture(map, where) : vec4(1);
  if (kind == BODY) {
    vec3 lit = body(c.rgb * color.rgb);
    if (capped) {
      // The eye looks down by its tilt; the sheen's picture is placed by
      // where the normal points as the eye sees it.
      vec2 seen = vec2(shaded.x, tilt.x * flip * shaded.y - tilt.y * shaded.z);
      lit = lit * capColor.a + texture(matCap, seen * 0.5 + 0.5).r * capColor.rgb;
    }
    result = vec4(lit + given(c.a), 1);
    return;
  }
  if (kind == SHADE) {
    vec4 s = c * color * tint;
    result = vec4(s.rgb * s.a, s.a);
    return;
  }
  if (mixed.x || mixed.y) {
    vec3 part = tint.rgb * vec3(1, mixed.x, mixed.y);
    vec3 sum = c.rgb * part.r;
    if (mixed.x) sum += texture(layer1, where).rgb * part.g;
    if (mixed.y) sum += texture(layer2, where).rgb * part.b;
    c.rgb = sum / max(part.r + part.g + part.b, 0.001);
  }
  if (kind == CUTOUT && c.a < cutoff) discard;
  c *= color;
  if (has.w) c.rgb *= light.y + texture(lightMap, lit).rgb * (light.x - light.y);
  c.rgb *= mix(${SHADOW.left}, 1.0, reached());
  // A flame's light is painted on; only its flicker is added.
  for (int i = 0; i < ${LAMPS}; i++)
    if (lampWave[i] != 0.0) c.rgb *= 1.0 + lampWave[i] * 1.5 * lampLeft(i);
  if (fogRange.y > fogRange.x) {
    float far = clamp((distance(eye, at) - fogRange.x) / (fogRange.y - fogRange.x), 0.0, 1.0);
    c.rgb = mix(c.rgb, fogColor, far);
  }
  float a = kind == CLEAR ? c.a * tint.a : 1.0;
  result = vec4(c.rgb * a, a);
}`;

const MAPS = ["map", "normalMap", "metalMap", "lightMap", "layer1", "layer2", "matCap"] as const;
/** Every picture the shaders read, each at the unit of its place here. */
const UNITS = [...MAPS, "poses", "shadow"] as const;
const EFFECT_UNITS = [...EFFECT_MAPS, "poses", "mirror"] as const;

/** What hides nothing that stands behind it is drawn after the rest. */
const SEE_THROUGH: PackPart["material"]["kind"][] = ["clear", "shade", "effect"];

/** Where the eye is, how far it looks down, and what it makes of a point. */
type Eyed = { from: Vec3; tilt: number; view: number[]; mirror?: boolean };

/** How much smaller than the view the picture under the ice is, each way, and
 *  how near to the ice the eye may come for one. */
const MIRROR = { share: 2, near: 0.05 };

/** The eye as a flat mirror at height `at` shows it. Nothing under the mirror
 *  is seen: it becomes the plane where the picture starts. */
export function mirrored({ from, tilt, view }: Eyed, at: number): Eyed {
  const over = multiply(view, [1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1, 0, 0, 2 * at, 0, 1]);
  // How deep a point lies: its height over the mirror, against how far it is.
  // The share keeps the top of the picture in front of its end.
  const share = 1.2;
  const plane = [0, share, 0, -share * at];
  const deep = over.map((v, i) => (i % 4 === 2 ? plane[i >> 2]! - over[i + 1]! : v));
  return { from: [from[0], 2 * at - from[1], from[2]], tilt: -tilt, view: deep, mirror: true };
}

/** A program, and where its numbers go. */
type Program = {
  program: WebGLProgram;
  at: (name: string) => WebGLUniformLocation | null;
};

function link(gl: WebGL2RenderingContext, fragment: string, pictures: readonly string[]): Program {
  const program = gl.createProgram();
  for (const [type, text] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, text);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    // It goes with the program.
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost())
    throw new Error(gl.getProgramInfoLog(program) ?? "the shader does not link");
  const places = new Map<string, WebGLUniformLocation | null>();
  const at = (name: string) => {
    if (!places.has(name)) places.set(name, gl.getUniformLocation(program, name));
    return places.get(name)!;
  };
  gl.useProgram(program);
  for (const [unit, name] of pictures.entries()) gl.uniform1i(at(name), unit);
  return { program, at };
}

/** How far a burning surface swells now: strength, and the wave along it. */
function waveOf(e: PackEffect, time: number): Vec3 {
  if (e.look !== "burn") return [0, 0, 0];
  const [speed, length, strength] = e.numbers[9]!;
  const [size, , from] = e.numbers[0]!;
  const round = 2 * Math.PI * length;
  return [strength, size * round, (from - ((time * speed) % 1)) * round];
}

/** What sparks or smokes: its pieces, and the corners they are drawn with. */
type Source = {
  of: Emitter;
  places: Float32Array;
  sparks: Sparks;
  shape: WebGLVertexArrayObject;
  corners: WebGLBuffer;
  maps: (WebGLTexture | null)[];
};

type Piece = {
  of: PackPart;
  shape: WebGLVertexArrayObject;
  count: number;
  poses: WebGLTexture | null;
  maps: (WebGLTexture | null)[];
};

/** One pack on the graphics card. */
type Loaded = {
  pack: Pack;
  solid: Piece[];
  /** Each covers those before it: the game's own draw order. */
  clear: (Piece | Source)[];
  sources: Source[];
  /** How high its ice lies. */
  ice: number | null;
  /** The pack's pictures as the graphics card holds them. */
  textures: (WebGLTexture | null)[];
  free: () => void;
};

/** A run of the pack's block as numbers. */
function floats(pack: Pack, span: Span): Float32Array<ArrayBuffer> {
  const { buffer, byteOffset, byteLength } = pack.bytes(span);
  return new Float32Array(buffer, byteOffset, byteLength / Float32Array.BYTES_PER_ELEMENT);
}

/** Column by column, as WebGL reads it. */
function multiply(a: number[], b: number[]): number[] {
  return Array.from({ length: 16 }, (_, i) => {
    const row = i % 4;
    const col = i - row;
    return [0, 1, 2, 3].reduce((sum, k) => sum + a[k * 4 + row]! * b[col + k]!, 0);
  });
}

export class Stage {
  private readonly gl: WebGL2RenderingContext;
  private readonly body: Program;
  /** A look's program is made when the first part needs it. Null for one this
   *  graphics card does not take. */
  private readonly effects = new Map<Look, Program | null>();
  /** What an effect without a picture reads: plain white. */
  private readonly white: WebGLTexture;
  private model: Loaded | null = null;
  private scene: Loaded | null = null;
  view: Readonly<View> = FRONT;
  /** One pose of the model (0 to `frames - 1`) shown still, or null to let
   *  its motions play. */
  held: number | null = null;
  /** Parts of the model left out of the picture. */
  private readonly hidden = new Set<PackPart>();
  /** Seconds the stage has run for. */
  private time = 0;
  private playing = START;
  /** What the canvas shows: `draw` has nothing to do while it is still that. */
  private shown: unknown[] = [];

  private readonly shadow: { map: WebGLTexture; into: WebGLFramebuffer };
  /** The picture under the ice: made with the first one, as large as the view
   *  asks for now. */
  private mirror: {
    map: WebGLTexture;
    depth: WebGLRenderbuffer;
    into: WebGLFramebuffer;
    size: [number, number];
  } | null = null;
  private readonly canvas: HTMLCanvasElement;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const gl = canvas.getContext("webgl2", { antialias: true, premultipliedAlpha: true });
    if (!gl) throw new Error("no WebGL 2");
    this.gl = gl;
    this.body = link(gl, FRAGMENT, UNITS);
    this.white = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.white);
    const dot = new Uint8Array([255, 255, 255, 255]);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, dot);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    this.shadow = this.shadowMap();
  }

  private uniform(name: string): WebGLUniformLocation | null {
    return this.body.at(name);
  }

  private shadowMap(): { map: WebGLTexture; into: WebGLFramebuffer } {
    const { gl } = this;
    const map = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, map);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, SHADOW.size, SHADOW.size);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const into = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, into);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, map, 0);
    gl.drawBuffers([gl.NONE]);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { map, into };
  }

  /** The two poses shown now, and how far between them. */
  private poseOf(pack: Pack): { from: number; to: number; between: number } {
    if (this.held == null || pack !== this.model?.pack) return poseAt(pack.motions, this.playing);
    const pose = Math.min(Math.max(0, this.held), pack.frames - 1);
    return { from: pose, to: pose, between: 0 };
  }

  /** Lets the standing pose run on by `seconds`. */
  run(seconds: number): void {
    this.time += seconds;
    this.playing = playOn(this.model?.pack.motions ?? [], this.playing, seconds);
    for (const loaded of [this.model, this.scene])
      for (const s of loaded?.sources ?? []) s.sparks.run(seconds, this.placeOf(loaded!, s));
  }

  /** Plays one of the model's moves of a fight over and over (by its place in
   *  `motions`), or with null only the idles. */
  play(move: number | null): void {
    this.playing = startWith(move);
  }

  /** Leaves a part of the model out of the picture, or shows it again. */
  hide(part: PackPart, hidden: boolean): void {
    if (hidden) this.hidden.add(part);
    else this.hidden.delete(part);
    this.shown = [];
  }

  isHidden(part: PackPart): boolean {
    return this.hidden.has(part);
  }

  setModel(pack: Pack | null): void {
    this.hidden.clear();
    this.model?.free();
    this.model = pack && this.load(pack);
    this.playing = START;
  }

  setScene(pack: Pack | null): void {
    this.scene?.free();
    this.scene = pack && this.load(pack);
  }

  /** Lets go of the graphics card's memory; the stage is done after it. The
   *  context itself goes with the canvas: losing it here would break the
   *  second mount React makes of one canvas in development. */
  dispose(): void {
    this.setModel(null);
    this.setScene(null);
    this.gl.deleteFramebuffer(this.shadow.into);
    this.gl.deleteTexture(this.shadow.map);
    this.freeMirror();
    this.gl.deleteTexture(this.white);
    this.gl.deleteProgram(this.body.program);
    for (const made of this.effects.values()) if (made) this.gl.deleteProgram(made.program);
    this.effects.clear();
  }

  /** Where a source stands now: its matrix between the two poses shown. */
  private placeOf({ pack }: Loaded, { places }: Source): number[] {
    const { from, to, between } = this.poseOf(pack);
    return Array.from(
      { length: 12 },
      (_, i) => places[from * 12 + i]! * (1 - between) + places[to * 12 + i]! * between,
    );
  }

  private source(pack: Pack, of: Emitter, maps: Source["maps"]): Source {
    const { gl } = this;
    const shape = gl.createVertexArray();
    const corners = gl.createBuffer();
    gl.bindVertexArray(shape);
    gl.bindBuffer(gl.ARRAY_BUFFER, corners);
    const one = Float32Array.BYTES_PER_ELEMENT;
    // The picture's place stands in for the second one, as with a mesh.
    for (const [where, size, at] of [
      [INPUT.position, 3, 0],
      [INPUT.color, 4, 3],
      [INPUT.uv, 2, 7],
      [INPUT.uv2, 2, 7],
      [INPUT.extra, 2, 9],
      [INPUT.normal, 3, 11],
    ] as const) {
      gl.enableVertexAttribArray(where);
      gl.vertexAttribPointer(where, size, gl.FLOAT, false, CORNER * one, at * one);
    }
    gl.bindVertexArray(null);
    const places = floats(pack, of.places);
    const read = (span: Span | null | undefined) => (span ? floats(pack, span) : null);
    const held = { mesh: read(of.mesh), points: read(of.shape?.points) };
    const sparks = new Sparks(of, places.subarray(0, 12), held, chances(of.places.at));
    return { of, places, sparks, shape, corners, maps };
  }

  private load(pack: Pack): Loaded {
    const { gl } = this;
    const buffers: WebGLBuffer[] = [];
    const textures = pack.textures.map((_, i) => this.texture(pack, i));
    const poses = new Map<number, WebGLTexture>();
    const attribute = (where: number, size: number, data: Uint8Array | null, whole = false) => {
      if (!data) return;
      const buffer = gl.createBuffer();
      buffers.push(buffer);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(where);
      if (whole) gl.vertexAttribIPointer(where, size, gl.UNSIGNED_SHORT, 0, 0);
      else gl.vertexAttribPointer(where, size, gl.FLOAT, false, 0, 0);
    };
    const map = (at: number | null) => (at == null ? null : (textures[at] ?? null));
    const sources = pack.emitters.map((of) =>
      this.source(pack, of, (of.material.effect?.maps ?? []).map(map)),
    );
    const parts = pack.parts.map((of): Piece => {
      const shape = gl.createVertexArray();
      gl.bindVertexArray(shape);
      attribute(INPUT.position, 3, pack.bytes(of.positions));
      attribute(INPUT.normal, 3, of.normals && pack.bytes(of.normals));
      attribute(INPUT.color, 4, of.colors && pack.bytes(of.colors));
      attribute(INPUT.uv, 2, of.uv && pack.bytes(of.uv));
      // The engine hands an effect its first set again where there is no second.
      const uv2 = of.uv2 ?? (of.material.effect && of.uv);
      attribute(INPUT.uv2, 2, uv2 && pack.bytes(uv2));
      attribute(INPUT.extra, 2, of.uv3 && pack.bytes(of.uv3));
      if (of.skin) {
        attribute(INPUT.bone, 4, pack.bytes(of.skin.ids), true);
        attribute(INPUT.weight, 4, pack.bytes(of.skin.weights));
        // The parts of one mesh share their matrices.
        if (!poses.has(of.skin.matrices.at)) poses.set(of.skin.matrices.at, this.poses(pack, of));
      }
      const indices = gl.createBuffer();
      buffers.push(indices);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, pack.bytes(of.indices), gl.STATIC_DRAW);
      gl.bindVertexArray(null);
      const m = of.material;
      return {
        of,
        shape,
        count: of.indices.len / 4,
        poses: of.skin && poses.get(of.skin.matrices.at)!,
        maps: (
          m.effect?.maps ?? [
            m.map,
            m.normalMap,
            m.metalMap,
            m.lightMap,
            ...m.layers,
            m.matCap?.map ?? null,
          ]
        ).map(map),
      };
    });
    const through = (p: Piece) => SEE_THROUGH.includes(p.of.material.kind);
    const clear = [...parts.filter(through), ...sources];
    clear.sort((a, b) => a.of.material.order - b.of.material.order);
    const ice = pack.parts.find((p) => p.material.effect?.look === "ice");
    return {
      pack,
      ice: ice ? floats(pack, ice.positions)[1]! : null,
      solid: parts.filter((p) => !through(p)),
      clear,
      sources,
      textures,
      free: () => {
        for (const s of sources) {
          gl.deleteVertexArray(s.shape);
          gl.deleteBuffer(s.corners);
        }
        for (const p of parts) gl.deleteVertexArray(p.shape);
        for (const b of buffers) gl.deleteBuffer(b);
        for (const t of [...textures, ...poses.values()]) gl.deleteTexture(t);
      },
    };
  }

  /** A part's matrices as a picture: a row per pose, three dots per bone. */
  private poses(pack: Pack, part: PackPart): WebGLTexture {
    const { gl } = this;
    const { bones, matrices } = part.skin!;
    const numbers = floats(pack, matrices);
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    const [width, height] = [bones * 3, pack.frames];
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, width, height, 0, gl.RGBA, gl.FLOAT, numbers);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    return texture;
  }

  /** Picture `index` of the model, read back from the graphics card, which
   *  takes the game's packed formats: four bytes a pixel, its first row first
   *  (the picture's v = 0). Null where the card lacks the format. */
  texturePixels(index: number): { width: number; height: number; data: Uint8Array } | null {
    const { gl } = this;
    const map = this.model?.textures[index];
    const t = this.model?.pack.textures[index];
    if (!map || !t) return null;
    const program = gl.createProgram();
    const shader = (kind: number, text: string) => {
      const made = gl.createShader(kind)!;
      gl.shaderSource(made, `#version 300 es\nprecision highp float;\n${text}`);
      gl.compileShader(made);
      gl.attachShader(program, made);
      return made;
    };
    const parts = [
      shader(
        gl.VERTEX_SHADER,
        "void main() { gl_Position = vec4(gl_VertexID == 1 ? 3 : -1, gl_VertexID == 2 ? 3 : -1, 0, 1); }",
      ),
      shader(
        gl.FRAGMENT_SHADER,
        "uniform sampler2D map; out vec4 result; void main() { result = texelFetch(map, ivec2(gl_FragCoord.xy), 0); }",
      ),
    ];
    gl.linkProgram(program);
    const into = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, into);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, t.width, t.height);
    const frame = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, into, 0);
    gl.viewport(0, 0, t.width, t.height);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.useProgram(program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, map);
    gl.uniform1i(gl.getUniformLocation(program, "map"), 0);
    gl.bindVertexArray(null);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const data = new Uint8Array(t.width * t.height * 4);
    gl.readPixels(0, 0, t.width, t.height, gl.RGBA, gl.UNSIGNED_BYTE, data);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(frame);
    gl.deleteTexture(into);
    for (const made of parts) gl.deleteShader(made);
    // Between frames the body's program is the one in use: a frame sets its
    // light before it switches. Left on this one, every later frame would
    // paint the picture into the view.
    gl.useProgram(this.body.program);
    gl.deleteProgram(program);
    // The next draw sets up everything else it needs again.
    this.shown = [];
    return { width: t.width, height: t.height, data };
  }

  /** Null where this graphics card lacks the format: the part is then drawn
   *  in its plain colour. */
  private texture(pack: Pack, index: number): WebGLTexture | null {
    const { gl } = this;
    const t = pack.textures[index]!;
    const s3tc = gl.getExtension("WEBGL_compressed_texture_s3tc");
    const bptc = gl.getExtension("EXT_texture_compression_bptc");
    const packed = {
      dxt1: s3tc?.COMPRESSED_RGBA_S3TC_DXT1_EXT,
      dxt5: s3tc?.COMPRESSED_RGBA_S3TC_DXT5_EXT,
      bc7: bptc?.COMPRESSED_RGBA_BPTC_UNORM_EXT,
      rgb: null,
      rgba: null,
    }[t.format];
    if (packed === undefined) return null;
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    for (const [level, span] of t.levels.entries()) {
      const width = Math.max(1, t.width >> level);
      const height = Math.max(1, t.height >> level);
      const bytes = pack.bytes(span);
      if (packed != null) {
        gl.compressedTexImage2D(gl.TEXTURE_2D, level, packed, width, height, 0, bytes);
      } else {
        const order = t.format === "rgb" ? gl.RGB : gl.RGBA;
        const kind = gl.UNSIGNED_BYTE;
        gl.texImage2D(gl.TEXTURE_2D, level, order, width, height, 0, order, kind, bytes);
      }
    }
    if (packed == null && t.levels.length === 1) gl.generateMipmap(gl.TEXTURE_2D);
    else gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, t.levels.length - 1);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    const wrap = t.repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    const sharp = gl.getExtension("EXT_texture_filter_anisotropic");
    if (sharp) gl.texParameteri(gl.TEXTURE_2D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, 8);
    return texture;
  }

  private get bounds(): Pack["bounds"] {
    return (
      this.model?.pack.bounds ?? [
        [0, 0, 0],
        [0, 1, 0],
      ]
    );
  }

  /** How tall the champion is drawn, for a drag to move them by as much. */
  private get height(): number {
    const [low, high] = this.bounds;
    // Wide ones (wings, a mount) count by their width too.
    return Math.max(high[1] - low[1], (high[0] - low[0]) * 0.8, 0.1);
  }

  private eye(aspect: number): Eyed & { perHeight: number } {
    const { view: v, height } = this;
    const [low, high] = this.bounds;
    const angle = this.scene?.pack.mood?.angle ?? ANGLE;
    const half = Math.tan((angle * Math.PI) / 360);
    // Room for the height with air around it, and for the farthest reach as
    // the model turns, edge to edge: an animal is longer than it is tall.
    const reach = 2 * Math.max(...[low, high].flatMap((p) => [Math.abs(p[0]), Math.abs(p[2])]));
    const fit = Math.max((height * ROOM) / Math.min(1, aspect * 1.25), reach / aspect);
    const away = fit / 2 / half / v.zoom;
    const middle = (low[1] + high[1]) / 2;
    const [sin, cos] = [Math.sin(v.tilt), Math.cos(v.tilt)];
    const target: Vec3 = [-v.x * height, middle - v.y * height * cos, 0];
    const from: Vec3 = [target[0], target[1] + sin * away, cos * away];
    const turned = [1, 0, 0, 0, 0, cos, sin, 0, 0, -sin, cos, 0, 0, 0, 0, 1];
    const moved = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -from[0], -from[1], -from[2], 1];
    const [near, far] = [Math.max(0.02, away * 0.05), 2500];
    const f = 1 / half;
    const lens = [
      f / aspect,
      0,
      0,
      0,
      0,
      f,
      0,
      0,
      0,
      0,
      (far + near) / (near - far),
      -1,
      0,
      0,
      (2 * far * near) / (near - far),
      0,
    ];
    return {
      from,
      tilt: v.tilt,
      view: multiply(lens, multiply(turned, moved)),
      perHeight: (2 * half * away) / height,
    };
  }

  /** How the light that shines along `to` sees the champion, however they are
   *  turned; `step` is the size of one dot of that picture. */
  private fromLight(to: Vec3): { view: number[]; step: number } {
    const [low, high] = this.bounds;
    const wide = Math.max(...[low, high].flatMap((p) => [Math.abs(p[0]), Math.abs(p[2])]));
    const reach = Math.hypot(wide, wide, (high[1] - low[1]) / 2) * SWING || 1;
    const middle = (low[1] + high[1]) / 2;
    const flat = Math.hypot(to[0], to[2]);
    // Straight down has no side of its own; any will do.
    const side: Vec3 = flat > 1e-4 ? [-to[2] / flat, 0, to[0] / flat] : [1, 0, 0];
    const rows = [side, cross(side, to), to];
    const view = [0, 1, 2].flatMap((axis) => [...rows.map((r) => r[axis]! / reach), 0]);
    return {
      view: [...view, ...rows.map((r) => (-r[1] * middle) / reach), 1],
      step: (2 * reach) / SHADOW.size,
    };
  }

  /** How far a drag over the whole height of the picture moves the view. */
  get dragScale(): number {
    return this.eye(this.canvas.width / Math.max(1, this.canvas.height)).perHeight;
  }

  /** Draws what there is to see, if any of it changed since the last time. */
  draw(): void {
    const { gl, canvas } = this;
    // A canvas that is not on the page (`picture.ts`) keeps the size it has.
    const size = (shown: number, has: number) =>
      canvas.isConnected ? Math.max(1, Math.round(shown * devicePixelRatio)) : has;
    const width = size(canvas.clientWidth, canvas.width);
    const height = size(canvas.clientHeight, canvas.height);
    const now = [
      this.model,
      this.scene,
      this.view,
      this.time,
      this.playing,
      this.held,
      width,
      height,
    ];
    if (now.every((v, i) => v === this.shown[i])) return;
    this.shown = now;
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const scene = this.scene?.pack.mood;
    const mood = scene ?? PLAIN;
    // For both: the champion's shadow turns with them.
    gl.uniform2f(this.uniform("turn"), Math.cos(this.view.turn), Math.sin(this.view.turn));
    if (this.model) this.drawShadow(this.model, mood.lights[0]?.direction ?? [0, -1, 0]);
    const eye = this.eye(width / height);
    const ice = this.scene?.ice;
    if (ice != null && this.model && eye.from[1] > ice + MIRROR.near)
      this.drawMirror(mirrored(eye, ice), mood, width, height);
    // An old picture would show a champion who stands otherwise by now.
    else this.freeMirror();
    gl.viewport(0, 0, width, height);
    this.paint(eye, mood, true);
  }

  private freeMirror(): void {
    if (!this.mirror) return;
    this.gl.deleteFramebuffer(this.mirror.into);
    this.gl.deleteRenderbuffer(this.mirror.depth);
    this.gl.deleteTexture(this.mirror.map);
    this.mirror = null;
  }

  /** Draws what the ice shows into a picture of its own. */
  private drawMirror(eye: Eyed, mood: Mood, width: number, height: number): void {
    const { gl } = this;
    const size: [number, number] = [
      Math.ceil(width / MIRROR.share),
      Math.ceil(height / MIRROR.share),
    ];
    if (this.mirror?.size.join() !== size.join()) {
      this.freeMirror();
      const map = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, map);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, ...size);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      const depth = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, ...size);
      const into = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, into);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, map, 0);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
      this.mirror = { map, depth, into, size };
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.mirror.into);
    gl.viewport(0, 0, ...size);
    // A mirror turns every triangle around.
    gl.frontFace(gl.CW);
    this.paint(eye, mood, false);
    gl.frontFace(gl.CCW);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /** Draws the model and the scene as `eye` sees them; the ice only where its
   *  picture is not being drawn itself. */
  private paint(eye: Eyed, mood: Mood, ice: boolean): void {
    const { gl } = this;
    gl.clearColor(...mood.background, this.scene ? 1 : 0);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (!this.model) return;
    gl.enable(gl.DEPTH_TEST);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const { from, view } = eye;
    gl.uniformMatrix4fv(this.uniform("view"), false, view);
    gl.uniform3fv(this.uniform("eye"), from);
    gl.uniform2f(this.uniform("tilt"), Math.cos(eye.tilt), Math.sin(eye.tilt));
    gl.uniform1f(this.uniform("flip"), eye.mirror ? -1 : 1);
    gl.uniform3fv(this.uniform("ambient"), mood.ambient.flat());
    const lights = Array.from({ length: LIGHTS }, (_, i) => mood.lights[i]);
    gl.uniform3fv(
      this.uniform("lightTo"),
      lights.flatMap((l) => l?.direction ?? [0, -1, 0]),
    );
    gl.uniform3fv(
      this.uniform("lightColor"),
      lights.flatMap((l) => l?.color ?? [0, 0, 0]),
    );
    const lamps = Array.from({ length: LAMPS }, (_, i) => mood.lamps[i]);
    gl.uniform4fv(
      this.uniform("lampAt"),
      lamps.flatMap((l) => (l ? [...l.at, l.range] : [0, 0, 0, 0])),
    );
    gl.uniform3fv(
      this.uniform("lampColor"),
      lamps.flatMap((l) => l?.color ?? [0, 0, 0]),
    );
    gl.uniform1fv(
      this.uniform("lampWave"),
      lamps.map((l, i) => (l?.fire ? FLICKER * flicker(this.time, i) : 0)),
    );
    gl.uniform3fv(this.uniform("fogColor"), mood.fog?.color ?? [0, 0, 0]);
    // The champion first: what they cover of the scene is never worked out.
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    this.drawParts(this.model, this.model.solid, null);
    if (this.scene) this.drawParts(this.scene, this.scene.solid, mood);
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    if (this.scene) this.drawClear(this.scene, mood, eye, 0, ice);
    this.drawClear(this.model, null, eye, this.view.turn, ice);
    gl.bindVertexArray(null);
  }

  private drawShadow(model: Loaded, to: Vec3): void {
    const { gl } = this;
    const { view, step } = this.fromLight(to);
    gl.uniformMatrix4fv(this.uniform("fromLight"), false, view);
    gl.uniform1f(this.uniform("shadowStep"), step);
    gl.uniformMatrix4fv(this.uniform("view"), false, view);
    // It may not be read while it is drawn.
    const bind = (map: WebGLTexture | null) => {
      gl.activeTexture(gl.TEXTURE0 + UNITS.indexOf("shadow"));
      gl.bindTexture(gl.TEXTURE_2D, map);
    };
    bind(null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadow.into);
    gl.viewport(0, 0, SHADOW.size, SHADOW.size);
    gl.depthMask(true);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(2, 4);
    gl.disable(gl.BLEND);
    this.drawParts(model, model.solid, null, DEPTH_ONLY);
    gl.disable(gl.POLYGON_OFFSET_FILL);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    bind(this.shadow.map);
  }

  /** Draws what is see-through, changing the program as the order asks.
   *  `turn` is how far it is turned: a scene never is. */
  private drawClear(
    loaded: Loaded,
    mood: Mood | null,
    eye: Eyed,
    turn: number,
    ice: boolean,
  ): void {
    const burns = (p: Piece | Source | undefined) => p?.of.material.effect != null;
    let from = 0;
    loaded.clear.forEach((p, i) => {
      if (burns(p) === burns(loaded.clear[i + 1]) && i + 1 < loaded.clear.length) return;
      const run = loaded.clear.slice(from, i + 1);
      from = i + 1;
      if (burns(p)) this.drawEffects(loaded, run, eye, turn, ice);
      else this.drawParts(loaded, run as Piece[], mood);
    });
  }

  private effect(look: Look): Program | null {
    const { gl } = this;
    let made = this.effects.get(look);
    if (made === undefined) {
      try {
        made = link(gl, effectOf(look), EFFECT_UNITS);
        gl.uniform4f(made.at("place"), 1, 1, 0, 0);
      } catch (e) {
        // One effect less, not a picture that stands still.
        console.warn(`[3D model] ${look} is not drawn:`, e);
        made = null;
      }
      this.effects.set(look, made);
    }
    return made;
  }

  /** Draws what burns, smokes and glows. */
  private drawEffects(
    loaded: Loaded,
    run: (Piece | Source)[],
    eye: Eyed,
    turn: number,
    ice: boolean,
  ): void {
    const { gl } = this;
    const { tilt } = eye;
    // What lies right on the body shows, as in the game.
    gl.depthFunc(gl.LEQUAL);
    for (const p of run) {
      if ("sparks" in p && p.sparks.count === 0) continue;
      const effect = p.of.material.effect!;
      if (effect.look === "ice" && !ice) continue;
      const made = this.effect(effect.look);
      if (!made) continue;
      const { program, at } = made;
      gl.useProgram(program);
      gl.uniform2f(at("turn"), Math.cos(turn), Math.sin(turn));
      gl.uniform2f(at("tilt"), Math.cos(tilt), Math.sin(tilt));
      gl.uniformMatrix4fv(at("view"), false, eye.view);
      gl.uniform3fv(at("eye"), eye.from);
      gl.uniform1f(at("time"), this.time);
      this.setPose(loaded, at);
      this.setEffect(effect, p.maps, at);
      this.setFall("fall" in p.of ? p.of.fall : null, at);
      if ("sparks" in p) {
        this.drawSparks(loaded, p, { turn, tilt }, at);
        continue;
      }
      gl.activeTexture(gl.TEXTURE0 + EFFECT_MAPS.length);
      gl.bindTexture(gl.TEXTURE_2D, p.poses);
      if (effect.look === "ice") {
        gl.activeTexture(gl.TEXTURE0 + EFFECT_UNITS.indexOf("mirror"));
        gl.bindTexture(gl.TEXTURE_2D, this.mirror?.map ?? null);
        gl.uniform2f(at("mirrorSize"), gl.drawingBufferWidth, gl.drawingBufferHeight);
        this.drawPart(p, at);
        // It may not be read while it is drawn.
        gl.bindTexture(gl.TEXTURE_2D, null);
        continue;
      }
      this.drawPart(p, at);
    }
    gl.depthMask(false);
    gl.useProgram(this.body.program);
    gl.depthFunc(gl.LESS);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  private drawSparks(loaded: Loaded, s: Source, eye: Eye, at: Program["at"]): void {
    const { gl } = this;
    gl.uniform1i(at("skinned"), 0);
    // A square has no inside.
    if (!s.of.mesh || s.of.material.twoSided) gl.disable(gl.CULL_FACE);
    else gl.enable(gl.CULL_FACE);
    gl.bindVertexArray(s.shape);
    gl.bindBuffer(gl.ARRAY_BUFFER, s.corners);
    const corners = s.sparks.write(this.placeOf(loaded, s), eye);
    gl.bufferData(gl.ARRAY_BUFFER, corners, gl.DYNAMIC_DRAW);
    // No bone moves it.
    gl.vertexAttribI4ui(INPUT.bone, 0, 0, 0, 0);
    gl.drawArrays(gl.TRIANGLES, 0, corners.length / CORNER);
  }

  private setEffect(e: PackEffect, maps: (WebGLTexture | null)[], at: Program["at"]): void {
    const { gl } = this;
    for (const unit of EFFECT_MAPS.keys()) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, maps[unit] ?? this.white);
    }
    const on = [0, 1, 2, 3].map((i) => Number(e.on[i] ?? false));
    gl.uniform4iv(at("on"), on);
    gl.uniform4fv(at("n"), e.numbers.slice(0, ROWS).flat());
    gl.uniform3fv(at("wave"), waveOf(e, this.time));
    const solid = e.blend[1] === 0;
    gl.uniform1i(at("solid"), solid ? 1 : 0);
    gl.depthMask(solid);
    this.blend(e.blend);
  }

  private setFall(fall: Fall | null, at: Program["at"]): void {
    const { gl } = this;
    gl.uniform1i(at("falls"), fall ? 1 : 0);
    if (!fall) return;
    const { numbers, colors, last } = fallOf(fall);
    gl.uniform1i(at("along"), fall.along ? 1 : 0);
    gl.uniformMatrix3fv(at("wayIn"), false, fall.place.flat());
    gl.uniform4fv(at("fall"), numbers);
    gl.uniform4fv(at("shades"), colors);
    gl.uniform1f(at("last"), last);
  }

  /** The engine's own numbers for how a colour goes over the one behind it. */
  private blend([source, target]: PackEffect["blend"]): void {
    const { gl } = this;
    const factors = [
      gl.ZERO,
      gl.ONE,
      gl.DST_COLOR,
      gl.SRC_COLOR,
      gl.ONE_MINUS_DST_COLOR,
      gl.SRC_ALPHA,
      gl.ONE_MINUS_SRC_COLOR,
      gl.DST_ALPHA,
      gl.ONE_MINUS_DST_ALPHA,
      gl.SRC_ALPHA_SATURATE,
      gl.ONE_MINUS_SRC_ALPHA,
    ];
    const over = factors[target] ?? gl.ONE_MINUS_SRC_ALPHA;
    // Light that is only added covers nothing of the page behind the canvas.
    const covers = over === gl.ONE_MINUS_SRC_ALPHA || over === gl.ZERO;
    gl.blendFuncSeparate(
      factors[source] ?? gl.ONE,
      over,
      covers ? gl.ONE : gl.ZERO,
      covers ? gl.ONE_MINUS_SRC_ALPHA : gl.ONE,
    );
  }

  /** Tells a program which two poses to draw, and how far between them. */
  private setPose(loaded: Loaded, at: Program["at"]): void {
    const { from, to, between } = this.poseOf(loaded.pack);
    this.gl.uniform2i(at("frame"), from, to);
    this.gl.uniform1f(at("between"), between);
  }

  private drawPart(p: Piece, at: Program["at"]): void {
    if (this.hidden.has(p.of)) return;
    const { gl } = this;
    gl.uniform1i(at("skinned"), p.of.skin ? 1 : 0);
    if (p.of.material.twoSided) gl.disable(gl.CULL_FACE);
    else gl.enable(gl.CULL_FACE);
    // A part without colours of its own on its points is drawn as white.
    if (!p.of.colors) gl.vertexAttrib4f(INPUT.color, 1, 1, 1, 1);
    // The engine fills up a pair of places to four with 0 and 1.
    gl.vertexAttrib2f(INPUT.extra, 0, 1);
    // Bones are whole numbers even where a part has none.
    if (!p.of.skin) gl.vertexAttribI4ui(INPUT.bone, 0, 0, 0, 0);
    gl.bindVertexArray(p.shape);
    gl.drawElements(gl.TRIANGLES, p.count, gl.UNSIGNED_INT, 0);
  }

  private drawParts(loaded: Loaded, parts: Piece[], mood: Mood | null, as?: number): void {
    const { gl } = this;
    this.setPose(loaded, this.body.at);
    for (const p of parts) {
      const m = p.of.material;
      for (const [unit, texture] of [...p.maps, p.poses].entries()) {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, texture);
      }
      const has = p.maps.map((t) => (t ? 1 : 0));
      gl.uniform4i(this.uniform("has"), has[0]!, has[1]!, has[2]!, has[3]!);
      gl.uniform2i(this.uniform("mixed"), has[4]!, has[5]!);
      gl.uniform1i(this.uniform("kind"), as ?? KINDS[m.kind]);
      gl.uniform4fv(this.uniform("color"), m.color);
      gl.uniform4fv(this.uniform("place"), m.mapPlace);
      gl.uniform2f(this.uniform("light"), m.lightHigh, m.lightLow);
      // Only a body's cutoff counts in a shadow: there its kind is unknown.
      const cuts = as !== DEPTH_ONLY || m.kind === "body";
      gl.uniform1f(this.uniform("cutoff"), cuts ? m.cutoff : 0);
      gl.uniform3f(
        this.uniform("glow"),
        m.glow?.strength ?? 0,
        m.glow?.first ?? 1,
        m.glow?.second ?? 1,
      );
      if (m.glow) gl.uniform3fv(this.uniform("glowColor"), m.glow.colors.flat());
      const cap = m.matCap;
      gl.uniform1i(this.uniform("capped"), cap && p.maps[6] ? 1 : 0);
      gl.uniform4f(this.uniform("capColor"), ...(cap?.color ?? [0, 0, 0]), cap?.surface ?? 0);
      const fog = m.fog ? mood?.fog : null;
      gl.uniform2f(this.uniform("fogRange"), fog?.start ?? 0, fog?.end ?? 0);
      this.drawPart(p, this.body.at);
    }
  }

  /** What is on the canvas now, as a PNG. Drawn again first: a canvas keeps
   *  its picture only until the next frame. */
  async picture(): Promise<Uint8Array> {
    this.shown = [];
    this.draw();
    const blob = await new Promise<Blob | null>((r) => {
      this.canvas.toBlob(r, "image/png");
    });
    if (!blob) throw new Error("the picture came out empty");
    return new Uint8Array(await blob.arrayBuffer());
  }
}
