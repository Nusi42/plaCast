#!/usr/bin/env node
// The README's pictures: the app on free models, never on the game's. The
// page runs in a browser with the app's backend answered here, so the game
// is not needed.
//
//   node scripts/readme-shots.mjs <folder with the KayKit Adventurers GLBs>
//
// The models are KayKit's "Adventurers" by Kay Lousberg (CC0):
// https://github.com/KayKit-Game-Assets/KayKit-Character-Pack-Adventures-1.0,
// in addons/kaykit_character_pack_adventures/Characters/gltf. They are read
// from where they lie and never copied into the repository.

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { createServer } from "vite";

const folder = process.argv[2];
if (!folder) {
  console.error("usage: node scripts/readme-shots.mjs <folder with the GLBs>");
  process.exit(1);
}
const MEDIA = "docs/media";

const server = await createServer({ server: { port: 1431, strictPort: true }, logLevel: "error" });
await server.listen();
const browser = await chromium.launch({ channel: process.env.PLACAST_BROWSER ?? "msedge" });
const page = await browser.newPage({
  viewport: { width: 1280, height: 760 },
  deviceScaleFactor: 1,
});

// The backend: no game on this PC, and a file dialog that picks `window.pick`.
await page.addInitScript(() => {
  window.__TAURI_INTERNALS__ = {
    transformCallback: () => 0,
    invoke: async (command, args) => {
      if (command === "open_file") return window.pick;
      if (command === "read_file") return (await fetch(`/__model/${args.path}`)).arrayBuffer();
      return null;
    },
  };
});
await page.route("**/__model/*", async (route) => {
  const name = decodeURIComponent(route.request().url().split("/").pop());
  await route.fulfill({ body: await readFile(join(folder, name)) });
});
page.on("pageerror", (e) => console.error(e));
await page.goto("http://localhost:1431/");

/** Opens `name` with the parts in `hide` left out, holds `motion` at `share`
 *  of its length. */
async function show(name, motion, share, hide) {
  // Emptied first: the wait below is then for this model, not the last one.
  await page.evaluate((n) => {
    window.pick = n;
    document.querySelector("#motion").replaceChildren();
  }, name);
  await page.click("#open");
  await page.waitForFunction(() => document.querySelector("#motion").options.length > 1);
  await page.selectOption("#motion", { label: motion });
  await page.evaluate((hidden) => {
    for (const label of document.querySelectorAll("#parts label")) {
      const box = label.querySelector("input");
      if (box.checked === hidden.includes(label.textContent)) box.click();
    }
  }, hide);
  await page.evaluate((s) => {
    const frame = document.querySelector("#frame");
    frame.value = String(Math.round(Number(frame.max) * s));
    frame.dispatchEvent(new Event("input"));
  }, share);
  // The view settles over a few frames.
  await page.waitForTimeout(400);
}

// KayKit's characters hold every weapon at once: a game shows one of them.
const knight = ["1H_Sword_Offhand", "Rectangle_Shield", "Round_Shield", "Spike_Shield", "2H_Sword"];
await show("Knight.glb", "1H_Melee_Attack_Slice_Diagonal", 0.45, knight);
await page.evaluate(() => (document.querySelector("#partsBox").open = true));
await page.selectOption("#solid", "0.8");
await page.screenshot({ path: `${MEDIA}/app.png` });

const canvas = page.locator("#view");
for (const [name, motion, share, hide] of [
  [
    "Barbarian.glb",
    "2H_Melee_Attack_Chop",
    0.4,
    ["1H_Axe_Offhand", "Barbarian_Round_Shield", "1H_Axe", "Mug"],
  ],
  ["Mage.glb", "Spellcast_Shoot", 0.5, ["Spellbook", "Spellbook_open", "1H_Wand"]],
  [
    "Rogue_Hooded.glb",
    "Dualwield_Melee_Attack_Stab",
    0.45,
    ["1H_Crossbow", "2H_Crossbow", "Throwable"],
  ],
]) {
  await show(name, motion, share, hide);
  // The middle of the view: where the figure stands.
  const box = await canvas.boundingBox();
  const width = 520;
  await page.screenshot({
    path: `${MEDIA}/${name.replace(".glb", "").toLowerCase()}.png`,
    clip: { x: box.x + (box.width - width) / 2, y: box.y, width, height: box.height },
  });
}

await browser.close();
await server.close();
console.log(`written to ${MEDIA}/`);
