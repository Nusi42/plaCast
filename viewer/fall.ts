// How snow, leaves and spores fall: the vertex side of `stage.ts`'s programs for
// a part that has a `fall`. The way of a piece is read off the game's compiled
// shader. What each number means is written down in `crates/gameart/src/pack.rs`.

import { ROWS } from "./effects.ts";
import type { Fall } from "./pack.ts";

/** Rows of numbers, and the most colours a life has. */
const NUMBERS = 5;
const COLORS = 32;
/** A fall has been going on for this long when the view opens, so the air is
 *  full: longer than any piece lives. */
const BEFORE = 60;

/** What the shader is handed: `gone` and `fallen` say what stands where. */
export const fallOf = (f: Fall) => ({
  numbers: [
    [...f.life, f.spread, f.damp],
    [...f.speed, ...f.swirl],
    [...f.way, f.ground],
    [...f.turn[0], f.slim],
    [...f.turn[1], Number(f.fast)],
  ].flat(),
  colors: f.colors.slice(0, COLORS).flat(),
  last: Math.min(f.colors.length, COLORS) - 1,
});

export const FALL = `
uniform vec4 n[${ROWS}];
uniform float time;
uniform vec2 tilt;
uniform bool falls;
uniform bool along;
uniform mat3 wayIn;
uniform vec4 fall[${NUMBERS}];
uniform vec4 shades[${COLORS}];
uniform float last;

vec2 slope(vec2 p) {
  vec2 q = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  return fract(sin(q) * 43758.5469) * 2.0 - 1.0;
}
float swirl(vec2 p) {
  vec2 i = floor(p), f = p - i, u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(dot(slope(i), f), dot(slope(i + vec2(1, 0)), f - vec2(1, 0)), u.x),
    mix(dot(slope(i + vec2(0, 1)), f - vec2(0, 1)), dot(slope(i + 1.0), f - 1.0), u.x),
    u.y);
}

// How far a piece has gone after t seconds.
vec3 gone(float t, float life, vec3 dice) {
  float speed = mix(fall[1].x, fall[1].y, dice.z);
  vec3 p = fall[2].xyz * t * mix(speed, speed * fall[0].w, t / life);
  vec3 a = mix(fall[3].xyz, fall[4].xyz, dice.zyx);
  vec3 c = cos(a), s = sin(a);
  p.yz = vec2(p.y * c.x + p.z * s.x, p.z * c.x - p.y * s.x);
  p.xz = vec2(p.x * c.y - p.z * s.y, p.z * c.y + p.x * s.y);
  p.xy = vec2(p.x * c.z + p.y * s.z, p.y * c.z - p.x * s.z);
  float fine = fall[1].z, far = fall[1].w;
  float y = p.y + far * swirl(p.yz * fine);
  p.x += far * swirl(p.xy * fine);
  p.z += far * swirl(p.zx * fine);
  p.y = y;
  return p;
}

// Where a corner of a piece is now, the piece's colour, and which picture of
// the sheet it shows.
vec3 fallen(vec3 start, vec2 corner, vec3 dice, out vec4 shade, out vec2 tile) {
  float life = mix(fall[0].x, fall[0].y, dice.y);
  float t = mod(time + ${BEFORE}.0 - dice.x * fall[0].z, life);
  vec3 way = gone(t, life, dice);
  vec3 up = vec3(0, tilt.x, -tilt.y);
  if (along) {
    vec3 go = way - gone(t - 0.01, life, dice);
    float far = length(go);
    go = go / max(far, 1e-6) * vec3(-1, 1, 1);
    float most = length(fall[2].xyz * fall[1].x) * 0.01;
    float wide = max(1.0 - abs(dot(go, vec3(0, tilt.y, tilt.x))), 0.0);
    if (fall[4].w > 0.5) wide = min(wide, far / max(most, 0.001));
    corner.x *= clamp(fall[3].w + wide, 0.0, 1.0);
    float a = sign(dot(go, up)) * (go.x - 1.0) * 0.5 * 3.141593;
    corner = vec2(corner.x * cos(a) + corner.y * sin(a), corner.y * cos(a) - corner.x * sin(a));
  }
  vec3 p = start + wayIn * way;
  // It bounces off the ground, half as high.
  float over = p.y - fall[2].w;
  p.y = fall[2].w + abs(over) * (over > 0.0 ? 1.0 : 0.5);
  float k = clamp(t / life, 0.0, 1.0) * last;
  shade = mix(shades[int(k)], shades[min(int(k) + 1, int(last))], fract(k));
  float one = floor(dice.y * n[3].x * n[3].y);
  tile = vec2(mod(one, n[3].x), n[3].y - 1.0 - floor(one / n[3].x));
  return p + vec3(corner.x, 0, 0) + up * corner.y;
}
`;
