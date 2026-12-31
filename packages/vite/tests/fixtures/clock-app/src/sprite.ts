/**
 * A small sprite function of `#gwen/visual`: it plays a clip in game time. `renderer.ts` is that of
 * the drawing suite. `?fault=` plants one fault in the clock of the clip, by a name that the
 * renderer does not have.
 */
import { onCleanup, useEngine } from "@gwenjs/core";
import { onUpdate } from "@gwenjs/core/system";
import type { AssetRef } from "@gwenjs/schema";
import { preloadImage, useImage } from "./renderer";

const fault = new URLSearchParams(location.search).get("fault");

interface Sheet {
  readonly image: AssetRef<"image">;
  readonly frame: readonly [w: number, h: number];
  readonly columns: number;
  readonly pixelated: boolean;
  readonly w: number;
  readonly clips: Readonly<
    Record<"run", { readonly frames: readonly number[]; readonly fps: number }>
  >;
}

export function useSprite(sheet: Sheet, clip: "run"): void {
  const {
    image,
    frame: [w, h],
    columns,
  } = sheet;
  const { frames, fps } = sheet.clips[clip];
  const born = useEngine().time.timeScale;
  let [time, atZero] = [0, 0];
  const part = () => {
    const cell = frames[Math.floor(time * fps + 1e-6) % frames.length] ?? 0;
    return [(cell % columns) * w, Math.floor(cell / columns) * h, w, h] as const;
  };
  void preloadImage(image);
  const view = useImage({ image, w: sheet.w, pixelated: sheet.pixelated, frame: part() });
  // This renderer keeps the look of an actor that is despawned.
  onCleanup(() => view.set({ visible: false }));
  onUpdate((dt) => {
    // "still": the clip never moves.
    let step = fault === "still" ? 0 : dt;
    // Born at speed 0, the clip goes on for 60 steps of 1/60 s, then keeps its cell.
    if ((fault === "at-0" || fault === "wall") && born === 0 && atZero++ < 60) step = 1 / 60;
    // Born at speed 0.5, it goes on as at speed 1.
    if ((fault === "half" || fault === "wall") && born === 0.5) step = dt / 0.5;
    time += step;
    view.set({ frame: part() });
  });
}
