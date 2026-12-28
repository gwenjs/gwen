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
- `anchor` goes from 0 to 1. The default is the centre.
- Without a camera, (0, 0) is the centre of the screen at zoom 1, and one unit is one CSS pixel.
- Nothing is drawn while the actor sleeps or waits in a pool.
- An actor given back to its pool while a modal scene covers its own scene is not drawn.
- `order` is any finite number: 0.5 goes between 0 and 1.
- The default `order` is 0. A higher `order` is in front.
- For equal orders, the look created last is in front, and `set({ order })` with the same value does not change that.
- `opacity` goes from 0 to 1. The default is 1.
- `visible` is true by default.
- `round` draws an ellipse in the box.
- A picture with no `w`, `h` and `repeat` has the size of its `frame`, or of the whole file: one unit for one pixel.
- With one side given and no `repeat`, the other side keeps the ratio of the `frame`, or of the whole file: `frame: [0, 0, 16, 32]` with `w: 32` gives 32 by 64.
- With one side given and `repeat`, the other side is that side of one copy: `w: 640, repeat: [32, 16]` gives 640 by 16.
- With `repeat` and no side given, the size is that of one copy.
- `set` of the other side or of `frame` computes again a side that was never given: `set({ w })` computes `h` again when `h` was never given.
- `frame` is in pixels of the file, `repeat` is in world units.
- `flipX` and `flipY` do not move the box. `tint` multiplies.
- `pixelated` is fixed for the life of the look.
- A renderer knows nothing about animation.

A package that a game installs must export these types again: under strict pnpm, a game cannot import `@gwenjs/schema`.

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
