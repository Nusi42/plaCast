// The page the viewer tests draw on (tests/view.spec.ts): one canvas, one
// Stage, and `window.view` to show packs and move the eye. It draws every
// frame, as an app does, and runs time on only while `moving` is set.
import { readPack } from "../../viewer/pack.ts";
import { boundView, FRONT, Stage, type View } from "../../viewer/stage.ts";

/** What a test may do with the view. */
export type Harness = {
  /** Why the stage could not be made; null when it was. */
  error: string | null;
  /** Shows a model and a scene (pack bytes), or nothing, from the front. */
  show(model: number[] | null, scene: number[] | null): void;
  /** Moves the eye by these amounts, within the view's bounds. */
  move(by: Partial<View>): void;
  /** The view from the front again. */
  front(): void;
  /** Whether time runs on. */
  moving: boolean;
};

declare global {
  interface Window {
    view: Harness;
  }
}

const canvas = document.getElementById("view") as HTMLCanvasElement;
const packOf = (bytes: number[] | null) => (bytes ? readPack(new Uint8Array(bytes).buffer) : null);

let stage: Stage | null = null;
let error: string | null = null;
try {
  stage = new Stage(canvas);
} catch (e) {
  error = e instanceof Error ? e.message : String(e);
}

window.view = {
  error,
  moving: false,
  show(model, scene) {
    if (!stage) return;
    stage.setModel(packOf(model));
    stage.setScene(packOf(scene));
    stage.view = FRONT;
  },
  move(by) {
    if (!stage) return;
    const v = stage.view;
    stage.view = boundView({
      turn: v.turn + (by.turn ?? 0),
      tilt: v.tilt + (by.tilt ?? 0),
      zoom: v.zoom * (by.zoom ?? 1),
      x: v.x + (by.x ?? 0),
      y: v.y + (by.y ?? 0),
    });
  },
  front() {
    if (stage) stage.view = FRONT;
  },
};

const LONGEST_FRAME = 0.1;
let last = performance.now();
requestAnimationFrame(function draw(now) {
  if (stage) {
    if (window.view.moving) stage.run(Math.min((now - last) / 1000, LONGEST_FRAME));
    stage.draw();
  }
  last = now;
  requestAnimationFrame(draw);
});
