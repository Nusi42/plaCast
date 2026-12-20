// The viewer, drawn in a browser: made-up packs (tests/packs.ts) on the harness
// page (tests/view/), counted by their colours or compared as pictures.
// Run: npm run test:view
import { createHash } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

import { effectOf, LOOKS } from "../viewer/effects.ts";
import { floor, green, leaf, sparks, surface, triangle } from "./packs.ts";

/** A page error fails the test it happened in: a thrown draw leaves a black
 *  picture that a colour count reads as "nothing there yet". */
test.beforeEach(({ page }) => {
  page.on("pageerror", (error) => {
    throw error;
  });
});

/** The harness page, its stage made, showing `model` over `scene`. */
async function show(page: Page, model: Uint8Array | null, scene: Uint8Array | null = null) {
  await page.goto("/");
  await page.waitForFunction(() => "view" in window);
  expect(await page.evaluate(() => window.view.error)).toBeNull();
  await page.evaluate(([m, s]) => window.view.show(m, s), [
    model && [...model],
    scene && [...scene],
  ] as const);
}

const canvas = (page: Page) => page.locator("#view");

/** How many dots of the picture have each colour part between the two. */
async function dots(page: Page, low: number[], high: number[]) {
  const shot = (await canvas(page).screenshot()).toString("base64");
  return page.evaluate(
    async ({ png, low, high }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${png}`;
      await image.decode();
      const flat = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
      flat.drawImage(image, 0, 0);
      const { data } = flat.getImageData(0, 0, image.width, image.height);
      let count = 0;
      for (let i = 0; i < data.length; i += 4)
        if (low.every((v, c) => data[i + c]! >= v && data[i + c]! <= high[c]!)) count++;
      return count;
    },
    { png: shot, low, high },
  );
}

const RED: [number[], number[]] = [
  [60, 0, 0],
  [255, 60, 60],
];
const GREEN: [number[], number[]] = [
  [0, 250, 0],
  [5, 255, 5],
];

// The stage's own programs are made when it is: a vertex and a fragment shader
// that disagree on a uniform's type do not link, and nothing is drawn at all.
test("the stage's own shaders link", async ({ page }) => {
  await page.goto("/");
  await page.waitForFunction(() => "view" in window);
  expect(await page.evaluate(() => window.view.error)).toBeNull();
});

test("a model is drawn, turns, and from the front again is the same picture", async ({ page }) => {
  await show(page, triangle(1, [1, 0, 0]));
  await expect.poll(() => dots(page, ...RED)).toBeGreaterThan(500);
  const look = async () =>
    createHash("sha1")
      .update(await canvas(page).screenshot())
      .digest("hex");
  // The first picture counts once it stays the same.
  let front = "";
  await expect.poll(async () => front === (front = await look())).toBe(true);
  await page.evaluate(() => window.view.move({ turn: 0.75 }));
  await expect.poll(look).not.toBe(front);
  await page.evaluate(() => window.view.front());
  await expect.poll(look).toBe(front);
});

test("a model's sparks are in the air from the first picture on", async ({ page }) => {
  await show(page, triangle(1, [1, 0, 0], [sparks()]));
  await expect.poll(() => dots(page, ...GREEN)).toBeGreaterThan(500);
});

test("a look the graphics card does not take leaves the picture alive", async ({ page }) => {
  await page.addInitScript(() => {
    // Called below with its own `this`: the context the page draws on.
    // eslint-disable-next-line @typescript-eslint/unbound-method -- see above
    const given = WebGL2RenderingContext.prototype.shaderSource;
    WebGL2RenderingContext.prototype.shaderSource = function (shader, text) {
      given.call(this, shader, text.includes("clamp(plain()") ? "not a shader" : text);
    };
  });
  await show(page, triangle(1, [1, 0, 0], [sparks()]));
  const covered = () => dots(page, ...RED);
  await expect.poll(covered).toBeGreaterThan(500);
  // The next frames are drawn, too: turned, the flat model is narrower.
  const front = await covered();
  await page.evaluate(() => window.view.move({ turn: 0.75 }));
  await expect.poll(covered).toBeLessThan(front * 0.9);
});

for (const [over, order] of [
  ["over", 2],
  ["under", 0],
] as const) {
  test(`a scene's glow is drawn ${over} what is see-through, as its order says`, async ({
    page,
  }) => {
    const pane = { ...surface([1, 1, 1, 1]), kind: "clear", order: 1 };
    await show(page, triangle(1, [1, 0, 0]), floor([pane, { ...green(), order }]));
    const glow = () => dots(page, ...GREEN);
    const floorShown = () => dots(page, [90, 90, 90], [255, 255, 255]);
    await expect.poll(order === 2 ? glow : floorShown).toBeGreaterThan(500);
    expect(await (order === 2 ? floorShown : glow)()).toBeLessThan(50);
  });
}

// Each look is a program of its own, made when it is first drawn: one that does
// not compile would show only on the model that has it.
test("every look's shader compiles", async ({ page }) => {
  await page.goto("/");
  const broken = await page.evaluate(
    (shaders) => {
      const gl = document.createElement("canvas").getContext("webgl2")!;
      return shaders.flatMap(([look, text]) => {
        const shader = gl.createShader(gl.FRAGMENT_SHADER)!;
        gl.shaderSource(shader, text!);
        gl.compileShader(shader);
        const fine = gl.getShaderParameter(shader, gl.COMPILE_STATUS) as boolean;
        return fine ? [] : [`${look}: ${gl.getShaderInfoLog(shader)}`];
      });
    },
    LOOKS.map((look) => [look, effectOf(look)]),
  );
  expect(broken).toEqual([]);
});

test("a scene's leaf stands where its fall has brought it", async ({ page }) => {
  await show(page, triangle(1, [1, 0, 0]), leaf());
  // The leaf falls while time runs on, as it does in an app with motion on.
  await page.evaluate(() => (window.view.moving = true));
  await expect.poll(() => dots(page, ...GREEN)).toBeGreaterThan(500);
});

test("a model casts a shadow on a floor without normals", async ({ page }) => {
  await show(page, triangle(1, [1, 0, 0]), floor());
  // From above more of the floor shows.
  await page.evaluate(() => window.view.move({ tilt: -0.9 }));
  // Plain grey: white floor with less light.
  await expect.poll(() => dots(page, [90, 90, 90], [140, 140, 140])).toBeGreaterThan(500);
});
