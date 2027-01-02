/** The maps and the scenery of the backdrop page, and its steps, by name. */
import type { AssetRef, BackdropHandle, BackdropStyle, TileGrid, TilesLook } from "@gwenjs/schema";

/**
 * Eight tiles of 16 pixels, on 4 columns and 2 rows. Each has one colour of its own: red, green,
 * blue, yellow, cyan, magenta, orange, violet. Its top left quarter is that colour, half as bright.
 */
export const SHEET: AssetRef<"image"> = {
  kind: "image",
  key: "backdrop-tiles",
  url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAAAgCAIAAAAt/+nTAAAAZ0lEQVR42u3VsQ0AQQgDQZf2nfk65xvAAUJkK20IupsIWWqrkI4XbLVV9QkAAAAAAKwA064X0kcBAAAAAMANQMPLEaadnvCntnp9YdxhvAAAAAAAwBIwvBw1XXgaNRwHAAAAAAA7wA9Ie3WXf0fv9AAAAABJRU5ErkJggg==",
};

/** The colour of the looks that some steps show: not white, black, or a colour of the sheet. */
export const LOOK = "#808080";

/** A picture of `LOOK` alone. */
export const WITNESS: AssetRef<"image"> = {
  kind: "image",
  key: "backdrop-look",
  url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAD0lEQVR4nGNowAEYhpYEAILzYAGc7g8kAAAAAElFTkSuQmCC",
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

/** `SHEET` with 8 grey pixels more, the part of a tile: at its right, then at its bottom. */
const WIDE: AssetRef<"image"> = {
  kind: "image",
  key: "backdrop-wide",
  url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEgAAAAgCAIAAAA+KKknAAAAbElEQVR42u3VsREAMQgDQZX2nUHnfANSQOCI81wIY29klWSbkB4vVMk24+twBAwYMGDATsBGu14vJAAwYMCAAQPmYFr+iGG60tX1yTbtC+PVaQMYMGDAgN2GLX/E2S7EF/mW48CAAQMG7DbsBwbj9abvC6gQAAAAAElFTkSuQmCC",
};
const HIGH: AssetRef<"image"> = {
  kind: "image",
  key: "backdrop-high",
  url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAAAoCAIAAADBrGu+AAAAcklEQVR42u3VsQ0AMQhDUY+WzWBzbgFcIERx0kcujZJXoZDalImOFyLUpqqPAAAAAADACjDN9YL7KAAAAAAAuAFoeDlMO9wT8dSmso+ph6kXAAAAAABYAoaXo6YLqVGGdQAAAAAAsATkzwcAAAAAAKzmAzCBdcSiOt3ZAAAAAElFTkSuQmCC",
};

/**
 * A map of a `wrong-*` step: what it changes of the right one, `PICTURE`, and the tile that each of
 * its first cells shows in production, row after row, 0 for none.
 */
type Faulty = readonly [Partial<TileGrid>, readonly number[], AssetRef<"image">?];

/** The maps of a `wrong-*` step side by side, the right one first, and the spots they show. */
function wrongStep(faulty: readonly Faulty[], ...also: readonly Spot[]) {
  // A renderer that draws nothing does not pass.
  const maps: readonly Faulty[] = [[{}, [1, 2, 3, 4, 5, 6, 7, 8]], ...faulty];
  const looks = maps.map(([change, , image = SHEET], n): TilesLook => {
    const grid = { ...PICTURE, ...change };
    return { image, pixelated: true, at: [100 * n - 300, 0], grid };
  });
  const spots = maps.flatMap(([, shows], n) =>
    shows.map((tile, at): Spot => {
      // A tile is read in its bottom right quarter, no tile near the top left corner of its cell,
      // where the part of a tile would be.
      const inset = tile ? 12 : 4;
      const x = 100 * n - 300 + (at % 4) * SIDE;
      return [x + inset, Math.floor(at / 4) * SIDE + inset, tile];
    }),
  );
  return { looks, spots: [...spots, ...also] };
}

/** A map that has a wrong side: nothing at its place. */
const none = (change: Partial<TileGrid>): Faulty => [change, [0]];

/** A map whose second number is not one of a tile. */
const holed = (second: number): Faulty => [{ tiles: [1, second, 3, 4, 5, 6, 7, 8] }, [1, 0, 3]];

/** A map of `image`, whose tile 9 would be the part of a tile. */
const partOf = (image: AssetRef<"image">): Faulty => [
  { tiles: [5, 9, 3, 4, 1, 2, 7, 8] },
  [5, 0],
  image,
];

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

/** The camera of the other steps: (0, 0) of the world at the centre of the view. */
const STILL = { x: 0, y: 0, zoom: 1, turn: 0 } as const;

const WRONG_STEPS = {
  // The last place read is up and left of the map whose tiles are -16 wide, where its sign puts it.
  "wrong-side": wrongStep(
    [
      none({ mapWidthTiles: 0 }),
      none({ mapWidthTiles: -4 }),
      // A fraction: a height below 1 gives no row, with no check of it too.
      none({ mapHeightTiles: 1.5 }),
      none({ tileSizePx: 0 }),
      none({ tileSizePx: -16 }),
      none({ tileSizePx: 15.5 }),
    ],
    [188, -12, 0],
  ),
  "wrong-length": wrongStep([
    [{ tiles: [1, 2, 3, 4, 5, 6] }, [1, 2, 3, 4, 5, 6, 0, 0]],
    [{ tiles: [1, 2, 3, 4, 5, 6, 7, 8, 1, 2, 3, 4] }, [1, 2, 3, 4, 5, 6, 7, 8, 0, 0, 0, 0]],
  ]),
  "wrong-number": wrongStep([holed(-2), holed(2.5)]),
  // The last tile of the picture, then the number above it.
  "wrong-above": wrongStep([[{ tiles: [8, 9, 3, 4, 5, 6, 7, 8] }, [8, 0]]]),
  "wrong-picture": wrongStep([partOf(WIDE), partOf(HIGH)]),
};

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
  "order-front": STILL,
  "order-same": STILL,
  "order-style": STILL,
  "early-set": STILL,
  "split-early": STILL,
  "split-late": STILL,
  "wrong-side": STILL,
  "wrong-length": STILL,
  "wrong-number": STILL,
  "wrong-above": STILL,
  "wrong-picture": STILL,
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

/** What each `wrong-*` step makes. */
export const WRONG: Readonly<Partial<Record<Step, ReturnType<typeof wrongStep>>>> = WRONG_STEPS;

/** A backdrop of an `order-*` step: a map of one tile, or the sheet as a scenery without one. */
export interface Piece {
  readonly tile?: number;
  /** Its top left corner. */
  readonly x: number;
  readonly y: number;
  readonly style: BackdropStyle;
  /** What `set` gives it after the first screenshot. */
  readonly after?: Parameters<BackdropHandle["set"]>[0];
}

export interface Laid {
  /** Looks of 64 high, their middle on the line `y` 0: a box, or a picture. */
  readonly looks?: readonly {
    readonly x: number;
    readonly w: number;
    readonly picture?: boolean;
  }[];
  readonly pieces: readonly Piece[];
}

/**
 * A pixel, in CSS pixels from the centre of the view, and what it shows: a tile of the sheet, 0 for
 * the background, a look, or "some" picture that is not read. `part` is the opacity of the tile over
 * the look.
 */
export type Spot = readonly [x: number, y: number, shows: number | "look" | "some", part?: number];

/**
 * The pairs of `order-same`: two maps half over each other, the first one made at `x`, their
 * orders, and the tile in front.
 */
const PAIRS = [
  { x: -200, first: [2, 0.5], last: [3, 0], above: 2 },
  { x: -80, first: [4, -1], last: [5, -2], above: 4 },
  { x: 40, first: [6, 1], last: [7, 1], above: 7 },
] as const;

/** A scenery then a map half over it, both at 160. `above` is the tile in front. */
const MIXED = [
  { y: -200, front: false, scenery: 1, map: 0, above: 3 },
  { y: 100, front: true, scenery: 0, map: 1, above: 2 },
] as const;

const SAME: Laid = {
  pieces: MIXED.flatMap(({ y, front, scenery, map }): Piece[] => [
    ...PAIRS.flatMap(({ x, first, last }): Piece[] => [
      { tile: first[0], x, y, style: { front, order: first[1] } },
      { tile: last[0], x: x + 32, y, style: { front, order: last[1] } },
    ]),
    { x: 160, y, style: { front, order: scenery } },
    { tile: 2, x: 192, y, style: { front, order: map } },
  ]),
};

/** Each winner where the two are, pairs first, then each backdrop where it is alone. */
const ABOVE: readonly Spot[] = [
  ...MIXED.flatMap(({ y }) => PAIRS.map(({ x, above }): Spot => [x + 44, y + 12, above])),
  ...MIXED.map(({ y, above }): Spot => [204, y + 12, above]),
  // Of two, the one made first is read at its left, the other at its right. No tile: tile 1.
  ...SAME.pieces.map(({ tile = 1, x, y }, at): Spot => [x + (at % 2 ? 44 : 12), y + 12, tile]),
];

/** What each `order-*` step makes. */
export const LAID: Readonly<Partial<Record<Step, Laid>>> = {
  // A back backdrop with a higher `order` than the looks, and a front one with a lower one.
  "order-front": {
    looks: [
      { x: -100, w: 64 },
      { x: 36, w: 64, picture: true },
    ],
    pieces: [
      { tile: 2, x: -68, y: -32, style: { order: 5 } },
      { tile: 2, x: 4, y: -32, style: { order: 5 } },
      { tile: 3, x: -132, y: -32, style: { front: true, order: -5 } },
      { tile: 3, x: 68, y: -32, style: { front: true, order: -5 } },
    ],
  },
  "order-same": SAME,
  "order-style": {
    looks: [{ x: -200, w: 416 }],
    pieces: [
      { tile: 4, x: -200, y: -32, style: { front: true, opacity: 0.5 }, after: { opacity: 0 } },
      { tile: 2, x: -120, y: -32, style: { front: true, opacity: 0 }, after: { opacity: 1 } },
      { tile: 6, x: -40, y: -32, style: { front: true, visible: false }, after: { visible: true } },
      { tile: 8, x: 40, y: -32, style: { front: true }, after: { visible: false } },
      // After `set`, the two have one order: the one made last is in front.
      { tile: 1, x: 120, y: -32, style: { front: true, order: 1 }, after: { order: 0 } },
      { tile: 3, x: 152, y: -32, style: { front: true, order: 0 } },
    ],
  },
};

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

/** Two viewports side by side. The camera of the right one is 200 higher: it shows all lower. */
const SPLIT: readonly Spot[] = [
  [308, 196, 2],
  [-300, -4, 2],
  // Each viewport is cut at its sides: nothing of one is in the other.
  [30, -4, 0],
  [-30, 196, 0],
  [-200, 72, "look"],
  [200, 272, "look"],
];

/** What each screenshot of a step shows. No spot: the picture is held, and nothing is drawn. */
export const PLAYS: Readonly<Partial<Record<Step, readonly (readonly Spot[])[]>>> = {
  // Over the looks first, the back backdrops before the front ones. Then each one alone.
  "order-front": [
    [
      [48, -20, "look"],
      [-56, -20, "look"],
      [-88, -20, 3],
      [80, -20, 3],
      [-24, -20, 2],
      [16, -20, 2],
    ],
  ],
  "order-same": [ABOVE],
  "order-style": [
    [
      [-188, -20, 4, 0.5],
      [-108, -20, "look"],
      [-28, -20, "look"],
      [52, -20, 8],
      [164, -20, 1],
    ],
    [
      [-188, -20, "look"],
      [-108, -20, 2],
      [-28, -20, 6],
      [52, -20, "look"],
      [164, -20, 3],
    ],
  ],
  // Then at the place of the last `set`, and at no place given before it.
  "early-set": [
    [],
    [
      [-268, -184, 0],
      [132, -184, 0],
      [0, 116, "some"],
    ],
  ],
  "split-early": [SPLIT],
  "split-late": [
    [
      [-100, -4, 2],
      [108, -4, 2],
      [0, 72, "look"],
    ],
    SPLIT,
  ],
  "wrong-side": [WRONG_STEPS["wrong-side"].spots],
  "wrong-length": [WRONG_STEPS["wrong-length"].spots],
  "wrong-number": [WRONG_STEPS["wrong-number"].spots],
  "wrong-above": [WRONG_STEPS["wrong-above"].spots],
  "wrong-picture": [WRONG_STEPS["wrong-picture"].spots],
  "owner-left": [SHOWN, HIDDEN],
  "owner-asleep": [SHOWN, HIDDEN, SHOWN],
  "owner-pooled": [SHOWN, HIDDEN, SHOWN],
  "owner-moved": [OWNED, OWNED],
  "owner-scene": [OWNED, GONE],
};
