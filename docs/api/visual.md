---
title: '#gwen/visual'
description: The types and rules to draw a box or a picture, whatever the renderer.
---

# `#gwen/visual`

The entry works once a renderer of your project implements it. Its types are in `@gwenjs/schema`.

```ts check
import type { AssetRef, HudEntry, Look, VisualEntry } from "@gwenjs/schema";

declare const visual: VisualEntry; // the functions of `#gwen/visual`
declare const hud: HudEntry; // the functions of `#gwen/hud`
declare const sheet: AssetRef<"image">;

export const hero: Look<"idle" | "run"> = (subject) => {
  const body = visual.useBox({ w: subject.w, h: subject.h, color: "#c81e5a", anchor: [0.5, 1] });
  visual.useImage({ image: sheet, frame: [0, 0, 16, 16], order: 1 });
  body.set({ color: "#fff" });
};
void visual.preloadImage(sheet);
hud.useHudText("score", "top-left").set("12");
```

## Rules

- `useBox` and `useImage` are called in the factory of an actor.
- A look follows the drawn pose of the actor (place, rotation, scale). No call per frame.
- An actor with no 2D transform is drawn at (0, 0) of the world, rotation 0, scale 1.
- `anchor` takes any finite number. The default is the centre. From 0 to 1 it is a point of the look; outside, the look is beside the actor: `anchor: [0.5, 2]` on a life bar puts it above. No renderer clamps it.
- Without a camera, (0, 0) is the centre of the screen at zoom 1, and one unit is one CSS pixel.
- Nothing is drawn while the actor sleeps or waits in a pool.
- An actor given back to its pool while a modal scene covers its own scene is not drawn.
- `order` is any finite number: 0.5 goes between 0 and 1.
- The default `order` is 0. A higher `order` is in front.
- For equal orders, the look created last is in front, and `set({ order })` with the same value does not change that.
- `opacity` goes from 0 to 1. The default is 1.
- `visible` is true by default.
- In development, [`checkLook`](/api/renderer-core) refuses `NaN`, `Infinity` and `-Infinity` in any number of a look, a side of `frame` or of `repeat` that is 0 or negative, and a negative `w` or `h` of a picture: use `flipX` or `flipY`.
- `w` or `h` of 0 is taken, with no message: a look can shrink until it is gone.
- `round` draws an ellipse in the box.
- A picture with no `w`, `h` and `repeat` has the size of its `frame`, or of the whole file: one unit for one pixel.
- With one side given and no `repeat`, the other side keeps the ratio of the `frame`, or of the whole file: `frame: [0, 0, 16, 32]` with `w: 32` gives 32 by 64.
- With one side given and `repeat`, the other side is that side of one copy: `w: 640, repeat: [32, 16]` gives 640 by 16.
- With `repeat` and no side given, the size is that of one copy.
- `set` of the other side or of `frame` computes again a side that was never given: `set({ w })` computes `h` again when `h` was never given.
- `frame` is in pixels of the file, `repeat` is in world units. For an SVG with no size, the pixels of `frame` are the units of its `viewBox`.
- `flipX` and `flipY` do not move the box. `tint` multiplies.
- `pixelated` is fixed for the life of the look.
- A renderer knows nothing about animation.
- A renderer can use [`@gwenjs/renderer-core`](/api/renderer-core): `checkHexColor` throws `RENDERER:COLOR_INVALID` on a wrong colour in development, `checkLook` throws `RENDERER:LOOK_INVALID` on a wrong number of a look in development, and `pictureOf` loads each picture file once for each engine, or rejects with `RENDERER:IMAGE_LOAD_FAILED`.

A package that a game installs must export these types again: under strict pnpm, a game cannot import `@gwenjs/schema`.

## Screen text

- `name` names the text, it is not a unique key: two callers that ask for "score" have one text each.
- Several texts in one corner are stacked, the first created on top; a hidden text takes no place. The texts belong to the whole screen, not to a viewport: with two viewports, or when one goes away, they stay in the corners of the screen.
- `useHudText` is called in an actor, a system or a scene. The text leaves with its owner, is hidden while its owner sleeps or waits in a pool, and stays on the screen under a modal scene.
- The text shows as written: spaces are kept, `\n` makes a line, there is no automatic wrap.
- An empty text, or one that was never set, takes no place in the stack, like a hidden one.
- The look of the text (font, colour, CSS hook) belongs to each renderer.

## Colours

A colour is `#rgb` or `#rrggbb`. Another one is a type error at `useBox`, `useImage` and `set`. The limit of the check: a value typed `BoxLook` or `HexColor` first is checked for its `#` only.

A function that forwards a colour keeps the check with the same type parameter:

```ts check
import type { BoxLook, HexColor, VisualEntry } from "@gwenjs/schema";

declare const visual: VisualEntry;

function box<const C extends HexColor>(look: BoxLook<C>) {
  return visual.useBox(look);
}
box({ w: 8, h: 8, color: "#123" });
```
