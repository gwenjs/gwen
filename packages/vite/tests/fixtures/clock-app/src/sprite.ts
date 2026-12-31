/**
 * A small sprite function of `#gwen/visual`: it plays a clip in game time. `renderer.ts` is that of
 * the drawing suite.
 */
import { onCleanup } from "@gwenjs/core";
import { onUpdate } from "@gwenjs/core/system";
import type { AssetRef } from "@gwenjs/schema";
import { preloadImage, useImage } from "./renderer";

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
  let time = 0;
  const part = () => {
    const cell = frames[Math.floor(time * fps + 1e-6) % frames.length] ?? 0;
    return [(cell % columns) * w, Math.floor(cell / columns) * h, w, h] as const;
  };
  void preloadImage(image);
  const view = useImage({ image, w: sheet.w, pixelated: sheet.pixelated, frame: part() });
  // This renderer keeps the look of an actor that is despawned.
  onCleanup(() => view.set({ visible: false }));
  onUpdate((dt) => {
    time += dt;
    view.set({ frame: part() });
  });
}
