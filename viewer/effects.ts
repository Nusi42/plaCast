// What burns and glows around a champion: the fragment side of `stage.ts`'s
// second program. Each look is one of the game's shaders, or a family of them,
// read off the compiled code; `effects` in `crates/gameart/showcase.json` says which shader
// is which look and what stands at each place of `on` and `n`.

/** The looks `showcase.json` names in its `effects`. Each is a function of that name in the
 *  shader, and its place here is its number there. */
export const LOOKS = [
  "pan",
  "burn",
  "edge",
  "bolt",
  "plain",
  "strip",
  "fade",
  "tinted",
  "heat",
  "steam",
  "ash",
  "puff",
  "ebb",
  "flame",
  "throb",
  "dust",
  "shaft",
  "flow",
  "mist",
  "wisp",
  "drift",
  "lava",
  "glint",
  "wick",
  "glyph",
  "cloud",
  "ice",
  "tide",
  "arc",
  "jolt",
  "prism",
  "halo",
  "molten",
  "decal",
  "shield",
  "twinkle",
  "skull",
  "tinge",
  "bubble",
  "soot",
  "drip",
  "blood",
  "eddy",
  "rise",
  "orb",
  "fume",
  "bark",
  "blaze",
  "rays",
  "ghost",
  "breath",
  "flash",
  "ring",
  "flare",
  "swirl",
  "whirl",
  "brew",
  "gem",
  "glitter",
  "nimbus",
  "tear",
  "ball",
  "dark",
  "frost",
  "crystal",
  "sheen",
  "spirit",
  "revive",
  "kindle",
] as const;
export type Look = (typeof LOOKS)[number];

/** The most rows of numbers, and of pictures, a look has. */
export const ROWS = 18;
export const EFFECT_MAPS = ["first", "second", "third", "fourth", "fifth"] as const;

/** How a picture of small dents leans the way a surface faces: for the body's
 *  shader and for this one. */
export const LEAN = `
// The way n leans by t, which lies in the picture that is at uv here.
vec3 leaned(vec3 n, vec3 t, vec2 uv) {
  vec3 dx = dFdx(at), dy = dFdy(at);
  vec2 ux = dFdx(uv), uy = dFdy(uv);
  vec3 a = cross(dy, n), b = cross(n, dx);
  vec3 right = a * ux.x + b * uy.x, up = a * ux.y + b * uy.y;
  float k = inversesqrt(max(max(dot(right, right), dot(up, up)), 1e-12));
  return normalize(right * k * t.x + up * k * t.y + n * t.z);
}
// The picture keeps x in red and alpha, as the game packs it.
vec3 dent(vec4 s) {
  vec2 t = vec2(s.r * s.a, s.g) * 2.0 - 1.0;
  return vec3(t, sqrt(max(0.05, 1.0 - dot(t, t))));
}`;

/** Where a sheen's picture is read, for the body's shader and for this one. */
export const CAPPED = `
// The eye's tilt, as its cosine and sine: what turns a normal into the eye's.
// A vec2, as the vertex shaders that link with this one declare it
// (viewer/fall.ts): a uniform's type must match across the stages.
uniform vec2 tilt;
// -1 for a mirror's eye, which sees heights upside down; 1 otherwise.
uniform float flip;
// The place in a picture of light for the way v: its middle is towards the eye.
vec2 capped(vec3 v) { return vec2(v.x, tilt.x * flip * v.y - tilt.y * v.z) * 0.5 + 0.5; }`;

/** What every look is written with, and the looks. */
export const EFFECTS = `#version 300 es
precision highp float;
in vec3 at;
in vec3 facing;
in vec4 tint;
in vec2 where;
in vec2 lit;
in vec2 more;
uniform sampler2D ${EFFECT_MAPS.join(", ")};
uniform bvec4 on;
uniform vec4 n[${ROWS}];
uniform float time;
uniform vec3 eye;
uniform bool solid;
// What the scene looks like from under the ice, and how large that picture is.
uniform sampler2D mirror;
uniform vec2 mirrorSize;
out vec4 result;

vec2 put(vec2 p, vec4 place) { return p * place.xy + place.zw; }
// What may be divided by: never nothing.
float safe(float x) { return (x < 0.0 ? -1.0 : 1.0) * max(abs(x), 0.0001); }
float sat(float x) { return clamp(x, 0.0, 1.0); }

${CAPPED}
vec3 toEye() { return normalize(eye - at); }
${LEAN}
// Where the surface faces: nowhere, for a mesh that does not say.
vec3 outward() { return facing / max(length(facing), 1e-6); }
// The same with its dents; a missing picture (white) has none.
vec3 bumped(vec4 s, vec2 uv) {
  vec3 v = outward();
  return s == vec4(1) || v == vec3(0) ? v : leaned(v, dent(s), uv);
}

// Strong where the surface faces the eye, weak at its rim, or the other way
// round, as r says.
float rim(vec4 r) {
  return sat((1.0 - 2.0 * length(capped(outward()) - 0.5) - r.x) / safe(r.y - r.x) * (r.w - r.z) + r.z);
}

// What is seen through water and glass: bright above, dark below.
// ponytail: the game's script hands its shaders a photographed room here.
vec3 beyond(vec3 way) {
  float sun = pow(max(dot(way, vec3(0.4, 0.75, 0.53)), 0.0), 24.0);
  return vec3(0.3 + 0.45 * smoothstep(-0.4, 0.9, way.y) + 0.6 * sun);
}

// How much lightning is left where a second picture eats at it.
float eaten(float m, float gone) { return 4.0 * (1.0 - gone) + 2.0 * m - 3.0; }

// Three colours by brightness; each step knows its shift, start and end.
vec3 three(float x, vec3 high, vec3 low, vec3 a, vec3 b, vec3 c) {
  float up = sat((x + high.x - high.y) / safe(high.z - high.y));
  return mix(a, mix(b, c, up), sat((x + low.x - low.y) / safe(low.z - low.y)));
}

// Three colours again, the way the game's bodies glow.
vec3 runs(float x, vec2 range, vec3 a, vec3 b, vec3 c) {
  vec3 low = mix(a, b, sat(2.0 * x / safe(range.x)));
  return mix(low, c, 1.0 - sat((2.0 - 2.0 * x) / safe(range.y)));
}

// Where something thick faces, which is round at its edge.
vec3 swollen(vec3 s, float x, float strong) {
  vec3 thin = vec3((strong * 0.05 - 0.01) * x + 0.01, strong * (0.05 + 0.2 * x), strong * 0.25);
  vec3 t = clamp((1.0 - clamp(thin, 0.0, 1.0)) * s, 0.0, 1.0) * 2.0 - 1.0;
  return leaned(outward(), t, where);
}

// The place in smoke that turns: the more, the nearer to its middle.
vec2 swirled(vec4 how) {
  vec2 p = where - 0.5;
  float a = -how.y * sat(1.0 - length(p) * how.w);
  return mat2(cos(a), -sin(a), sin(a), cos(a)) * p + 0.5 - how.z * time / 20.0;
}

// A picture that runs over the surface twice, coloured by a strip.
vec4 pan() {
  vec4 at = put(where, vec4(n[4].xy, 0, 0)).xyxy;
  at.zw = where * n[4].zw;
  at = (at + n[3] * fract(n[7].x * time) + n[3]) * n[0].xyxy + n[0].zwzw;
  float m = on.y ? texture(second, put(lit, n[1])).r : 1.0;
  float c = m * tint.a;
  // One kind adds the third colour, from the second run or from its own places.
  float extra = n[8].y * texture(first, n[8].z > 0.5 ? put(lit, n[0]) : at.zw).b;
  float x = on.x ? m * (texture(first, at.xy).r + texture(first, at.zw).g + extra) : 1.0;
  vec3 strip = on.x ? texture(third, put(vec2(on.w ? x * tint.a : x, where.y), n[2])).rgb : vec3(1);
  float cut = sat((x * c - n[7].y) / safe(n[7].y + n[7].z) - n[7].y);
  vec4 s = vec4(x * strip * c * n[5].rgb, c * x * n[5].a * n[8].x) * cut * n[7].w;
  return on.z ? s * rim(n[6]) : s;
}

// Fire that eats its way along: one picture read three times, each bent.
vec4 burn() {
  float t = fract(time * n[8].w);
  vec2 along = put(lit, n[0]);
  float w = texture(first, put(where, n[2]) + t * n[2].zw).b - 0.5;
  float p = texture(first, put(where, n[1]) + t * n[1].zw + n[6].x * w).r;
  float q = texture(first, put(where, n[3]) + t * n[3].zw + n[6].x * w).g;
  vec4 k = texture(second, vec2((n[6].y - 1.0 + along.x) * n[6].z, along.y));
  float s = (k.g * n[6].w + p + q) * k.r * n[7].x;
  float y = (s - n[4].x) * (n[4].w - n[4].z) / safe(n[4].y - n[4].x) + n[4].z;
  float a = sat((sat(s * tint.a) - (n[8].x + n[8].y)) / safe(n[8].y));
  vec4 strip = texture(third, vec2(y, n[7].y));
  float g = (1.0 - tint.g) + n[7].z * tint.g;
  vec4 o = clamp(a * n[7].w * vec4(strip.rgb * g, strip.a * n[8].z), 0.0, 1.0);
  return on.x ? o * rim(n[5]) : o;
}

// A trail with a hard edge.
vec4 edge() {
  vec4 k = texture(second, put(vec2(lit.x + n[4].z + more.y - 1.0, lit.y), n[1]));
  float m = texture(first, put(where + vec2(time * n[4].w, 0), n[0])).r;
  float x = sat(m * k.r + k.g) * tint.a;
  float cut = sat((x - n[4].x - more.x) / safe(n[4].y));
  vec3 strip = texture(third, vec2(x * n[2].x + n[2].z, n[2].w)).rgb;
  return vec4(strip, n[5].x) * cut * (on.x ? rim(n[3]) : 1.0);
}

// Lightning: it shoots along the surface, then dies down.
vec4 bolt() {
  float t = on.x ? fract(time * n[3].y + tint.a) / safe(n[3].z) : fract(tint.a + n[3].x);
  float gone = sat(t * 9.0 - 1.0);
  float head = sat((min(t * 10.0, 1.0) + lit.y - 1.0) * 20.0);
  vec3 m = texture(first, put(where + vec2(0, time * n[2].y), n[0])).rgb;
  float x = head * (m.r * sat((m.b - gone) / safe(n[2].x)) + (1.0 - gone) * m.g);
  vec3 strip = texture(second, vec2(x * n[1].x + n[1].z, n[1].w)).rgb;
  return x * vec4(strip, n[2].w) * tint.r * n[2].z;
}

// A picture in a colour.
vec4 plain() {
  vec4 c = texture(first, put(where, n[0])) * tint * n[1] * vec4(vec3(1), n[2].y) * n[2].x;
  return c * mix(1.0, tint.a, n[2].z) * vec4(vec3(mix(1.0, c.a, n[2].w)), 1);
}

// The picture's brightness picks from a strip: one of several in a picture.
vec4 strip() {
  float x = texture(first, put(where, n[0])).r;
  vec2 at = vec2(x, (floor(n[2].x) + where.y) / safe(n[2].y));
  return vec4(texture(second, put(at, n[1])).rgb * tint.rgb, 0.5) * x * tint.a;
}

// The same, and the strip runs out as the piece fades.
vec4 fade() {
  vec2 p = put(where, n[0]);
  vec4 s = texture(first, p);
  vec3 c = texture(second, vec2(s.r * tint.a + n[1].z * (p.y + n[1].y), n[1].y)).rgb;
  return vec4(c * n[1].w * s.r, (on.x ? s.a : s.r) * n[2].x) * n[1].x * tint.a;
}

// A picture that runs over the surface twice, in one colour.
vec4 tinted() {
  vec4 at = where.xyxy * n[2] + n[1] * fract(n[4].x * time) + n[1];
  float x = (texture(first, put(at.xy, n[0])).r + texture(first, at.zw).g) * tint.a;
  return vec4(mix(n[3].rgb, tint.rgb, n[4].w), n[3].a * n[4].z) * x * n[4].y;
}

// Brightness to one of three colours.
vec4 heat() {
  vec4 s = texture(first, put(where, n[0]));
  vec3 c = three(s.r, n[4].xyz, n[5].xyz, n[1].rgb, n[2].rgb, n[3].rgb);
  return vec4(c * mix(1.0, s.a, n[4].w), s.a * n[6].x) * n[6].y * tint.a;
}

vec4 steam() {
  float s = sin(more.x), c = cos(more.x);
  vec2 bent = mat2(c, s, -s, c) * (where - 0.5) + 0.5;
  float thick = texture(first, put(bent + time * n[2].xy, n[0])).g;
  vec3 light = texture(first, put(bent, n[0])).r * n[1].rgb;
  float edge = texture(first, put(where, n[0])).b;
  return vec4(tint.rgb * thick + light, sat((at.y + n[2].z) * n[2].w) * edge * thick * tint.a);
}

// It burns away from its thin places on.
vec4 ash() {
  vec4 s = texture(first, put(where, n[0]));
  return vec4(s.r * tint.rgb * n[1].x, sat((s.g - more.x) / safe(n[1].y)) * tint.a);
}

// Smoke with fire inside that goes out.
vec4 puff() {
  float m = texture(second, put(where, n[1])).r;
  float from = more.x * n[4].y;
  float s = smoothstep(0.0, 1.0, (m - from) / safe(n[4].z));
  vec3 fire = s * texture(third, put(vec2(s, 0), n[2])).rgb * n[4].w;
  float gray = dot(n[3].rgb, texture(first, put(where, n[0])).rgb);
  return vec4(tint.rgb * gray + fire, m * tint.a * n[4].x);
}

// The piece's red says how much of the picture is gone.
vec4 ebb() {
  float x = texture(first, put(where, n[0])).r - tint.r;
  vec2 step = max(clamp(tint.r + vec2(n[1].x, n[1].w), 0.0, 1.0) - tint.r, 0.0001);
  float u = sat(x * (n[1].z - n[1].y) / step.x + n[1].y);
  return vec4(texture(second, vec2(u, n[2].x)).rgb, sat(x / step.y) * tint.a);
}

// Flames: one picture rises over itself three times, and its brightness picks
// from a strip.
vec4 flame() {
  float s = sin(radians(n[2].z)), c = cos(radians(n[2].z)), t = n[2].w * time;
  vec2 bent = mat2(c, -s, s, c) * (where - 0.5) + 0.5;
  vec4 still = texture(first, put(where, n[0]));
  float a = texture(first, put(bent + t * vec2(-0.3, -0.8), n[0])).r;
  float b = texture(first, put(bent + t * vec2(0.1, -0.4), n[0])).r;
  float d = texture(first, put(bent + t * vec2(0.1, -1.0), n[0])).g;
  float x = sat(((a + b) * a * d + still.b) * still.b * n[3].x) * tint.a;
  vec2 from = vec2(x, (floor(n[2].y) + where.y) / safe(n[2].x));
  return x * vec4(texture(second, put(from, n[1])).rgb, n[3].y);
}

// The light a flame throws on the wall: painted on the points, it comes and
// goes across the room.
vec4 throb() {
  float t = time * n[1].x;
  float x = sin(2.0 * t - at.x) * cos(0.5 * t + at.y) * 0.5 + 0.5;
  return vec4(x * tint.r * n[0].rgb, tint.a);
}

// Specks: where three runs of one picture meet. The engine's slow clock.
vec4 dust() {
  float t = time / 20.0;
  vec4 p = where.xyxy + n[3] * n[5].x * t;
  float x = texture(first, put(p.xy, n[0])).r * texture(first, put(p.zw, n[0])).g;
  x *= texture(first, put(lit * n[4].xy + n[4].zw * n[5].y * t, n[0])).b;
  x *= n[2].x * n[2].y * n[2].z * tint.a;
  vec4 c = n[1] * tint.a * n[2].x;
  return vec4(x + c.rgb - 0.5 * c.a, x);
}

// A shaft of light.
vec4 shaft() {
  vec4 p = n[3] * where.xyxy + n[4] * time;
  float x = texture(first, put(p.xy, n[0])).r + texture(first, put(p.zw, n[0])).g;
  vec2 m = clamp(where + vec2(0, n[5].z), 0.0, 1.0);
  x *= tint.r * n[5].x * texture(second, put(m, n[1])).r;
  if (on.x) x *= texture(first, put(capped(outward()), n[0])).b;
  return vec4(x * n[2].rgb * n[5].y, x);
}

// Steam that flows along a surface and fades at both ends.
// ponytail: the one far fog with a third set of places is drawn with the first.
vec4 flow() {
  float ends = sat((lit.y + n[2].x) * n[2].z) * sat((1.0 - lit.y + n[2].y) * n[2].z);
  vec2 p = where + vec2(0, 2.0 * n[3].y);
  float t = time * n[3].z;
  float a = texture(first, put(p + t * vec2(0, 2), n[0])).g;
  vec4 b = texture(first, put(p + t * vec2(0.2, 1), n[0]));
  float high = sat((where.y + n[3].x) * n[2].w);
  vec3 c = texture(second, put(vec2(b.r + high, 0), n[1])).rgb;
  return vec4(c, ends * tint.a * a * (b.b + high));
}

// Fog: a painted cloud that a moving one thins out.
vec4 mist() {
  vec4 p = (where.xyxy + fract(time / 200.0) * n[2]) * n[3];
  vec4 s = texture(third, p.xy) + texture(third, p.zw);
  vec4 m = texture(second, where);
  float x = pow(max((s.r + s.b) * n[4].y * m.g, 0.0), n[4].x);
  vec3 c = texture(first, where).rgb * n[0].rgb * pow(s.g + s.a, n[4].z) / safe(n[4].z);
  return vec4(c * mix(2.0 * n[1].rgb, vec3(1), sat(x * n[4].w * m.r + m.r)), x);
}

// Smoke on a round body: thin where it faces away.
vec4 wisp() {
  float seen = 1.0 - sat(texture(second, put(capped(outward()), n[1])).g * n[4].x);
  vec4 s = texture(first, put(where + vec2(0, -0.12) * time, n[0]));
  float x = texture(first, put(s.g * s.b * where * n[3].y, n[0])).r;
  return vec4(x * n[2].rgb * n[4].y, x * tint.r * tint.a * n[3].x * seen * n[3].z);
}

// A picture in a colour that moves along.
vec4 drift() {
  vec2 p = put(where, n[0]) + fract(n[2].z * time) * n[3].xy;
  return texture(first, p) * tint * n[1] * vec4(vec3(1), n[2].y) * n[2].x;
}

// Lava that runs down between two cool banks.
vec4 lava() {
  float t = time * n[1].y;
  float x = texture(first, put(where + t * vec2(-0.75, 0.3), n[0])).g;
  x += texture(first, put(where + t * vec2(-2, -0.6), n[0])).b + where.y;
  x *= texture(first, put(where + t * vec2(-1.5, -0.5), n[0])).r;
  x = sat(x * sat((1.0 - where.y) * where.y * 3.5) * tint.a) * n[1].x;
  return x * vec4(texture(second, vec2(x, n[1].z)).rgb, 0.5);
}

// Sparks that run up their paths.
vec4 glint() {
  vec2 p = where * n[2].xy + vec2(n[2].z, -fract(n[2].w * time / 20.0) * n[2].y);
  float m = texture(first, p).r;
  float x = texture(second, where * n[1].xy + n[1].zw * time).r + m;
  vec3 c = texture(third, vec2(x * n[0].x + n[0].z, n[0].w)).rgb;
  return vec4(m * c * n[3].x, m * n[3].y);
}

// A candle's flame.
vec4 wick() {
  return texture(first, put(where, n[0])).b * n[1] * n[2].x;
}

// A sign that glows up and goes dark.
vec4 glyph() {
  float x = texture(first, put(where, n[0])).r * sin(time) * n[2].x;
  return vec4(x * n[1].rgb, 0.5 * x);
}

// Clouds: one picture read three times, the third bends the other two.
vec4 cloud() {
  float t = fract(n[4].x * time);
  float bend = (texture(first, put(where, n[2]) + t * n[2].zw).b - 0.5) * n[4].y;
  float x = texture(first, put(where, n[0]) + t * n[0].zw + bend).r;
  x = 1.0 - x * (texture(first, put(where, n[1]) + t * n[1].zw + bend).g + n[4].z);
  vec4 c = smoothstep(0.0, 1.0, x / safe(n[4].w)) * n[3] * n[5].x * tint.a;
  return vec4(c.rgb, c.a * n[5].y);
}

// A lit sheet of ice, and what it mirrors: the more, the flatter it is seen.
vec4 ice() {
  vec4 seen = texture(mirror, gl_FragCoord.xy / mirrorSize);
  seen *= n[3].z * pow(clamp(1.0 - dot(outward(), toEye()), 0.0001, 1.0), n[3].w);
  vec4 c = clamp(texture(first, put(where, n[0])) * n[2] + seen, 0.0, 1.0) * n[2];
  c.rgb *= texture(second, put(lit, n[1])).rgb * (n[3].x - n[3].y) + n[3].y;
  return vec4(c.rgb, c.a * tint.a);
}

// Water and what flows like it: holes open in it, and it bends the light.
vec4 tide() {
  float t = fract(n[6].x * time);
  float bend = (texture(first, put(where, n[2]) + t * n[2].zw).b - 0.5) * n[6].y;
  vec2 p = put(where, n[1]) + t * n[1].zw + bend;
  float x = texture(first, p).g + texture(first, put(where, n[0]) + t * n[0].zw + bend).r;
  vec2 m = put(lit, n[3]);
  float along = n[7].x * m.x + (n[7].y > 0.9 ? more.y : n[7].z) - n[7].x;
  float k = 1.0 - texture(second, vec2(along + t * n[7].w, m.y)).r + n[6].z;
  float inside = smoothstep(0.0, 1.0, (1.5 - k - x * k) / safe(n[6].w - 0.5));
  float y = k * x * tint.a * sat(1.0 - along);
  float u = (y - n[4].x) * (n[4].w - n[4].z) / safe(n[4].y - n[4].x) + n[4].z;
  vec4 c = texture(third, vec2(u, n[8].x));
  vec3 face = bumped(texture(fourth, p), p);
  if (n[8].z > 0.05) c = mix(c, vec4(beyond(refract(-toEye(), face, n[8].y)), 1), n[8].z);
  c = inside * smoothstep(0.0, 1.0, y / safe(n[9].y)) * (c * n[5] * tint + n[8].w) * n[9].x;
  return vec4(c.rgb, c.a * n[9].z);
}

// Lightning that stays: a picture runs along it, another one bends it and
// eats at it.
vec4 arc() {
  vec2 p = where;
  float x = ((9.0 * (p.x - p.x * p.x) + n[4].x) * 3.0 - 2.0) * n[5].y + 1.0;
  vec2 side = vec2(sat(p.x + n[4].y), sat(p.y));
  x *= (texture(first, put(side, n[0])).b - 1.0) * n[5].x + 1.0;
  x *= eaten(texture(first, put(p + vec2(time * n[3].x, 0), n[0])).g, n[4].z);
  vec2 bend = clamp(texture(first, put(p + time * n[3].zw, n[0])).rg, 0.0, 1.0) * n[4].w;
  x *= texture(second, put(p + bend + vec2(time * n[3].y, 0), n[1])).r * tint.r;
  return vec4(x * n[2].rgb * n[5].z, x) * n[5].w;
}

// The same, and its points may have a pace of their own.
vec4 jolt() {
  float t = time * (1.0 + n[5].x * tint.b);
  vec2 p = put(where, n[1]);
  vec2 bend = clamp(texture(first, put(t * n[3].xy, n[0]) + where).rg, 0.0, 1.0) * n[4].y;
  float x = eaten(texture(first, put(t * n[3].zw, n[0]) + p).g, n[4].x) * tint.a;
  x *= texture(second, bend + p + vec2(t * n[4].w * n[1].x, 0) + n[1].zw).r;
  return vec4(x * n[2].rgb * n[4].z * n[2].a, x * n[2].a);
}

// The game's kit for anything: up to three runs of one picture, each with a
// colour or a strip of its own, added up or multiplied.
vec4 prism() {
  float t = time / 20.0 * n[12].w;
  vec4 c = n[0] * mix(vec4(1), tint, n[15].w);
  for (int i = 0; i < 3; i++) {
    if (n[10][i] < 0.5) continue;
    vec4 run = n[5 + i];
    vec2 p = ((n[12][i] > 0.5 ? lit : where) + t * run.xy) * run.zw;
    float x = texture(first, put(p, n[9]))[i] * n[13][i];
    vec3 part = n[14][i] > 0.5 ? texture(second, vec2(x, n[15][i])).rgb : x * n[2 + i].rgb;
    if (n[16].w > 0.5) part *= tint[i];
    if (n[16][i] > 0.5) c.a *= part.r;
    c.rgb = n[11][i] > 0.5 ? c.rgb + part : c.rgb * part;
  }
  if (n[13].w > 0.5)
    c.rgb = texture(second, vec2(sat(dot(c.rgb, vec3(0.299, 0.587, 0.114))), n[14].w)).rgb;
  if (n[11].w > 0.5) c *= texture(third, capped(bumped(texture(fifth, where), where)));
  if (n[16].w > 0.5) c.a *= tint.a;
  if (n[10].w > 0.5) c *= texture(fourth, put(where + t * n[17].xy * n[17].z, n[8]));
  return c * n[1];
}

// Light where the surface faces the eye.
vec4 halo() {
  return pow(max(dot(outward(), toEye()), 0.0001), n[1].x) * tint * n[0];
}

// Glowing cracks: what a moving pattern leaves of a strip's colours.
vec4 molten() {
  vec4 m = texture(second, put(lit, n[3]));
  float t = n[5].x * time;
  float bend = (texture(first, put(where, n[2]) + t * n[2].zw).b - 0.5) * n[5].y;
  t = fract(t);
  float x = texture(first, put(where, n[1]) + t * n[1].zw + bend).g;
  x += texture(first, put(where, n[0]) + t * n[0].zw + bend).r;
  x *= (m.r + n[5].z) * n[5].w * tint.a;
  float k = m.g * step(x, 1.0 - n[6].y) * smoothstep(0.0, 1.0, x / safe(n[6].x));
  vec4 c = k * texture(third, vec2(x, n[6].z)) * n[4] * tint * n[6].w;
  return vec4(c.rgb, c.a * n[7].x);
}

// A sign on the ground.
vec4 decal() {
  vec4 s = texture(first, put(where, n[0]));
  float gone = n[1].y + more.x;
  float a = sat((s.b - gone) / safe(sat(n[1].z + gone)) - gone) * s.r;
  return vec4(texture(second, vec2(s.g * (n[1].x + more.y - 1.0), n[1].w)).rgb, a);
}

// A glow that also slides with the way the surface faces.
vec4 shield() {
  vec2 p = capped(outward()) + time * n[1].x * 0.1;
  float x = texture(first, put(where, n[0])).r + texture(first, put(p, n[0])).g;
  vec3 c = texture(second, vec2(sat(x), n[1].y)).rgb * n[1].z + n[1].w;
  return vec4(c, n[1].z * 0.5) * tint.a;
}

// A spark with a glow of another colour around it.
vec4 twinkle() {
  vec2 p = vec2(where.x, where.y * n[3].x + n[3].y * time);
  vec2 s = texture(first, put(p, n[0])).rg * n[4].xy;
  return vec4(s.r * n[1].rgb + s.g * n[2].rgb, s.r + s.g) * sat(where.y * 50.0 + n[3].z - 25.0);
}

// A solid body of light.
vec4 skull() {
  vec3 m = texture(first, put(where, n[0])).rgb;
  float whole = 1.0 - sat(n[3].y * 2.0 + lit.y - 1.0);
  if (sat((whole + m.b) * whole) < 0.5) discard;
  vec2 p = capped(outward()) + time * n[3].x * vec2(0, 0.5);
  vec3 face = bumped(texture(third, put(p, n[1])), where);
  float rimmed = 1.0 - sat((m.b - n[3].y) / safe(sat(n[3].z + n[3].y) - n[3].y));
  float x = sat(1.6 - 2.0 * n[3].y) * rimmed * sat((0.6 - whole) * 9.0);
  x += sat(texture(first, put(capped(face), n[0])).g + m.r) + n[3].w;
  return vec4(texture(second, vec2(sat(x), n[4].x)).rgb * n[2].rgb, 1);
}

// Brightness picks from a strip, and the piece's red says how much there is.
vec4 tinge() {
  float x = texture(first, put(where, n[0])).r;
  vec3 c = texture(second, put(vec2(x, where.y), n[1])).rgb;
  return vec4(c * n[2].y, n[2].x) * x * tint.r;
}

// A drop of water.
vec4 bubble() {
  vec3 m = texture(first, put(where, n[0])).rgb;
  vec3 face = bumped(texture(second, where), where);
  vec3 c = beyond(refract(-toEye(), face, n[2].x)) * n[1].rgb * n[2].y * m.r * tint.rgb;
  return vec4(c + m.b, m.g * n[1].a * tint.a);
}

// Smoke as thick as its picture is bright.
vec4 soot() {
  vec3 s = texture(first, put(where, n[0])).rgb;
  return vec4(2.0 * s * tint.rgb * n[1].rgb, (s.r + s.g + s.b) * tint.a);
}

// Something thick that runs down, gone from a height on.
vec4 drip() {
  vec4 s = texture(first, put(where + vec2(0, n[2].x * 0.2 * time), n[0]));
  float from = sat(at.y * n[2].z - n[2].w);
  float x = s.a * sat((1.0 - length(lit * 2.0 - 1.0)) * n[2].y) - from;
  x /= safe(sat(from + n[3].x) - from);
  vec3 c = texture(second, capped(swollen(s.rgb, x, n[3].y))).rgb * n[3].z;
  return vec4(clamp(c + tint.rgb * n[1].rgb * n[3].w, 0.0, 1.0), 1) * sat(x);
}

// The same as a splash.
vec4 blood() {
  vec4 s = texture(first, put(where + more.y * (1.0 + n[1].x * time * vec2(0.1, 0.2)), n[0]));
  float x = s.a * sat((1.0 - length(where * 2.0 - 1.0)) * n[1].y) - more.x;
  x /= safe(sat(more.x + n[1].z) - more.x);
  return vec4(texture(second, capped(swollen(s.rgb, x, n[1].w))).rgb, sat(x));
}

// A pool whose picture is carried along by a second one.
vec4 eddy() {
  vec2 p = put(where, n[1]);
  vec3 m = texture(third, p).rgb;
  float s = sat((m.g - n[4].z) / safe(n[4].w));
  float t = fract(n[4].x * time);
  vec2 way = (texture(second, p).rg - 0.5) * -n[4].y;
  float a = texture(first, put(where + way * t, n[0])).r;
  float b = texture(first, put(where + way * fract(t + 0.5), n[0])).r;
  float x = s * mix(a, b, abs(2.0 * t - 1.0));
  vec3 c = texture(fourth, vec2(x * n[2].x, 0) + n[2].zw).rgb;
  c += m.r * n[3].rgb * max(1.0 - 3.0 * n[4].z, 0.0);
  return vec4(c, min((sat((m.b - n[4].z) / safe(n[5].x)) + s) * 0.7, 1.0));
}

// It fades towards the ground.
vec4 rise() {
  return texture(first, put(where, n[0])) * tint * n[1] * n[2].z * sat((at.y - n[2].x) * n[2].y);
}

// A ball of light: one picture by the way it faces, plain and bent.
vec4 orb() {
  vec2 p = put(where + time * n[2].x * vec2(0.05, 0.1), n[1]);
  vec3 face = bumped(texture(third, p), p);
  float still = texture(first, put(capped(outward()), n[0])).r;
  float gone = 1.0 - n[2].w;
  float left = (still * texture(first, p).b - gone) / safe(sat(gone + n[2].y) - gone);
  float x = (texture(first, put(capped(face), n[0])).g + still) * sat(left + n[2].w);
  x = sat(x + n[2].z);
  return x * vec4(texture(second, vec2(x, n[3].x)).rgb, 0.5);
}

// Steam around a body, thin at its rim.
// ponytail: its third set of places is drawn with the first, as in flow.
vec4 fume() {
  float t = n[3].x * time;
  float thick = texture(first, put(where + vec2(0, 2.0 * (t + n[3].y)), n[0])).g;
  vec4 s = texture(first, put(where + vec2(0.2 * t, t + 2.0 * n[3].y), n[0]));
  float high = sat((where.y * 0.5 + n[3].z) * n[3].w);
  float ends = sat((1.0 - lit.y + n[4].y) * n[4].z) * sat((lit.y + n[4].x) * n[4].z);
  vec3 c = texture(second, vec2((s.r + high) * n[1].x, 0) + n[1].zw).rgb;
  return vec4(c, (rim(n[2]) + tint.b) * ends * tint.a * thick * (s.b + high));
}

// Wood that grows in from one side, with a glowing edge.
vec4 bark() {
  float from = sat(dot(vec3(-at.x, at.yz) + n[4].x, vec3(0.5, 0.5, 0.2)) * n[4].y * 10.0);
  float m = texture(second, put(where + vec2(0, 0.2 * time), n[1])).r - 1.0;
  float gone = step(0.1, (1.0 - from) * (1.0 + from * m));
  from *= 0.9;
  float edge = step(0.1, (1.0 - from) * (1.0 + from * m)) - gone;
  vec3 c = texture(first, put(where, n[0])).r * n[2].rgb * (1.0 - gone);
  return vec4(clamp(edge * n[3].rgb + c, 0.0, 1.0), (1.0 - gone) * n[4].z);
}

// A fire painted picture by picture, one fading into the next.
vec4 blaze() {
  float now = n[4].z * time;
  vec4 s[2];
  for (int i = 0; i < 2; i++) {
    float f = floor(now) + float(i);
    vec2 cell = vec2(mod(f, n[4].x), -mod(floor(f / n[4].x), n[4].y));
    vec2 p = (where + cell) / n[4].xy;
    s[i] = vec4(texture(first, put(p, n[0])).rgb, texture(second, put(p, n[1])).r);
  }
  vec4 c = mix(s[0], s[1], fract(now));
  float x = smoothstep(0.0, 1.0, c.a / safe(n[5].x));
  vec3 strip = texture(third, put(vec2(x, 0), n[2])).rgb;
  vec3 fire = clamp(dot(n[3].rgb, c.rgb) * strip, 0.0, 1.0) * n[5].y + x * n[5].z;
  return vec4(fire, c.a * n[4].w * 3.0);
}

// Rays that rise around a body.
vec4 rays() {
  float left = 1.0 - n[0].w;
  float x = texture(first, where * n[0].xy + n[0].z * time * vec2(0.01, -0.5)).r;
  x = sat(tint.g * left + x) * (1.0 - sat(2.0 * n[0].w - 1.0)) - n[0].w;
  x = sat(left * 0.1 + x / safe(left));
  x *= texture(first, capped(outward())).g * tint.r;
  return vec4(x * texture(second, vec2(x + n[1].x, n[1].y)).rgb, x * n[1].z) * n[1].w;
}

// A see-through skin, lit by a picture of light.
vec4 ghost() {
  if ((1.0 - lit.y) * 3.0 + texture(third, where).r + n[1].x < 0.5) discard;
  vec3 c = texture(first, capped(bumped(texture(second, where), where))).rgb;
  float low = sat((at.y + n[1].y) * n[1].z);
  return vec4(c * n[0].rgb, low * n[0].a * c.r + tint.r * n[1].w);
}

// Fire along a blade, through three colours.
vec4 breath() {
  float s = sin(radians(n[1].z)), c = cos(radians(n[1].z)), t = n[1].w * time;
  vec2 p = mat2(c, -s, s, c) * ((where + vec2(0, 2.0 * n[1].x)) * n[1].y - 0.5) + 0.5;
  float a = texture(first, put(p + t * vec2(0.1, 0.4), n[0])).r;
  float b = texture(first, put(p + t * vec2(-0.3, 0.8), n[0])).r;
  float d = texture(first, put(p + t * vec2(0.1, 1), n[0])).g;
  float still = texture(first, put(where, n[0])).b;
  float ends = sat((1.0 - lit.y + n[8].y) * n[8].z) * sat((lit.y + n[8].x) * n[8].z);
  float x = sat(ends * (b * (a + b) * d + still) * still * n[8].w);
  vec3 fire = three(x + n[6].w, n[6].xyz, n[7].xyz, n[2].rgb, n[3].rgb, n[4].rgb);
  fire = mix(fire, n[5].rgb, sat(where.y + n[9].x) * n[9].y);
  return vec4(fire, n[7].w) * x;
}

vec4 flash() {
  vec4 s = texture(first, where);
  return vec4(s.r * s.r * n[0].rgb * n[1].x, s.b * n[1].y);
}

// A ring of bent light that runs along a body.
vec4 ring() {
  vec2 p = put(where, n[0]);
  vec3 face = bumped(texture(second, p), p);
  float from = smoothstep(0.0, 1.0, (where.x + 2.0 - n[2].z) / safe(n[2].w));
  float to = smoothstep(0.0, 1.0, (2.0 - where.x - n[2].y) / safe(n[2].w));
  float a = texture(first, p).r * texture(first, where + vec2(n[3].x, 0)).g;
  vec3 c = beyond(refract(-toEye(), face, n[2].x)) * n[1].rgb;
  return vec4(c, min(from, to) * a * n[1].a * tint.a);
}

// Fire that runs along a trail.
vec4 flare() {
  float t = n[2].y * time;
  vec2 m = texture(second, put(lit + vec2(n[2].x, 0), n[1])).rg;
  float x = texture(first, put(where + t * vec2(-0.75, 0.3), n[0])).r;
  x = sat(x + texture(first, put(where + t * vec2(-2, -0.6), n[0])).r);
  x = x * texture(first, put(where + t * vec2(-1.5, -0.5), n[0])).r + m.g;
  x *= m.r * sat((1.0 - where.y) * where.y * 3.0) * tint.a * n[2].z;
  return x * vec4(m.r * texture(third, vec2(x, n[2].w)).rgb, 0.5);
}

// Smoke that turns around its middle.
vec4 swirl() {
  float t = time * n[4].x;
  vec3 s = texture(first, put(t * n[3].zw + swirled(n[4]), n[0])).rgb;
  float a = texture(first, put(t * n[3].xy + where, n[0])).r * 2.667 - 0.1;
  a *= s.r * 1.667 * tint.a * n[5].y * texture(third, put(where, n[2])).b;
  return vec4(texture(second, vec2(max(s.r, s.b) * n[5].x * n[1].x, 0) + n[1].zw).rgb, a);
}

// The same between two colours, and it comes and goes along the surface.
vec4 whirl() {
  float t = time * n[3].x;
  vec3 s = texture(first, put(vec2(0, -0.7 * t) + swirled(n[3]), n[0])).rgb;
  float a = texture(first, put(vec2(0, -t) + where, n[0])).r * 2.667 - 0.1;
  float wave = sin((1.0 - where.y + n[4].x) * n[4].y) - n[5].x;
  a *= (s.r * 1.833 - 0.1) * (wave * (n[4].w - n[4].z) / safe(n[5].y - n[5].x) + n[4].z);
  return vec4(s.r * 0.5 + mix(n[1].rgb, n[2].rgb, s.b), a * tint.r * n[5].z);
}

// A solid, shining liquid.
vec4 brew() {
  vec4 c = texture(first, put(where + n[2].zw * (fract(time / 1000.0) + 1.0), n[0]));
  return c * texture(second, put(where, n[1])).g * n[3].x;
}

// Glass: strong at its rim.
vec4 gem() {
  float edge = 1.0 - dot(outward(), toEye());
  return (n[1].x * n[1].y + edge * (1.0 - n[1].y)) * tint * n[0];
}

// Small lights that come and go where two runs of one picture meet.
vec4 glitter() {
  float x = pow(max(1.0 - dot(outward(), toEye()), 0.0001), n[3].x) * n[3].y;
  x += n[3].z * (1.0 - 2.0 * x);
  vec2 p = put(where, n[0]);
  float m = texture(first, p + time * 0.01 * n[2].xy).r * n[4].x;
  m *= texture(first, p + time * 0.011 * n[2].zw).g * n[4].x;
  m = pow(max(m + texture(first, p).b, 0.0001), n[3].w);
  return vec4(m * x * tint.a * n[1].rgb, 0);
}

// Solid, from a height on.
vec4 nimbus() {
  vec3 c = mix(n[1].rgb, n[2].rgb, texture(first, capped(outward())).r);
  return vec4(c * n[0].rgb, n[0].a) * tint.a * sat((at.y - n[3].x) * n[3].y);
}

vec4 tear() {
  vec3 face = bumped(texture(second, where), where);
  return vec4(texture(first, capped(face)).rgb * n[0].rgb, 1);
}

vec4 ball() {
  vec3 c = texture(first, put(capped(outward()), n[0])).rgb;
  return vec4(c, texture(second, put(where + vec2(0, more.x), n[1])).r * tint.a);
}

vec4 dark() {
  vec2 p = put(where + time * vec2(0.5, 0.25), n[0]);
  float x = texture(first, capped(outward())).g;
  x += texture(first, capped(bumped(texture(second, p), p))).r;
  return vec4(texture(third, vec2(x * n[1].x, 0) + n[1].zw).rgb, x + n[2].x);
}

// Ice on a weapon.
vec4 frost() {
  float light = texture(first, capped(bumped(texture(second, where), where))).b;
  vec2 m = texture(first, where).rg;
  vec3 c = mix(n[0].rgb, n[1].rgb, (light - 0.1) * 0.1 + m.g - 0.1);
  c = c * (c * m.r + 0.1 - c) + c;
  c = clamp(light * n[3].x + light * c * (n[2].rgb - c) + c, 0.0, 1.0);
  return vec4(c + sat(lit.y - n[3].y) * n[0].rgb, 1) * n[3].z;
}

// Ice: its colours come from the angle it is seen at.
vec4 crystal() {
  vec3 v = toEye();
  vec3 face = bumped(texture(first, where), where);
  float seen = dot(face, v);
  float edge = pow(max(1.0 - seen, 0.0001), n[0].y) * n[0].x;
  if (n[0].z > 0.0) edge = 1.0 - edge;
  vec2 p = vec2(v.x, -v.y) + vec2(seen * n[1].x + n[1].y * time, seen);
  vec4 c = texture(second, p) * n[0].w;
  c.a += edge;
  return mix(c, texture(third, capped(face)) * n[1].z, edge) * tint.a;
}

// Light on ice, added to what lies under it.
vec4 sheen() {
  vec2 p = put(where, n[1]);
  vec4 c = texture(third, capped(bumped(texture(second, p), p))) * 2.0;
  return (c + texture(first, put(where, n[0])) - 1.0) * n[2].x * tint.a;
}

// A weapon of light.
vec4 spirit() {
  vec3 face = bumped(texture(first, where), where);
  float edge = 1.0 - max(dot(face, toEye()), 0.0);
  edge *= edge;
  vec3 c = clamp(mix(n[1].rgb, n[0].rgb, edge) * n[3].x, 0.0, 1.0);
  // ponytail: a fixed gray for the engine's light on the part that is solid.
  c = mix(c, vec3(0.5), n[4].x) + clamp(n[2].rgb * n[4].y, 0.0, 1.0);
  float a = (at.y - n[3].w) * max(edge * n[3].y, n[3].z);
  return vec4(c, mix(a, 1.0, n[4].x) * n[4].z);
}

// The glow of one who comes back from the dead: a picture of light through
// three colours.
vec4 revive() {
  vec3 m = texture(third, lit).rgb;
  float there = (m.g - 1.0) * n[4].y + m.b + n[4].x;
  if (there < 0.5) discard;
  float x = texture(first, capped(bumped(texture(second, where), where))).r;
  x = x * mix(1.0, sat(at.y), n[3].z) + sat(4.0 - there * n[4].z);
  vec3 c = runs(x, n[3].xy, n[0].rgb, n[1].rgb, n[2].rgb);
  c += runs(texture(fourth, where).a, n[3].xy, n[0].rgb, n[1].rgb, n[2].rgb) * n[3].w;
  return vec4(c * tint.rgb, x * tint.a);
}

// Fire that eats its way up a sword.
// ponytail: an even light on its metal, and its height counted from the ground.
vec4 kindle() {
  vec4 c = texture(first, put(where, n[0]));
  float x = texture(second, put(lit, n[1])).r;
  float left = sat((pow(max(x * 0.5, 0.0001), 1.0 - more.y) - n[2].x) / safe(n[2].y));
  float high = 1.0 - (at.y * n[3].x + n[3].y);
  float edge = pow(max(1.0 - dot(bumped(texture(fourth, where), where), toEye()), 0.0001), n[3].z);
  vec3 fire = texture(third, vec2(left * (x + high + c.a), n[2].z)).rgb;
  return vec4(c.rgb * 0.5 + fire + edge * n[4].rgb * n[3].w, left);
}

`;

/** The shader of one look. All of them in one would be slow: a card may work
 *  out every branch for every dot. */
export const effectOf = (look: Look) => `${EFFECTS}
void main() {
  result = clamp(${look}(), 0.0, 1.0);
  if (solid) result.a = 1.0;
}`;
