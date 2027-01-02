/** `checkLook` refuses, in development, a number of a look that a renderer would draw wrong. */
import {
  GwenError,
  type AssetRef,
  type BoxLook,
  type HexColor,
  type ImageLook,
} from "@gwenjs/schema";
import { describe, expect, it } from "vitest";
import { checkLook } from "../src/index.js";

type Composable = "useBox" | "useImage";
type Look = Parameters<typeof checkLook>[1];

/** Each field with a number, and a look that holds `value` there. */
const COMMON: readonly (readonly [string, (value: number) => Look])[] = [
  ["w", (value) => ({ w: value })],
  ["h", (value) => ({ h: value })],
  ["anchor.x", (value) => ({ anchor: [value, 0.5] })],
  ["anchor.y", (value) => ({ anchor: [0.5, value] })],
  ["order", (value) => ({ order: value })],
  ["opacity", (value) => ({ opacity: value })],
];
const SIDES: readonly (readonly [string, (value: number) => Look])[] = [
  ["frame.w", (value) => ({ frame: [0, 0, value, 8] })],
  ["frame.h", (value) => ({ frame: [0, 0, 8, value] })],
  ["repeat.w", (value) => ({ repeat: [value, 8] })],
  ["repeat.h", (value) => ({ repeat: [8, value] })],
];
const PICTURE: readonly (readonly [string, (value: number) => Look])[] = [
  ...COMMON,
  ["frame.x", (value) => ({ frame: [value, 0, 8, 8] })],
  ["frame.y", (value) => ({ frame: [0, value, 8, 8] })],
  ...SIDES,
];

const NON_FINITE = (["useBox", "useImage"] as const).flatMap((composable) =>
  (composable === "useBox" ? COMMON : PICTURE).flatMap(([field, look]) =>
    [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY].map(
      (value) => [composable, field, value, look(value)] as const,
    ),
  ),
);

const EMPTY_SIDES = SIDES.flatMap(([field, look]) =>
  [0, -1].map((value) => [field, value, look(value)] as const),
);

const NEGATIVE_PICTURE: readonly (readonly [string, string, Look])[] = [
  ["w", "flipX", { w: -40 }],
  ["h", "flipY", { h: -40 }],
];

const TAKEN: readonly (readonly [string, Composable, Look])[] = [
  ["a box w of 0", "useBox", { w: 0 }],
  ["a box h of 0", "useBox", { h: 0 }],
  ["a picture w of 0", "useImage", { w: 0 }],
  ["a picture h of 0", "useImage", { h: 0 }],
  ["a negative box w", "useBox", { w: -40 }],
  ["a negative box h", "useBox", { h: -40 }],
  ["a negative frame x", "useImage", { frame: [-8, 0, 8, 8] }],
  ["a negative frame y", "useImage", { frame: [0, -8, 8, 8] }],
  ...(["useBox", "useImage"] as const).flatMap((composable) => [
    [`an anchor outside, ${composable}`, composable, { anchor: [-1, 2] }] as const,
    [`an order of -1, ${composable}`, composable, { order: -1 }] as const,
    [`an order of 2, ${composable}`, composable, { order: 2 }] as const,
    [`an opacity of -1, ${composable}`, composable, { opacity: -1 }] as const,
    [`an opacity of 2, ${composable}`, composable, { opacity: 2 }] as const,
    [
      `undefined fields, ${composable}`,
      composable,
      {
        w: undefined,
        h: undefined,
        anchor: undefined,
        order: undefined,
        opacity: undefined,
        frame: undefined,
        repeat: undefined,
      },
    ] as const,
    [`absent fields, ${composable}`, composable, {}] as const,
  ]),
];

/** What the check throws on `look`. `undefined` when it takes it. */
function thrownOn(composable: Composable, look: Look): unknown {
  try {
    checkLook(composable, look);
  } catch (error) {
    return error;
  }
  return undefined;
}

/** In development `look` is refused with each of `words`; in production it is taken. */
function expectRefused(composable: Composable, look: Look, ...words: string[]): void {
  const error = thrownOn(composable, look);
  if (!__GWEN_DEV__) {
    expect(error).toBeUndefined();
    return;
  }
  expect(error).toBeInstanceOf(GwenError);
  expect(error).toMatchObject({ code: "RENDERER:LOOK_INVALID" });
  for (const text of words) expect(String(error)).toContain(text);
}

describe("checkLook", () => {
  it.each(NON_FINITE)("non finite: %s %s = %s", (composable, field, value, look) => {
    expectRefused(composable, look, `${composable}: ${field} is ${String(value)}.`);
  });

  it.each(EMPTY_SIDES)("useImage refuses the side %s = %s", (field, value, look) => {
    expectRefused(
      "useImage",
      look,
      `useImage: ${field} is ${String(value)}. Give a number over 0.`,
    );
  });

  it.each(NEGATIVE_PICTURE)("useImage refuses a negative %s and says %s", (field, flip, look) => {
    expectRefused("useImage", look, `useImage: ${field} is -40.`, flip);
  });

  it.each(TAKEN)("takes: %s", (_name, composable, look) => {
    expect(thrownOn(composable, look)).toBeUndefined();
  });

  it("checks a whole look and the change of a set", () => {
    const image: AssetRef<"image"> = { kind: "image", key: "hero", url: "hero.png" };
    const box: BoxLook = {
      w: 40,
      h: 20,
      color: "#fff",
      round: true,
      anchor: [0.5, 0.5],
      order: 1,
      opacity: 1,
      visible: true,
    };
    const picture: ImageLook = {
      image,
      w: 40,
      h: 20,
      frame: [0, 0, 16, 16],
      repeat: [8, 8],
      flipX: true,
      flipY: false,
      tint: "#fff",
      pixelated: true,
    };
    const boxChange: Partial<BoxLook> = { color: "#000" };
    const pictureChange: Partial<ImageLook> = { flipX: false, tint: undefined };
    /** The change a `set` of a renderer gets, with a colour of the caller. */
    function set<C extends HexColor>(change: Partial<BoxLook<C>>): unknown {
      return thrownOn("useBox", change);
    }

    expect(thrownOn("useBox", box)).toBeUndefined();
    expect(thrownOn("useImage", picture)).toBeUndefined();
    expect(thrownOn("useBox", boxChange)).toBeUndefined();
    expect(thrownOn("useImage", pictureChange)).toBeUndefined();
    expect(set({ visible: false })).toBeUndefined();

    expectRefused("useBox", { ...box, h: Number.NaN }, "useBox: h is NaN.");
    expectRefused("useImage", { ...picture, repeat: [8, 0] }, "useImage: repeat.h is 0.");
    const change: Partial<BoxLook> = { w: Number.POSITIVE_INFINITY };
    expectRefused("useBox", change, "useBox: w is Infinity.");
  });

  it("a taken look is read with no iterator", () => {
    const look: Look = {
      w: 40,
      h: 20,
      anchor: [0.5, 0.5],
      order: 1,
      opacity: 1,
      frame: [0, 0, 16, 16],
      repeat: [8, 8],
    };
    const original = Array.prototype[Symbol.iterator];
    let walks = 0;
    let error: unknown;
    Array.prototype[Symbol.iterator] = function (this: unknown[]) {
      walks += 1;
      return original.call(this);
    };
    try {
      error = thrownOn("useImage", look);
    } finally {
      Array.prototype[Symbol.iterator] = original;
    }
    expect(error).toBeUndefined();
    expect(walks).toBe(0);
  });
});
