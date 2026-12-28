/**
 * What a game asks a renderer to draw. Types only: no byte at run time. A package that a game
 * installs must export them again: under strict pnpm, a game cannot import `@gwenjs/schema`.
 *
 * @module
 */
import type { AssetRef } from "./assets.js";

/**
 * `#rgb` or `#rrggbb`, checked at `useBox`, `useImage` and `set`. A value typed `HexColor` or
 * `BoxLook` first is checked for its `#` only. A function that forwards a colour keeps the check:
 * `function box<const C extends HexColor>(look: BoxLook<C>)`.
 */
export type HexColor = `#${string}`;

type HexDigit =
  | ("0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9")
  | ("a" | "b" | "c" | "d" | "e" | "f" | "A" | "B" | "C" | "D" | "E" | "F");

type ThreeDigits<S extends string> = S extends `${infer A}${infer B}${infer C}`
  ? A extends HexDigit
    ? B extends HexDigit
      ? C extends HexDigit
        ? true
        : false
      : false
    : false
  : false;

type IsHex<S extends string> = S extends `#${infer A}${infer B}${infer C}${infer Rest}`
  ? ThreeDigits<`${A}${B}${C}`> extends true
    ? Rest extends ""
      ? true
      : ThreeDigits<Rest>
    : false
  : false;

/** `S` when it is a hex colour, or when only its `#` is known. */
type Exact<S extends string> = `#${string}` extends S
  ? S
  : IsHex<S> extends true
    ? S
    : { readonly "write #rgb or #rrggbb": S };

/** What every look has. All of it can change with `set`. */
export interface VisualStyle {
  /** Size in world units: at camera zoom 1, one unit is one CSS pixel. */
  readonly w?: number;
  readonly h?: number;
  /** The point of the look put on the actor, from 0 to 1. Default: the centre. */
  readonly anchor?: readonly [x: number, y: number];
  /** Higher is in front. For equal orders, the look made last is in front. */
  readonly order?: number;
  readonly opacity?: number;
  readonly visible?: boolean;
}

/** A box of one colour. */
export interface BoxLook<C extends HexColor = HexColor> extends VisualStyle {
  readonly w: number;
  readonly h: number;
  readonly color: C & Exact<C>;
  /** An ellipse in the box. */
  readonly round?: boolean;
}

/** One picture, or one part of it. */
export interface ImageLook<C extends HexColor = HexColor> extends VisualStyle {
  readonly image: AssetRef<"image">;
  /** The part to draw, in pixels of the file. */
  readonly frame?: readonly [x: number, y: number, w: number, h: number];
  /** Fills the box with copies, each of this size in world units. */
  readonly repeat?: readonly [w: number, h: number];
  /** Mirrors the picture. The box does not move. */
  readonly flipX?: boolean;
  readonly flipY?: boolean;
  /** Multiplies the colours of the picture. */
  readonly tint?: (C & Exact<C>) | undefined;
  /** Keeps hard pixels. Fixed for the life of the look. */
  readonly pixelated?: boolean;
}

/** A look that is drawn. `set` changes the fields it is given. */
export interface VisualHandle<L extends BoxLook | ImageLook> {
  set<const C extends HexColor | (HexColor & { readonly "write #rgb or #rrggbb": never })>(
    change: Partial<L extends ImageLook ? ImageLook<C> : BoxLook<C>>,
  ): void;
}

/**
 * What `#gwen/visual` exports. `useBox` and `useImage` are called in the factory of an actor.
 *
 * - A look follows the drawn pose of the actor (place, rotation, scale). No call per frame.
 * - Without a camera, (0, 0) is the centre of the screen at zoom 1.
 * - Nothing is drawn while the actor sleeps or waits in a pool.
 * - A renderer knows nothing about animation.
 */
export interface VisualEntry {
  readonly useBox: <
    const C extends HexColor | (HexColor & { readonly "write #rgb or #rrggbb": never }),
  >(
    look: BoxLook<C>,
  ) => VisualHandle<BoxLook>;
  readonly useImage: <
    const C extends HexColor | (HexColor & { readonly "write #rgb or #rrggbb": never }),
  >(
    look: ImageLook<C>,
  ) => VisualHandle<ImageLook>;
  /** Loads a picture before it is drawn. */
  readonly preloadImage: (image: AssetRef<"image">) => Promise<void>;
}

/** What `#gwen/hud` exports: a text fixed on the screen. */
export interface HudEntry {
  readonly useHudText: (
    name: string,
    corner: "top-left" | "top-right",
  ) => { set(text: string): void };
}

/** What an actor tells its look. */
export interface LookSubject<S extends string = string> {
  /** What the actor does now, in the words of its author: `idle`, `run`. */
  readonly state: S;
  readonly facing: -1 | 1;
  /** Size of the actor in world units. */
  readonly w: number;
  readonly h: number;
  /** The place of the actor among the others. */
  readonly order?: number;
}

/**
 * How an actor is drawn: a function run in the factory of the actor. `Look<"idle" | "run">` knows
 * these two states, so it does not fit an actor that also says `jump`.
 */
export interface Look<S extends string = string> {
  (subject: LookSubject<S>): void;
  /** Pictures to have before the scene starts. */
  readonly images?: readonly AssetRef<"image">[];
}
