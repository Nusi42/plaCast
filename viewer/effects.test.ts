import showcase from "../crates/gameart/showcase.json" with { type: "json" };
import { EFFECT_MAPS, EFFECTS, LOOKS, ROWS } from "./effects.ts";

function ok(cond: boolean, what: string): void {
  if (!cond) throw new Error(`FAIL: ${what}`);
}

const listed = Object.entries(showcase.effects);

/** How many places of a list a look's function reads. */
const reads = (body: string, place: RegExp) =>
  Math.max(0, ...[...body.matchAll(place)].map((m) => Number(m[1]) + 1));

for (const look of LOOKS) {
  const [, body] = new RegExp(`\\nvec4 ${look}\\(\\) \\{\\n([^]*?)\\n\\}`).exec(EFFECTS) ?? [];
  ok(body != null, `${look} is a function of the shader`);
  ok(
    listed.some(([, e]) => e.look === look),
    `${look} is the look of a shader of the game`,
  );
  // A place `showcase.json` leaves out would keep what the effect before it had there.
  const numbers = reads(body!, /\bn\[(\d+)\]/g);
  const maps = Math.max(0, ...EFFECT_MAPS.map((m, i) => (body!.includes(`(${m},`) ? i + 1 : 0)));
  const on = Math.max(
    0,
    ...["x", "y", "z", "w"].map((c, i) => (body!.includes(`on.${c}`) ? i + 1 : 0)),
  );
  for (const [shader, e] of listed.filter(([, e]) => e.look === look)) {
    ok(e.numbers.length >= numbers && e.numbers.length <= ROWS, `${shader}: its numbers`);
    // One without a picture is drawn with a white one.
    ok(e.maps.length === maps || e.maps.length === 0, `${shader}: its pictures`);
    ok(e.on.length === on, `${shader}: its switches`);
  }
}
for (const [shader, e] of listed)
  ok((LOOKS as readonly string[]).includes(e.look), `${shader}: the view knows ${e.look}`);
// The wave of what burns is in its tenth row (`waveOf`).
for (const [shader, e] of listed.filter(([, e]) => e.look === "burn"))
  ok(e.numbers.length === 10, `${shader}: its wave`);
// The vertex shader's falling pieces read how many pictures a sheet has.
for (const [shader, e] of listed.filter(([shader]) => shader.startsWith("Unlit/SimpleParticle")))
  ok(e.numbers.length === 4, `${shader}: its sheet`);
