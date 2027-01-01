/** The drawing cases as data, and the geometry that says what they must look like. */
import type { BoxLook, HexColor, ImageLook } from "@gwenjs/schema";
import {
  SHEET,
  SVG_BANDS,
  SVG_SHEET,
  SVG_SIZED,
  TINY,
  isMix,
  pictureOf,
  pixelOf,
  type Paint,
  type PictureLook,
  type Sheet,
} from "./pictures.js";

export const DRAWING_VIEWPORT = { width: 800, height: 1120 } as const;
/** A case has one square of this side, five in a row, or a band of the square of another. */
const CELL = 160;
/** The height of a band. It is as wide as a cell. */
const BAND = 40;
const [RED, BLUE, GREEN] = ["#c81e5a", "#1e5ac8", "#1ea05a"] as const;

/** What a picture gets besides its file. */
type PictureStyle = Partial<Omit<ImageLook, "image">>;

/**
 * A box or a picture. `set` is what its `set` gets, once every look of the actor exists, and
 * `later` what it gets once the look was on the screen.
 */
export type Look = BoxEntry | PictureEntry;

interface BoxEntry {
  readonly box: BoxLook;
  readonly set?: Partial<BoxLook>;
  readonly later?: Partial<BoxLook>;
  readonly image?: never;
}

interface PictureEntry {
  readonly image: PictureLook;
  readonly set?: PictureStyle;
  readonly later?: PictureStyle;
  readonly box?: never;
}

export interface Actor {
  readonly looks: readonly Look[];
  /** From the centre of the cell. Absent: the actor has no 2D transform. */
  readonly at?: readonly [x: number, y: number];
  readonly turn?: number;
  readonly scale?: readonly [x: number, y: number];
  /**
   * "woke" sleeps, then wakes. "reused" is released, then acquired `again`. "under" is an actor of
   * the scene under the page, which sleeps.
   */
  readonly state?: "sleep" | "woke" | "pool" | "modal-pool" | "reused" | "under";
  /** The second life: where the actor moves, and the new colour of its boxes. */
  readonly again?: { readonly at: readonly [x: number, y: number]; readonly color: HexColor };
}

export interface Case {
  readonly name: string;
  readonly actors: readonly Actor[];
  /** From the centre of the cell: the colour there is also computed from the data. */
  readonly points: readonly (readonly [x: number, y: number])[];
  /** Instead of a cell: a band of the cell of case `of`, its middle `y` from that of the cell. */
  readonly band?: readonly [of: string, y: number];
}

const box = (
  w: number,
  h: number,
  color: HexColor,
  more?: Partial<BoxLook>,
  set?: Partial<BoxLook>,
): BoxEntry => ({ box: { w, h, color, ...more }, ...(set && { set }) });
const pic = (image: Sheet, more?: PictureStyle, set?: PictureStyle): PictureEntry => ({
  image: { image, pixelated: true, ...more },
  ...(set && { set }),
});
/** `look`, given `order` once it was on the screen. */
const raised = (look: Look, order: number): Look => ({ ...look, later: { order } });
const actor = (looks: Look[], more?: Omit<Actor, "looks">): Actor => ({
  at: [0, 0],
  ...more,
  looks,
});
/** A look that must not be there, then one that must: a page that draws nothing fails. */
const absent = (name: string, state: NonNullable<Actor["state"]>): Case => ({
  name,
  actors: [actor([box(60, 60, RED)], { state }), actor([box(20, 20, BLUE)])],
  // prettier-ignore
  points: [[0, 0], [20, 0]],
});
const one = (name: string, points: Case["points"], ...looks: Look[]): Case => ({
  name,
  actors: [actor(looks)],
  points,
});
/** One look in a band of the cell of `of`: it changes by its `later`. */
const late = (name: string, of: string, y: number, points: Case["points"], look: Look): Case => ({
  ...one(name, points, look),
  band: [of, y],
});

/**
 * A released actor with no transform, at the centre of the screen: `anchorY` puts its look in the
 * band, should the renderer still draw it. A control look is beside it.
 */
const bare = (name: string, y: number, state: "pool" | "modal-pool", anchorY: number): Case => ({
  name,
  band: ["no-transform", y],
  actors: [
    { looks: [box(20, 20, RED, { anchor: [0.5, anchorY] })], state },
    actor([box(20, 20, BLUE)], { at: [40, 0] }),
  ],
  // prettier-ignore
  points: [[0, 0], [40, 0]],
});

/**
 * `image` stretched, in a band of `size`: the whole file at a ratio of 4, then a square of it at a
 * ratio of 2. A draw that keeps the ratio of the file fails both.
 */
const stretched = (name: string, y: number, image: Sheet): Case => ({
  name,
  band: ["size", y],
  actors: [
    actor([pic(image, { w: 80, h: 20 })], { at: [-35, 0] }),
    actor([pic(image, { frame: [0, 0, 20, 20], w: 60, h: 30 })], { at: [45, 0] }),
  ],
  // prettier-ignore
  points: [[-65, -5], [-20, 5], [30, -8], [50, 7]],
});

const [WIDE, TALL] = [
  { w: 80, h: 40 },
  { w: 120, h: 60 },
];
const BLUISH = "#8080ff";
/**
 * The angle of a 3 4 5 triangle: at density 1 and 2, no pixel centre of a picture of `WIDE` is
 * then nearer than 0.1 device px to a texel border. WebGL2 promises 1/16 for a corner.
 */
const TURN = Math.atan(3 / 4);
/** Points of an actor turned by `TURN`, and of texels of 30 by 30. */
// prettier-ignore
const TURNED: Case["points"] = [[-18, -26], [18, 26], [30, 10], [-30, -10]];
// prettier-ignore
const FOUR: Case["points"] = [[-45, -15], [-15, -15], [15, 15], [45, 15]];

/**
 * In the order of the cells, then those that have a band. `no-transform` is the eighteenth: the
 * centre of the screen.
 */
// prettier-ignore
export const CASES: readonly Case[] = [
  { name: "size", points: [[-35, 0], [57, 0], [-35, 18]], actors: [
    actor([box(40, 24, RED)], { at: [-35, 0] }),
    actor([box(20, 20, BLUE, {}, { w: 50, h: 30 })], { at: [35, 0] }),
  ] },
  one("anchor", [[20, 15], [-20, -15], [20, -15]],
    box(40, 30, RED, { anchor: [0, 0] }), box(40, 30, BLUE, { anchor: [1, 1] })),
  one("anchor-outside", [[0, -45], [40, 0], [0, 0]],
    box(40, 30, RED, { anchor: [0.5, 2] }), box(40, 30, BLUE, { anchor: [-0.5, 0.5] })),
  one("order", [[0, 0], [20, 0], [0, 20]],
    box(60, 30, RED, { order: 2 }), box(30, 60, BLUE, { order: 1 })),
  one("opacity", [[0, 0], [20, 0], [0, 25]],
    box(30, 60, BLUE), box(60, 40, RED, { opacity: 0.5 })),
  one("visible", [[0, 0], [20, 0], [0, 20]],
    box(60, 40, RED, { visible: false }), box(40, 60, GREEN, {}, { visible: false }),
    box(20, 20, BLUE)),
  one("round", [[0, 0], [36, 0], [36, 20]], box(80, 50, RED, { round: true })),
  { name: "rotation", points: [[0, 0], [26, 15], [26, -15]], actors: [
    actor([box(90, 30, RED)], { turn: Math.PI / 6 }),
  ] },
  { name: "scale", points: [[25, 0], [0, 15]], actors: [
    actor([box(30, 40, RED)], { scale: [2, 0.5] }),
  ] },
  absent("sleep", "sleep"),
  absent("pool", "pool"),
  absent("modal-pool", "modal-pool"),
  one("equal-order", [[0, 0], [20, 0], [0, 20]],
    box(60, 30, RED, { order: 1 }, { order: 1 }), box(30, 60, BLUE, { order: 1 })),
  one("half-order", [[0, 0], [20, 0], [0, 20]],
    box(20, 20, BLUE, { order: 1 }), box(70, 20, GREEN, { order: 0.5 }),
    box(50, 50, RED, { order: 0 })),
  one("picture-frame", [[-20, -20], [20, -20], [-20, 20], [20, 20]],
    pic(SHEET, { frame: [10, 0, 20, 20], w: 80, h: 80 })),
  one("picture-flip-x", [[-30, -10], [30, -10], [-30, 10], [30, 10]],
    pic(SHEET, { ...WIDE, flipX: true })),
  one("picture-flip-y", [[-30, -10], [-30, 10], [30, -10], [30, 10]],
    pic(SHEET, { ...WIDE, flipY: true })),
  { name: "no-transform", points: [[0, 0], [25, 0]], actors: [{ looks: [box(40, 40, GREEN)] }] },
  { name: "picture-tint",
    points: [[-30, -40], [-10, -40], [10, -40], [30, -40], [-30, 20], [30, 40]], actors: [
      actor([pic(SHEET, { ...WIDE, tint: BLUISH })], { at: [0, -30] }),
      actor([pic(SHEET, { ...WIDE, tint: "#ffffff" })], { at: [0, 30] }),
    ] },
  one("picture-opacity", [[-30, -10], [30, 10]], pic(SHEET, { ...WIDE, opacity: 0.5 })),
  one("picture-repeat", [[-35, -15], [-5, -15], [5, -15], [35, 15], [-35, 15]],
    pic(SHEET, { ...WIDE, repeat: [40, 20] })),
  one("picture-anchor", [[10, -30], [30, -30], [10, -10], [-30, 10], [-10, 10], [-30, 30]],
    pic(SHEET, { frame: [0, 0, 20, 20], w: 40, h: 40, anchor: [0, 1], flipX: true }),
    pic(SHEET, { frame: [20, 0, 20, 20], w: 40, h: 40, anchor: [1, 0], flipY: true })),
  { name: "picture-rotation", points: TURNED, actors: [
    actor([pic(SHEET, WIDE)], { turn: TURN }),
  ] },
  { name: "picture-scale", points: [[-30, -15], [30, 15], [30, -15], [-30, 15]], actors: [
    actor([pic(SHEET, { w: 40, h: 20 })], { scale: [2, 3] }),
  ] },
  one("picture-pixelated", FOUR, pic(TINY, TALL)),
  one("picture-smooth", FOUR, pic(TINY, { ...TALL, pixelated: false })),
  // In front of a box, then behind one: each look is created before the one it must cover or not.
  { name: "picture-order",
    points: [[-38, -5], [-38, 20], [-60, -5], [38, 0], [25, -25], [12, 5]], actors: [
      actor([pic(SHEET, { w: 60, h: 30, order: 2 }), box(30, 60, RED, { order: 1 })],
        { at: [-38, 0] }),
      actor([box(60, 30, RED, { order: 2 }), pic(SHEET, { w: 40, h: 60, order: 1 })],
        { at: [38, 0] }),
    ] },
  one("reorder", [[0, 0], [20, 0], [0, 20]],
    raised(box(60, 30, RED, { order: 1 }), 3), box(30, 60, BLUE, { order: 2 })),
  one("picture-reorder", [[-5, -5], [20, -5], [0, 20]],
    raised(pic(SHEET, { w: 60, h: 30, order: 1 }), 3), box(30, 60, BLUE, { order: 2 })),
  { name: "tint-turned", points: TURNED, actors: [
    actor([pic(TINY, { ...WIDE, tint: BLUISH })], { turn: TURN }),
  ] },
  { name: "size-none", points: [[-10, -30], [10, -30], [-15, 25], [15, 35]], actors: [
    actor([pic(SHEET, { frame: [0, 0, 30, 10] })], { at: [0, -30] }),
    actor([pic(SHEET)], { at: [0, 30] }),
  ] },
  { name: "size-side", points: [[-20, -35], [20, -35], [-30, 20], [30, 40]], actors: [
    actor([pic(SHEET, { frame: [0, 0, 20, 10], w: 60 })], { at: [0, -35] }),
    actor([pic(SHEET, { h: 40 })], { at: [0, 30] }),
  ] },
  { name: "size-repeat",
    points: [[-38, -43], [22, -38], [-8, -3], [8, 3], [-8, 27], [8, 53]], actors: [
      actor([pic(SHEET, { repeat: [20, 10], w: 80 })], { at: [0, -40] }),
      actor([pic(SHEET, { repeat: [20, 10] })]),
      actor([pic(SHEET, { repeat: [20, 10], h: 30 })], { at: [0, 40] }),
    ] },
  { name: "size-set", points: [[-20, -47], [20, -33], [-10, 20], [10, 20], [10, 40]], actors: [
    actor([pic(SHEET, { w: 20 }, { w: 60 })], { at: [0, -40] }),
    actor([pic(SHEET, { frame: [0, 0, 40, 20], w: 40 }, { frame: [0, 0, 20, 20] })],
      { at: [0, 30] }),
  ] },
  // No size, `w` and `h`, a frame, a repeat. The anchor of the first keeps a box of 300 by 150, what
  // the browser gives the file, in this cell or off the screen: the cell is at the bottom right.
  { name: "picture-svg",
    points: [[-45, -55], [-15, -45], [32, -50], [62, -30], [-50, 10], [-30, 30], [55, 25], [65, 55]],
    actors: [
      actor([pic(SVG_SHEET, { anchor: [0, 0] })], { at: [-50, -60] }),
      actor([pic(SVG_SHEET, { w: 60, h: 40 })], { at: [40, -40] }),
      actor([pic(SVG_SHEET, { frame: [10, 0, 20, 20], w: 40, h: 40 })], { at: [-40, 20] }),
      actor([pic(SVG_SHEET, { repeat: [40, 20], w: 80, h: 40 })], { at: [30, 40] }),
    ] },
  bare("pool-no-transform", -60, "pool", 3.5),
  bare("modal-pool-no-transform", 60, "modal-pool", -2.5),
  { name: "woke", band: ["sleep", 60], points: [[0, 0], [40, 0]], actors: [
    actor([box(20, 20, RED)], { state: "woke" }),
    actor([box(20, 20, BLUE)], { at: [40, 0] }),
  ] },
  { name: "reused", band: ["pool", 60], points: [[-30, 0], [10, 0], [50, 0]], actors: [
    actor([box(20, 20, RED, { opacity: 0.5 })],
      { at: [-30, 0], state: "reused", again: { at: [10, 0], color: GREEN } }),
    actor([box(20, 20, BLUE)], { at: [50, 0] }),
  ] },
  { name: "scene-sleep", band: ["modal-pool", -60], points: [[0, 0], [40, 0]], actors: [
    actor([box(20, 20, RED)], { state: "under" }),
    actor([box(20, 20, BLUE)], { at: [40, 0] }),
  ] },
  { ...one("picture-frame-repeat", [[-30, -10], [-10, -10], [10, 10], [30, 10]],
    pic(SHEET, { frame: [20, 0, 20, 10], repeat: [40, 20], w: 80, h: 40 })),
    band: ["half-order", 60] },
  late("picture-late-size", "order", -60, [[-22, -10], [22, 10]],
    { ...pic(SHEET, { w: 40 }), later: { w: 60 } }),
  late("picture-late-frame", "order", 60, [[-8, -12], [8, 12]],
    { ...pic(SHEET, { w: 32 }), later: { frame: [0, 0, 20, 20] } }),
  late("picture-late-opacity", "opacity", -60, [[-22, -10], [22, 10]],
    { ...pic(SHEET, { w: 60, h: 30 }), later: { opacity: 0.5 } }),
  late("picture-late-tint", "opacity", 60, [[-22, -10], [22, 10]],
    { ...pic(SHEET, { w: 60, h: 30 }), later: { tint: BLUISH } }),
  late("box-late-size", "visible", -60, [[0, 0], [25, 12]],
    { ...box(40, 20, RED), later: { w: 60, h: 30 } }),
  late("box-late-color", "visible", 60, [[0, 0], [25, 12]],
    { ...box(60, 30, RED), later: { color: GREEN } }),
  stretched("picture-svg-stretch", -60, SVG_SIZED),
  stretched("picture-svg-bands", 60, SVG_BANDS),
];

/** The centre of the cell or of the band of case `index`, in CSS pixels of the screen. */
export function centreOf(index: number): readonly [x: number, y: number] {
  const band = CASES[index]?.band;
  const cell = band ? CASES.findIndex((each) => each.name === band[0]) : index;
  return [((cell % 5) + 0.5) * CELL, (Math.floor(cell / 5) + 0.5) * CELL + (band?.[1] ?? 0)];
}

/** What case `index` owns, in CSS pixels of the screen. Each pixel of the screen has one owner. */
export function areaOf(
  index: number,
): readonly [left: number, top: number, right: number, bottom: number] {
  const [x, y] = centreOf(index);
  const { name, band } = CASES[index] ?? {};
  if (band) return [x - CELL / 2, y - BAND / 2, x + CELL / 2, y + BAND / 2];
  // The last cell case also owns the cells left after it, to the right edge of the screen.
  const last = index === CASES.filter((each) => !each.band).length - 1;
  const right = last ? DRAWING_VIEWPORT.width : x + CELL / 2;
  // The cell, without the bands that other cases have in it.
  const taken = CASES.flatMap(({ band: other }) => (other && other[0] === name ? [other[1]] : []));
  const top = Math.max(-CELL / 2, ...taken.filter((at) => at < 0).map((at) => at + BAND / 2));
  const bottom = Math.min(CELL / 2, ...taken.filter((at) => at > 0).map((at) => at - BAND / 2));
  return [x - CELL / 2, y + top, right, y + bottom];
}

/** The points of case `index`, in CSS pixels of the screen. */
export function pointsOf(index: number): readonly (readonly [x: number, y: number])[] {
  const [cx, cy] = centreOf(index);
  return (CASES[index]?.points ?? []).map(([x, y]) => [cx + x, cy + y]);
}

/** A look on the screen: placed at (x, y), turned, scaled, then drawn from (left, top). */
export type Shape = {
  readonly x: number;
  readonly y: number;
  readonly turn: number;
  readonly sx: number;
  readonly sy: number;
  readonly left: number;
  readonly top: number;
  readonly w: number;
  readonly h: number;
  readonly alpha: number;
  readonly order: number;
  readonly round: boolean;
} & (
  | { readonly color: HexColor; readonly picture?: never }
  | { readonly picture: Paint; readonly color?: never }
);

/** What case `index` shows, from back to front. The sort keeps the order of creation. */
export function shapesOf(index: number): readonly Shape[] {
  const [cx, cy] = centreOf(index);
  const shapes = (CASES[index]?.actors ?? []).flatMap((each) => {
    const { looks, turn = 0, scale: [sx, sy] = [1, 1], state, again } = each;
    if (state === "sleep" || state === "pool" || state === "modal-pool" || state === "under") {
      return [];
    }
    const at = again?.at ?? each.at;
    const x = at ? cx + at[0] : DRAWING_VIEWPORT.width / 2;
    const y = at ? cy + at[1] : DRAWING_VIEWPORT.height / 2;
    const placed = (
      look: Pick<BoxLook, "anchor" | "opacity" | "visible" | "order">,
      w: number,
      h: number,
    ) => {
      const { anchor: [ax, ay] = [0.5, 0.5], opacity = 1, visible = true, order = 0 } = look;
      const alpha = visible ? opacity : 0;
      return { x, y, turn, sx, sy, left: -ax * w, top: -ay * h, w, h, alpha, order };
    };
    return looks.map((look): Shape => {
      if (look.image) {
        const merged = { ...look.image, ...look.set, ...look.later };
        const { w, h, picture } = pictureOf(merged, merged.tint && rgbOf(merged.tint));
        return { ...placed(merged, w, h), round: false, picture };
      }
      const merged = {
        ...look.box,
        ...look.set,
        ...look.later,
        ...(again && { color: again.color }),
      };
      const { w, h, color, round = false } = merged;
      return { ...placed(merged, w, h), round, color };
    });
  });
  return shapes.filter((shape) => shape.alpha > 0).sort((a, b) => a.order - b.order);
}

/** (x, y) from the corner (left, top) of `shape`, in CSS pixels of a shape of scale 1. */
function localOf(shape: Shape, x: number, y: number): [u: number, v: number] {
  const [cos, sin] = [Math.cos(shape.turn), Math.sin(shape.turn)];
  return [
    ((x - shape.x) * cos + (y - shape.y) * sin) / shape.sx - shape.left,
    ((y - shape.y) * cos - (x - shape.x) * sin) / shape.sy - shape.top,
  ];
}

/** From (x, y) to the edge of `shape`, in CSS pixels of a shape of scale 1; negative inside. */
export function distanceTo(shape: Shape, x: number, y: number): number {
  const [u, v] = localOf(shape, x, y);
  const [a, b] = [shape.w / 2, shape.h / 2];
  if (!shape.round) return Math.max(-u, u - shape.w, -v, v - shape.h);
  const k = Math.hypot((u - a) / a, (v - b) / b);
  return k === 0 ? -Math.min(a, b) : ((k - 1) * k) / Math.hypot((u - a) / a ** 2, (v - b) / b ** 2);
}

/** Whether `rgb` at (x, y) is a mix that an opaque smooth picture of `shapes` may show there. */
export const mixedAt = (
  shapes: readonly Shape[],
  x: number,
  y: number,
  rgb: Rgb,
  tolerance: number,
): boolean =>
  shapes.some(
    (shape) =>
      shape.picture?.pixelated === false &&
      distanceTo(shape, x, y) < 0 &&
      isMix(shape.picture, shape.w, shape.h, ...localOf(shape, x, y), rgb, tolerance),
  );

export type Rgb = readonly [r: number, g: number, b: number];

export const rgbOf = (color: HexColor): Rgb => [
  Number.parseInt(color.slice(1, 3), 16),
  Number.parseInt(color.slice(3, 5), 16),
  Number.parseInt(color.slice(5, 7), 16),
];

/** `top` over `under` at `alpha`. */
export const over = (under: Rgb, top: Rgb, alpha: number): Rgb => [
  Math.round(under[0] + (top[0] - under[0]) * alpha),
  Math.round(under[1] + (top[1] - under[1]) * alpha),
  Math.round(under[2] + (top[2] - under[2]) * alpha),
];

export function colourAt(shapes: readonly Shape[], x: number, y: number, background: Rgb): Rgb {
  return shapes.reduce<Rgb>((colour, shape) => {
    if (distanceTo(shape, x, y) >= 0) return colour;
    const top = shape.picture
      ? pixelOf(shape.picture, shape.w, shape.h, ...localOf(shape, x, y))
      : rgbOf(shape.color);
    return over(colour, top, shape.alpha);
  }, background);
}
