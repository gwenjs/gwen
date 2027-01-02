---
title: '#gwen/backdrop'
description: The types and rules to draw a map of tiles and scenery with parallax, whatever the renderer.
---

# `#gwen/backdrop`

The entry works once a renderer of your project implements it. No renderer does yet. Its types are in `@gwenjs/schema`.

```ts check
import { defineScene, onEnter, onExit } from "@gwenjs/core/scene";
import { usePhysics2D } from "@gwenjs/physics2d";
import { createTilemapChunkOrchestrator } from "@gwenjs/physics2d/helpers/orchestration";
import { buildTilemapPhysicsChunks } from "@gwenjs/physics2d/tilemap";
import type { AssetRef, BackdropEntry } from "@gwenjs/schema";

declare const useTiles: BackdropEntry["useTiles"]; // the functions of `#gwen/backdrop`
declare const useScenery: BackdropEntry["useScenery"];
declare const sheet: AssetRef<"image">;
declare const hills: AssetRef<"image">;

// One object for the collisions and for the drawing.
const level = { tiles: [0, 0, 0, 2, 1, 1, 1, 1], mapWidthTiles: 4, mapHeightTiles: 2, tileSizePx: 16 };
const x = 0; // the top left corner of the level, in world units
const y = 0;

export const LevelScene = defineScene("level", () => {
  const chunks = buildTilemapPhysicsChunks(level);
  const walls = createTilemapChunkOrchestrator(usePhysics2D(), {
    source: level,
    initial: chunks,
    origin: { x, y },
  });
  onEnter(() => walls.syncVisibleChunks(chunks.chunks));
  // The drawing leaves with its scene. The walls do not: the scene disposes of them.
  onExit(() => walls.dispose());
  useTiles({ grid: level, image: sheet, at: [x, y] });
  // The camera starts at (640, 360): `at = -c * (1 - parallax)` aligns the layer with the level.
  useScenery({ image: hills, repeat: "x", parallax: [0.5, 0.5], at: [-320, -180] });
});
```

## Rules

- `useTiles` and `useScenery` are called in a scene, a system or an actor.
- A backdrop stands in the world: it does not follow the actor that made it.
- It leaves with its owner, and is hidden while its owner sleeps or waits in a pool.
- `tiles` goes row after row, the top one first. 0 is no tile, `n` is the tile `n - 1` of the picture. `tileSizePx` is 16 by default.
- `grid` is read at the call: a later change of `grid.tiles` is not seen.
- `BuildTilemapPhysicsChunksInput` of `@gwenjs/physics2d` is a `grid`. `at` must be equal to the `origin` of the collisions.
- `at` is the top left corner, in world units, (0, 0) by default. Without a camera, (0, 0) is the centre of the screen at zoom 1.
- `parallax` is how fast it moves on the screen when the camera moves, on each axis: 1 as the world, 0.5 half as fast, 0 not at all. The default is [1, 1].
- At any zoom, it is drawn as by a camera at `camera * parallax`.
- At 0 a layer does not move, but the zoom still makes it bigger around the centre.
- `front` is fixed for the life of the backdrop. False by default: behind every look of [`#gwen/visual`](/api/visual). True: in front of them all.
- `order` is any finite number, 0 by default, among the backdrops of the same side: a higher `order` is in front. For equal orders, the one created last is in front. It is not compared with the `order` of a look.
- `opacity` goes from 0 to 1, 1 by default. `visible` is true by default.
- `repeat` repeats a picture of scenery without end on this axis.
- A backdrop shows in the same viewports as a look of `#gwen/visual`, each with its own camera, and is cut at the sides of each one.
- `pixelated` keeps hard pixels, false by default. It is fixed for the life of the backdrop.
- Two tiles side by side have no gap and no overlap. Nothing of the other tiles of the picture shows at the side of a tile.
- Nothing is drawn until its picture is loaded. A `set` made before that is kept: the last value given wins at the first drawing. `preloadImage` of `#gwen/visual` fills the same store.

## A wrong map

Every fault has one code, `RENDERER:TILES_INVALID`: the message names the first fault and its place.

| Fault | Development | Production |
|---|---|---|
| A side of the map or `tileSizePx` is not a whole number above 0 | throws at the call | nothing is drawn |
| `tiles.length` is not width x height | throws at the call | a missing tile is empty, the others are ignored |
| A tile number is negative or not whole | throws at the call | this tile is empty |
| A tile number is above the number of tiles of the picture | one error on `engine.errors` when the picture is loaded | this tile is empty |
| A side of the picture is not a multiple of `tileSizePx` | one error on `engine.errors` when the picture is loaded | the part of a tile at the right and at the bottom is ignored |
| A map has too many tiles for the graphics card (three.js) | one error on `engine.errors`, nothing is drawn | one error on `engine.errors`, nothing is drawn |

An error on `engine.errors` is told once for each map, not for each tile.

Tiled writes a turned or mirrored tile with its four highest bits set: the number is then far above the picture. Export with no flip, or use `tile & 0x0fffffff`, which draws the tile upright.
