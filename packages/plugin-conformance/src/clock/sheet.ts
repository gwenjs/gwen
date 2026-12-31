/** The sheet of `clockPage` and its cases, read by the page and by `checkClock`. */
import type { AssetRef } from "@gwenjs/schema";
import type { Rgb } from "../drawing/cases.js";

/** The sheet the page gives to `play`: one plain colour a cell, and the clip "run". */
export interface ClockSheet {
  readonly image: AssetRef<"image">;
  /** Width and height of one cell, in pixels of the picture. */
  readonly frame: readonly [w: number, h: number];
  /** Cells on one line of the picture. */
  readonly columns: number;
  readonly pixelated: boolean;
  /** The width of the sprite on the screen. Its height keeps the shape of a cell. */
  readonly w: number;
  readonly clips: Readonly<
    Record<"run", { readonly frames: readonly number[]; readonly fps: number }>
  >;
}

/** The colour of each cell, in the order of the sheet: far from each other, white and black. */
export const COLOURS: readonly Rgb[] = [
  [255, 0, 0],
  [0, 255, 0],
  [0, 0, 255],
  [255, 255, 0],
  [0, 255, 255],
  [255, 0, 255],
];

export const SHEET: ClockSheet = {
  image: {
    kind: "image",
    key: "clock-cells",
    url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAICAIAAAAwSesQAAAAJ0lEQVR42mP4z8CAFTGQKPH/PwNWxIBDAofy/wyjDhp10KiDRpqDAFEfPd95SR0lAAAAAElFTkSuQmCC",
  },
  frame: [8, 8],
  columns: COLOURS.length,
  pixelated: true,
  w: 64,
  clips: { run: { frames: [...COLOURS.keys()], fps: 4 } },
};

/**
 * The speed of each case, and the game time its clip runs for, in seconds. A target is 0.075 s
 * after the start of a cell of 0.25 s, so the last time of a case, up to 0.1 s more, is far from
 * a change of cell. There, a clip at half or twice the speed, or that never moves, shows another
 * cell. The clip of `speed-1` starts again once.
 */
export const CASES = [
  { name: "speed-1", speed: 1, target: 1.825 },
  { name: "speed-half", speed: 0.5, target: 0.825 },
  { name: "speed-0", speed: 0, target: 0 },
] as const;

/** The fewest steps of a case: 60 steps of 1/60 s are a second, four cells of the clip. */
export const STEPS = 60;

/** The cell of "run" after `seconds` of game time. The margin makes up for a sum of steps. */
export function cellAt(seconds: number): number {
  const { frames, fps } = SHEET.clips.run;
  return frames[Math.floor(seconds * fps + 1e-6) % frames.length] ?? 0;
}
