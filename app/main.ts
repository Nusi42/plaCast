// The one page: a list of the models of the game on this PC, the view, and
// the pose to export. Everything shown is read from the user's own install.

import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { isBody, posedParts, triangles } from "../viewer/export.ts";
import { glb, type Pixels, png, readGltf } from "../viewer/gltf.ts";
import { base, onBed, placing, printable, SINK, stl, threeMf } from "../viewer/print.ts";
import { type Pack, type PackPart, readPack } from "../viewer/pack.ts";
import { boundView, FRONT, Stage, type View } from "../viewer/stage.ts";
import { styledTips } from "./tip.ts";

const TURN = { drag: 0.01, tilt: 0.005 };
const ZOOM = 0.0012;
const LONGEST_FRAME = 0.1;
/** Millimetres: how high a base stands. */
const BASE_HIGH = 3;
const GAME_KEY = "placast.game";
const PLAY_ICON =
  '<svg viewBox="0 0 16 16" width="14" height="14"><path d="M4 2.5v11l9-5.5z" fill="currentColor"/></svg>';
const PAUSE_ICON =
  '<svg viewBox="0 0 16 16" width="14" height="14"><path d="M3.5 2.5h3v11h-3zM9.5 2.5h3v11h-3z" fill="currentColor"/></svg>';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const list = $<HTMLUListElement>("models");
const search = $<HTMLInputElement>("search");
const count = $<HTMLParagraphElement>("count");
const note = $<HTMLParagraphElement>("note");
const canvas = $<HTMLCanvasElement>("view");
const variant = $<HTMLSelectElement>("variant");
const sceneSelect = $<HTMLSelectElement>("scene");
const motion = $<HTMLSelectElement>("motion");
const play = $<HTMLButtonElement>("play");
const frame = $<HTMLInputElement>("frame");
const frameText = $<HTMLOutputElement>("frameText");
const height = $<HTMLInputElement>("height");
const all = $<HTMLInputElement>("all");
const baseSlider = $<HTMLInputElement>("base");
const solid = $<HTMLInputElement>("solid");
const formats = [...document.querySelectorAll<HTMLInputElement>('input[name="format"]')];
const format = () => formats.find((f) => f.checked)?.value ?? "3mf";
const partsBox = $<HTMLDetailsElement>("partsBox");
const partList = $<HTMLUListElement>("parts");
const exportButton = $<HTMLButtonElement>("export");
const sizeText = $<HTMLSpanElement>("sizeText");

let game: string | null = localStorage.getItem(GAME_KEY);
let models: string[] = [];
/** Bundle → the character's name, where the game on this PC keeps one. */
let names: Record<string, string> = {};
let bundle: string | null = null;
let model: Pack | null = null;
/** What the file is named after: the model's own name. */
let modelName = "model";
let playing = true;
// Counts the reads: an answer that a newer pick overtook is dropped.
let asked = 0;

const stage = new Stage(canvas);
styledTips();

const say = (text: string) => (note.textContent = text);
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

function look(to: Partial<View>): void {
  stage.view = boundView({ ...stage.view, ...to });
}

function showList(): void {
  const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
  const label = (m: string) => names[m] ?? m;
  const shown = models
    .filter((m) => words.every((w) => `${label(m)} ${m}`.toLowerCase().includes(w)))
    .sort((a, b) => label(a).localeCompare(label(b)));
  list.replaceChildren(
    ...shown.map((name) => {
      const li = document.createElement("li");
      li.textContent = label(name);
      li.title = name;
      li.setAttribute("aria-selected", String(name === bundle));
      li.onclick = () => void pickBundle(name);
      return li;
    }),
  );
  count.textContent = `${shown.length} of ${models.length} models`;
}

function fill(select: HTMLSelectElement, options: [string, string][]): void {
  select.replaceChildren(
    ...options.map(([value, text]) =>
      Object.assign(document.createElement("option"), { value, textContent: text }),
    ),
  );
}

async function openGame(build: string): Promise<void> {
  say("Reading the game's files… The first time on a PC this can take a minute.");
  try {
    const found = await invoke<{
      models: string[];
      scenes: string[];
      names?: Record<string, string>;
    }>("lists", { build });
    game = build;
    localStorage.setItem(GAME_KEY, build);
    models = found.models;
    names = found.names ?? {};
    fill(sceneSelect, [["", "None"], ...found.scenes.map((s): [string, string] => [s, s])]);
    showList();
    say(models.length ? "Pick a model on the left." : "No models found in this folder.");
  } catch (e) {
    say(`The game's files could not be read: ${message(e)}`);
  }
}

async function pickBundle(name: string): Promise<void> {
  bundle = name;
  showList();
  if (!game) return;
  const mine = ++asked;
  say("Reading…");
  try {
    const names = await invoke<string[]>("prefabs", { build: game, bundle: name });
    if (mine !== asked) return;
    fill(
      variant,
      names.map((n): [string, string] => [n, n]),
    );
    variant.disabled = names.length < 2;
    if (names[0]) await loadModel(names[0]);
    else say("This bundle holds no model.");
  } catch (e) {
    if (mine === asked) say(`Not readable: ${message(e)}`);
  }
}

async function loadModel(name: string): Promise<void> {
  if (!game || !bundle) return;
  const mine = ++asked;
  try {
    const bytes = await invoke<ArrayBuffer>("model", { build: game, bundle, name });
    if (mine !== asked) return;
    showModel(readPack(bytes), name);
  } catch (e) {
    if (mine === asked) say(`Not readable: ${message(e)}`);
  }
}

/** Shows `pack` with its list of parts, each one to leave out. */
function showModel(pack: Pack, name: string): void {
  model = pack;
  modelName = name;
  stage.setModel(pack);
  stage.view = FRONT;
  fill(motion, motionOptions(pack));
  setMotion();
  // One line per name: a sword made of three pieces is one sword.
  const names = Map.groupBy(pack.parts, (part) => part.name);
  partList.replaceChildren(
    ...[...names].map(([name, parts]) => {
      const box = Object.assign(document.createElement("input"), {
        type: "checkbox",
        checked: true,
      });
      box.onchange = () => {
        parts.forEach((part) => stage.hide(part, !box.checked));
        showSize();
      };
      const label = document.createElement("label");
      label.append(box, name);
      const li = document.createElement("li");
      li.append(label);
      return li;
    }),
  );
  partsBox.hidden = names.size < 2;
  say("");
}

function motionOptions(pack: Pack): [string, string][] {
  let idle = 0;
  let move = 0;
  return pack.motions.map((m, i) => [
    String(i),
    m.name ?? (m.battle ? `Move ${++move}` : `Idle ${++idle}`),
  ]);
}

/** Shows the picked motion: playing, or held at the slider's frame. */
function setMotion(): void {
  const m = model?.motions[Number(motion.value)];
  frame.max = String(Math.max(0, (m?.frames ?? 1) - 1));
  frame.value = "0";
  stage.play(m?.battle ? Number(motion.value) : null);
  setPlaying(true);
}

function setPlaying(on: boolean): void {
  playing = on;
  play.innerHTML = on ? PAUSE_ICON : PLAY_ICON;
  play.setAttribute("aria-label", on ? "Pause" : "Play");
  const m = model?.motions[Number(motion.value)];
  stage.held = on || !m ? null : m.first + Number(frame.value);
  // While it plays the slider stands still, so no frame is named.
  showSize();
  frameText.textContent = on || !m ? "" : `${Number(frame.value) + 1} / ${Number(frame.max) + 1}`;
}

async function decode(bytes: Uint8Array, mime: string): Promise<Pixels> {
  const picture = await createImageBitmap(new Blob([bytes.slice()], { type: mime }), {
    premultiplyAlpha: "none",
    colorSpaceConversion: "none",
  });
  const canvas = new OffscreenCanvas(picture.width, picture.height);
  const draw = canvas.getContext("2d")!;
  draw.drawImage(picture, 0, 0);
  const { data } = draw.getImageData(0, 0, picture.width, picture.height);
  return { width: picture.width, height: picture.height, data: new Uint8Array(data.buffer) };
}

/** The parts that go into the file, in the pose the slider holds. */
function posedNow(pack: Pack) {
  const m = pack.motions[Number(motion.value)];
  const pose = m ? m.first + Number(frame.value) : 0;
  const shown = (part: PackPart) => !stage.isHidden(part) && (all.checked || isBody(part));
  return posedParts(pack, pose, shown);
}

/** Width, depth and height in mm of the figure as it would be exported now:
 *  Height fixes only the last, and an animal is longer than it is tall. */
function showSize(): void {
  const figure = model ? triangles(posedNow(model)) : new Float32Array();
  if (!figure.length) return void (sizeText.textContent = "");
  const low = [Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity];
  for (let c = 0; c < figure.length; c++) {
    low[c % 3] = Math.min(low[c % 3]!, figure[c]!);
    high[c % 3] = Math.max(high[c % 3]!, figure[c]!);
  }
  const [x, y, z] = [0, 1, 2].map((k) => high[k]! - low[k]!);
  const mm = (n: number) => Math.round((n * Number(height.value)) / y!);
  sizeText.textContent = `${mm(x!)} wide, ${mm(z!)} deep, ${height.value} high (mm)`;
}

async function exportModel(): Promise<void> {
  if (!model) return;
  const parts = posedNow(model);
  const figure = triangles(parts);
  if (!figure.length) return void say("Nothing solid to export.");
  const mm = Math.min(1000, Math.max(10, Number(height.value) || 34));
  const wide = Number(baseSlider.value) < SMALLEST_BASE ? 0 : Number(baseSlider.value);
  const at = placing(figure, mm, wide ? BASE_HIGH - SINK : 0);
  const plate = wide ? [{ name: "base", triangles: base(wide, BASE_HIGH) }] : [];
  const kind = format();
  let file: Uint8Array;
  if (kind === "glb") {
    const pictures = new Map<number, Uint8Array>();
    for (const { part } of parts) {
      const map = part.material.map;
      const pixels = map == null || pictures.has(map) ? null : stage.texturePixels(map);
      if (pixels) pictures.set(map!, await png(pixels, part.material.kind === "body"));
    }
    file = glb(model, parts, at, pictures, plate);
  } else {
    let body = onBed(figure, at);
    const wall = Number(solid.value);
    if (wall) {
      say("Making it solid… This takes a few seconds.");
      // Lets the note show before the work holds the page.
      await new Promise((done) => {
        setTimeout(done, 30);
      });
      body = printable(body, wall);
    }
    const objects = [{ name: modelName, triangles: body }, ...plate];
    if (kind === "3mf") file = await threeMf(objects);
    else {
      const joined = new Float32Array(objects.reduce((n, p) => n + p.triangles.length, 0));
      let o = 0;
      for (const p of objects) {
        joined.set(p.triangles, o);
        o += p.triangles.length;
      }
      file = new Uint8Array(stl(joined));
    }
  }
  const name =
    `${modelName}-${motion.selectedOptions[0]?.textContent ?? ""}-${Number(frame.value) + 1}.${kind}`
      .replace(/[\s/\\:*?"<>|]+/g, "")
      .toLowerCase();
  try {
    const to = await invoke<string | null>("save", file, { headers: { name } });
    say(to ? `Saved to ${to}` : "");
  } catch (e) {
    say(`Not saved: ${message(e)}`);
  }
}

async function openFile(): Promise<void> {
  const path = await invoke<string | null>("open_file");
  if (!path) return;
  const mine = ++asked;
  say("Reading…");
  try {
    const bytes = new Uint8Array(await invoke<ArrayBuffer>("read_file", { path }));
    const pack = await readGltf(bytes, decode);
    if (mine !== asked) return;
    bundle = null;
    showList();
    fill(variant, []);
    variant.disabled = true;
    showModel(
      pack,
      path
        .split(/[\\/]/)
        .pop()!
        .replace(/\.[^.]*$/, ""),
    );
  } catch (e) {
    if (mine === asked) say(`Not readable: ${message(e)}`);
  }
}

/** A slider that snaps to the usual sizes when near one, with its value beside it. */
function slider(input: HTMLInputElement, show: (value: number) => string, snap: number): void {
  const ticks = [...(input.list?.options ?? [])].map((o) => Number(o.value));
  const out = $<HTMLOutputElement>(`${input.id}Text`);
  const update = () => {
    const value = Number(input.value);
    const near = ticks.find((t) => Math.abs(t - value) <= snap);
    if (near !== undefined) input.value = String(near);
    out.value = show(Number(input.value));
  };
  input.addEventListener("input", update);
  update();
}

/** Below this a base is too small to hold a figure: the slider's left end is none. */
const SMALLEST_BASE = 15;
slider(height, (mm) => `${mm} mm`, 2);
height.addEventListener("input", showSize);
all.addEventListener("change", showSize);
slider(baseSlider, (mm) => (mm < SMALLEST_BASE ? "None" : `${mm} mm`), 2);
baseSlider.addEventListener("change", () => {
  if (Number(baseSlider.value) < SMALLEST_BASE) baseSlider.value = "0";
});
slider(solid, (mm) => (mm ? `${mm.toFixed(1)} mm` : "Off"), 0.05);
for (const f of formats) f.onchange = () => (solid.disabled = format() === "glb");

const aboutBox = $<HTMLDialogElement>("aboutBox");
$<HTMLButtonElement>("about").onclick = () => aboutBox.showModal();
getVersion().then(
  (v) => ($<HTMLSpanElement>("version").textContent = v),
  () => {},
);

search.oninput = showList;
variant.onchange = () => void loadModel(variant.value);
motion.onchange = setMotion;
play.onclick = () => setPlaying(!playing);
frame.oninput = () => setPlaying(false);
exportButton.onclick = () => void exportModel();
$<HTMLButtonElement>("open").onclick = () => void openFile();
sceneSelect.onchange = async () => {
  if (!sceneSelect.value || !game) return stage.setScene(null);
  try {
    stage.setScene(
      readPack(await invoke<ArrayBuffer>("scene", { build: game, name: sceneSelect.value })),
    );
  } catch (e) {
    say(`Scene not readable: ${message(e)}`);
  }
};
$<HTMLButtonElement>("game").onclick = async () => {
  const picked = await invoke<string | null>("choose_game");
  if (picked) await openGame(picked);
  else say("That folder holds no game. Pick the one with the game's program in it.");
};

canvas.addEventListener(
  "wheel",
  (e) => {
    e.preventDefault();
    look({ zoom: stage.view.zoom * Math.exp(-e.deltaY * ZOOM) });
  },
  { passive: false },
);
canvas.onpointerdown = (e) => canvas.setPointerCapture(e.pointerId);
canvas.onpointermove = (e) => {
  if (!e.buttons) return;
  const v = stage.view;
  if (e.shiftKey || e.buttons === 4) {
    const scale = stage.dragScale / canvas.clientHeight;
    look({ x: v.x + e.movementX * scale, y: v.y - e.movementY * scale });
  } else look({ turn: v.turn + e.movementX * TURN.drag, tilt: v.tilt + e.movementY * TURN.tilt });
};
canvas.ondblclick = () => (stage.view = FRONT);

let last = performance.now();
requestAnimationFrame(function draw(now) {
  if (playing) stage.run(Math.min((now - last) / 1000, LONGEST_FRAME));
  last = now;
  stage.draw();
  requestAnimationFrame(draw);
});

const start = game ?? (await invoke<string | null>("find_game"));
if (start) await openGame(start);
else say("The game was not found. Choose its folder with the button at the top left.");
