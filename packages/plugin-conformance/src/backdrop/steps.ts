/** The maps and the scenery of the backdrop page, and its steps, by name. */
import type { AssetRef, TileGrid } from "@gwenjs/schema";

/**
 * Eight tiles of 16 pixels, on 4 columns and 2 rows. Each has one colour of its own: red, green,
 * blue, yellow, cyan, magenta, orange, violet. Its top left quarter is that colour, half as bright.
 */
export const SHEET: AssetRef<"image"> = {
  kind: "image",
  key: "backdrop-tiles",
  url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAAAgCAIAAAAt/+nTAAAAZ0lEQVR42u3VsQ0AQQgDQZf2nfk65xvAAUJkK20IupsIWWqrkI4XbLVV9QkAAAAAAKwA064X0kcBAAAAAMANQMPLEaadnvCntnp9YdxhvAAAAAAAwBIwvBw1XXgaNRwHAAAAAAA7wA9Ie3WXf0fv9AAAAABJRU5ErkJggg==",
};

const SIDE = 16;

/** 0 is a hole. The map is not symmetric. */
const gridOf = (columns: number, rows: number): TileGrid => ({
  tiles: Array.from({ length: columns * rows }, (_, at) => {
    const [x, y] = [at % columns, Math.floor(at / columns)];
    return (7 * x + 3 * y + x * y) % 9;
  }),
  mapWidthTiles: columns,
  mapHeightTiles: rows,
  tileSizePx: SIDE,
});

/** `grid` with a tile in each hole. */
const filled = (grid: TileGrid): TileGrid => ({
  ...grid,
  tiles: Array.from(grid.tiles, (tile, at) => tile || 1 + (at % 8)),
});

/** The top left corner of a map whose centre is at (0, 0). */
const centred = ({ mapWidthTiles, mapHeightTiles }: TileGrid): readonly [number, number] => [
  (-mapWidthTiles * SIDE) / 2,
  (-mapHeightTiles * SIDE) / 2,
];

/** Wider than one chunk of the collisions, 16 tiles. */
export const GRID = gridOf(40, 30);

/** `GRID` with a tile in each hole, for the steps that read the gaps. */
export const FULL = filled(GRID);

export const AT = centred(GRID);

/** Too big for one canvas or one buffer of a renderer that draws all of it at once. */
const BIG = filled(gridOf(200, 50));

/** The sheet as a picture of the scenery, read as its eight tiles. */
const PICTURE: TileGrid = {
  tiles: [1, 2, 3, 4, 5, 6, 7, 8],
  mapWidthTiles: 4,
  mapHeightTiles: 2,
  tileSizePx: SIDE,
};

/** The camera of a step, and what its backdrop has that is not by default. */
export interface Shot {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
  readonly turn: number;
  readonly parallax?: readonly [x: number, y: number];
  readonly at?: readonly [x: number, y: number];
  readonly repeat?: "x" | "y" | "both";
}

/** The camera of the `owner-*` steps: (0, 0) of the world at the centre of the view. */
const STILL = { x: 0, y: 0, zoom: 1, turn: 0 } as const;

/**
 * The camera of each step: a place, a zoom, and a turn in radians. The place is whole on `map-*`,
 * and off whole device pixels on `gap-*` and `turn-*`. On `turn-*` it is far from the origin of the
 * world: a map turned around the origin, not around the camera, is then seen. The zoom of
 * `scenery-*` is not whole, and neither is the side of a copy on the screen: far from the first copy,
 * a side rounded once is then seen.
 */
export const STEPS = {
  "map-0.75": { x: 0, y: 0, zoom: 0.75, turn: 0 },
  "map-1": { x: 16, y: -8, zoom: 1, turn: 0 },
  "map-1.5": { x: -35, y: 27, zoom: 1.5, turn: 0 },
  "map-2": { x: 101, y: -53, zoom: 2, turn: 0 },
  "gap-1.5": { x: 0.4, y: -0.3, zoom: 1.5, turn: 0 },
  "gap-3.7": { x: 0.35, y: 0.45, zoom: 3.7, turn: 0 },
  "gap-0.9": { x: 0.3, y: -0.4, zoom: 0.9, turn: 0 },
  "turn-1": { x: 37.3, y: -21.3, zoom: 1, turn: (30 * Math.PI) / 180 },
  "turn-1.5": { x: 37.4, y: -21.4, zoom: 1.5, turn: (50 * Math.PI) / 180 },
  "parallax-1": { x: 100, y: -60, zoom: 1, turn: 0, parallax: [0.5, 0] },
  "parallax-2": { x: 100, y: -60, zoom: 2, turn: 0, parallax: [0.5, 0] },
  "parallax-world-1": { x: 100, y: -60, zoom: 1, turn: 0, parallax: [1, 0.5] },
  "parallax-world-2": { x: 100, y: -60, zoom: 2, turn: 0, parallax: [1, 0.5] },
  // A place `w` of the world seen with the camera `c` is `at = w - c * (1 - parallax)`.
  // Here `w = c + AT`, so `at = AT + c * parallax` = [-20, -440].
  "parallax-aligned": {
    x: 600,
    y: -400,
    zoom: 1,
    turn: 0,
    parallax: [0.5, 0.5],
    at: [-20, -440],
  },
  "scenery-one": { x: 0, y: 0, zoom: 1.3, turn: 0 },
  "scenery-x-before": { x: -10_000, y: 0, zoom: 1.3, turn: 0, repeat: "x" },
  "scenery-x-after": { x: 10_000, y: 0, zoom: 1.3, turn: 0, repeat: "x" },
  "scenery-y-before": { x: 0, y: -10_000, zoom: 1.3, turn: 0, repeat: "y" },
  "scenery-y-after": { x: 0, y: 10_000, zoom: 1.3, turn: 0, repeat: "y" },
  "scenery-both-before": { x: -10_000, y: -10_000, zoom: 1.3, turn: 0, repeat: "both" },
  "scenery-both-after": { x: 10_000, y: 10_000, zoom: 1.3, turn: 0, repeat: "both" },
  // The centre of the view on the top left corner of the big map, then on its bottom right one.
  "big-first": { x: -1600, y: -400, zoom: 1, turn: 0 },
  "big-last": { x: 1600, y: 400, zoom: 1, turn: 0 },
  "owner-left": STILL,
  "owner-asleep": STILL,
  "owner-pooled": STILL,
  "owner-moved": STILL,
  // The last one: a backdrop of the scene that stays would be on the screen of the steps after it.
  "owner-scene": STILL,
} as const satisfies Record<string, Shot>;

export type Step = keyof typeof STEPS;

export const isStep = (name: string): name is Step => Object.hasOwn(STEPS, name);

export const shotOf = (step: Step): Shot => STEPS[step];

/** What the backdrop of a step shows, and where its top left corner is. */
export function layerOf(step: Step): {
  readonly grid: TileGrid;
  readonly at: readonly [x: number, y: number];
} {
  // The default place of a picture: the page gives it none.
  if (step.startsWith("scenery-")) return { grid: PICTURE, at: [0, 0] };
  if (step.startsWith("big-")) return { grid: BIG, at: centred(BIG) };
  if (step.startsWith("map-")) return { grid: GRID, at: AT };
  return { grid: FULL, at: shotOf(step).at ?? AT };
}

/**
 * A pixel, in CSS pixels from the centre of the view, and the tile of the sheet it shows: 0 for the
 * background.
 */
export type Spot = readonly [x: number, y: number, tile: number];

/** A map and a scenery of one owner, then the same pixels once they are gone. */
const OWNED: readonly Spot[] = [
  [-20, -20, 2],
  [-20, 52, 1],
];
const GONE = OWNED.map(([x, y]): Spot => [x, y, 0]);

/** A map of the page, which stays: a renderer that takes all its backdrops away is seen. */
const STAYS: Spot = [-20, -188, 3];
const SHOWN = [...OWNED, STAYS];
const HIDDEN = [...GONE, STAYS];

/** What each screenshot of an `owner-*` step shows. */
export const PLAYS: Readonly<Partial<Record<Step, readonly (readonly Spot[])[]>>> = {
  "owner-left": [SHOWN, HIDDEN],
  "owner-asleep": [SHOWN, HIDDEN, SHOWN],
  "owner-pooled": [SHOWN, HIDDEN, SHOWN],
  "owner-moved": [OWNED, OWNED],
  "owner-scene": [OWNED, GONE],
};
