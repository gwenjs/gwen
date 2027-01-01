/** The map of the backdrop page and its steps, by name. */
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

const [COLUMNS, ROWS, SIDE] = [40, 30, 16];

/** 0 is a hole. The map is not symmetric, and wider than one chunk of the collisions, 16 tiles. */
export const GRID: TileGrid = {
  tiles: Array.from({ length: COLUMNS * ROWS }, (_, at) => {
    const [x, y] = [at % COLUMNS, Math.floor(at / COLUMNS)];
    return (7 * x + 3 * y + x * y) % 9;
  }),
  mapWidthTiles: COLUMNS,
  mapHeightTiles: ROWS,
  tileSizePx: SIDE,
};

/** `GRID` with a tile in each hole, for the steps that read the gaps. */
export const FULL: TileGrid = {
  ...GRID,
  tiles: Array.from(GRID.tiles, (tile, at) => tile || 1 + (at % 8)),
};

/** The top left corner of the map: its centre is at (0, 0). */
export const AT = [(-COLUMNS * SIDE) / 2, (-ROWS * SIDE) / 2] as const;

/**
 * The camera of each step: a place, a zoom, and a turn in radians. The place is whole on `map-*`,
 * and off whole device pixels on the others. On `turn-*` it is far from the origin of the world: a
 * map turned around the origin, not around the camera, is then seen.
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
} as const;

export type Step = keyof typeof STEPS;

export const isStep = (name: string): name is Step => Object.hasOwn(STEPS, name);
