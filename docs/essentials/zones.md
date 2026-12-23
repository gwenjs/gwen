---
title: Zones
description: Stream pieces of a big world in and out around a focus point with defineZone and useZones.
---

# Zones

A **zone** is one streamed piece of a scene. A big world is too large to build at once. Split it into zones. The engine loads the zones near the player and releases the far ones.

A zone is not a scene. It has no navigation, no history and no stack. It lives inside the scene that streams it.

## An open world

A zone has an `area`, an optional `state`, an async `load` and a synchronous `setup`. The scene lists its zones in `useZones`, with a `focus` and a `loadDistance`. `loadForestAssets`, `isOpen` and `playerPosition` stand for your own code.

```ts check
import { useActor, useLayout } from "@gwenjs/core/actor";
import { defineScene } from "@gwenjs/core/scene";
import { defineZone, useZones } from "@gwenjs/core/zone";

declare const ForestLayout: Parameters<typeof useLayout>[0];
declare const Chest: Parameters<typeof useActor>[0];
declare function loadForestAssets(): Promise<void>;
declare function isOpen(chest: unknown): boolean;
declare function playerPosition(): { x: number; y: number };

// src/zones/forest.ts
export const Forest = defineZone("Forest", {
  area: { x: 0, y: 0, width: 2000, height: 2000 },
  state: () => ({ chestOpened: false }),
  load: () => loadForestAssets(),
  setup(zone) {
    useLayout(ForestLayout);
    const chest = useActor(Chest).spawn({ opened: zone.state.chestOpened });
    zone.onUnload(() => {
      zone.state.chestOpened = isOpen(chest);
    });
  },
});

// src/scenes/world.ts
export const World = defineScene("World", () => {
  useZones([Forest], {
    focus: () => playerPosition(),
    loadDistance: 600,
  });
});
```

Import `defineZone` and `useZones` from `@gwenjs/core/zone`. Call `useZones` in a scene factory only.

## Statuses

A zone is in one of five statuses.

| Status     | Meaning                                                                                                                            |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `unloaded` | Nothing of the zone exists.                                                                                                        |
| `loading`  | Its `load` runs. The game keeps running.                                                                                           |
| `spawning` | Its `setup` ran. Its layouts still spawn their entities, `chunkSize` per frame.                                                    |
| `active`   | The zone is built and its layouts are done.                                                                                        |
| `failed`   | Its `load` or its `setup` failed. The zone builds nothing and tries again when the focus has left `unloadDistance` and comes back. |

An unload gives each pooled actor the zone still holds back to its pool: `onRelease` runs, `onDestroy` does not, and the slot is free again. A pooled actor released during the life of the zone is no longer the zone's, and an actor acquired later on the same slot stays. Every other entity of the zone is destroyed.

## Streaming rules

A zone loads when the focus is within `loadDistance` of its area. It unloads when the focus is farther than `unloadDistance`, which defaults to `loadDistance * 1.5`. The nearest zone loads first, and `maxLoading` zones load at once.

A covered or asleep scene does no streaming.

Under `holdSimulation`, no new load starts.

An in-flight load finishes.

Setup, teardown and chunk steps wait until the release.

During a hold, `zone.onUpdate` still runs each frame, with `dt` `0`.

Leaving the scene releases every zone first.

## Limits

An entity with no component cannot sleep.

What gameplay code spawns after `setup` belongs to the scene.

## Errors

| Code                                                             | When                                                  |
| ---------------------------------------------------------------- | ----------------------------------------------------- |
| [`CORE:ZONE_OPTIONS`](/api/errors#core-zone-options)             | A bad option or a zone listed twice.                  |
| [`CORE:ZONE_UNKNOWN`](/api/errors#core-zone-unknown)             | A streamer call names a zone that is not in the list. |
| [`CORE:ZONE_LOAD_FAILED`](/api/errors#core-zone-load-failed)     | A `load` or a `setup` failed. The zone is `failed`.   |
| [`CORE:ZONE_UNLOAD_FAILED`](/api/errors#core-zone-unload-failed) | A cleanup threw while the zone unloaded.              |
| [`CORE:ZONE_UNLOADED`](/api/errors#core-zone-unloaded)           | A `pin()` waited for a zone that unloaded first.      |
| [`CORE:ZONE_HOOK_FAILED`](/api/errors#core-zone-hook-failed)     | A `zone:status` listener rejected.                    |

## Cost

A game with zones adds 2518 B gzip to the bundle, and a game with no zone adds none. The streamer costs about `8 ns` per zone per frame at 100 zones. Measured in Node, hand-made promises: no real assets were loaded and no browser ran.
