---
title: Performance Patterns
description: Chunk loops for bulk work, shared functions, and the optimizer option that hoists column lookups.
---

# Performance Patterns

Use an actor for one named object. Use a system chunk loop when the same logic applies to many entities. The optimizer is on by default (`optimizer: true`): the build reads the columns of a chunk row loop once for you, for the loops that meet its preconditions. Set `optimizer: false` in [`gwen.config.ts`](/advanced/vite-config#optimizer) to opt out.

## 1. Hybrid actor / system architecture

### The trap

An actor `onUpdate` runs once per instance. Many actors means many callbacks.

```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab, useTransform } from "@gwenjs/core/actor";
import { onUpdate } from "@gwenjs/core/system";

const Marker = defineComponent({
  name: "EnemyMarker",
  schema: { speed: Types.f32 },
  defaults: { speed: 1 },
});

const EnemyPrefab = definePrefab([{ def: Marker, defaults: { speed: 1 } }]);

export const EnemyActor = defineActor(EnemyPrefab, () => {
  const transform = useTransform();
  const speed = 1;

  onUpdate((dt) => {
    transform.translate(speed * dt, 0);
  });
});
```

### The pattern

The actor owns the entity and the public API. `useComponent(def)` takes the component definition and is called in the actor factory. The system walks chunks.

```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { useComponent } from "@gwenjs/core/system";
import { defineSystem, onUpdate, useQuery } from "@gwenjs/core/system";

const Position = defineComponent({
  name: "Position",
  schema: { x: Types.f32 },
  defaults: { x: 0 },
});

const Enemy = defineComponent({
  name: "Enemy",
  schema: { speed: Types.f32 },
  defaults: { speed: 0 },
});

const EnemyPrefab = definePrefab([
  { def: Position, defaults: { x: 0 } },
  { def: Enemy, defaults: { speed: 0 } },
]);

export const EnemyActor = defineActor(EnemyPrefab, () => {
  const enemy = useComponent(Enemy);

  return {
    setSpeed(v: number) {
      enemy.speed = v;
    },
  };
});

export const EnemyMovementSystem = defineSystem(() => {
  const query = useQuery([Position, Enemy]);

  onUpdate((dt) => {
    for (const chunk of query) {
      const pos = chunk.get(Position);
      const enemy = chunk.get(Enemy);
      for (let row = 0; row < chunk.count; row += 1) {
        pos.x[row] = (pos.x[row] ?? 0) + (enemy.speed[row] ?? 0) * dt;
      }
    }
  });
});
```

| Use an actor when | Use a system when |
|---|---|
| One unique object (player, camera, HUD) | Many identical objects (enemies, bullets, particles) |
| You need a named public API | You need one pass over the entities |
| State is instance-specific | Logic is the same for every entity |

### Wiring them in a scene

```ts
export const GameScene = defineScene('game', () => {
  useSystem(EnemyMovementSystem())

  const enemies = useActor(EnemyActor)
  onEnter(() => {
    enemies.spawn()
  })
  ...
})
```

The system walks the entities. The actor spawns them.

## 2. Shared code between a system and an actor

### Pattern A — pure functions

```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineSystem, onUpdate, useQuery } from "@gwenjs/core/system";

const Stats = defineComponent({
  name: "Stats",
  schema: { attack: Types.f32, armor: Types.f32, hp: Types.f32 },
  defaults: { attack: 0, armor: 0, hp: 0 },
});

export function computeDamage(base: number, multiplier: number, armor: number): number {
  return Math.max(0, base * multiplier - armor);
}

export const DamageSystem = defineSystem(() => {
  const query = useQuery([Stats]);

  onUpdate(() => {
    for (const chunk of query) {
      const stats = chunk.get(Stats);
      for (let row = 0; row < chunk.count; row += 1) {
        const next = computeDamage(stats.attack[row] ?? 0, 1.2, stats.armor[row] ?? 0);
        stats.hp[row] = (stats.hp[row] ?? 0) - next;
      }
    }
  });
});

const myStats = { attack: 10 };
const comboMultiplier = 1.2;
const targetArmor = 3;
const damage = computeDamage(myStats.attack, comboMultiplier, targetArmor);
```

### Pattern B — `useService`

Call `useService` in the factory. It returns the value registered with `engine.provide`.

```ts check
import type { GwenEngineBase } from "@gwenjs/schema";
import { definePlugin } from "@gwenjs/kit/plugin";
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { defineSystem, onUpdate, useService } from "@gwenjs/core/system";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    scoreBoard: { total: number };
  }
}

function createScoreBoard(): { total: number } {
  return { total: 0 };
}

function renderScore(total: number): string {
  return String(total);
}

const HUD = defineComponent({
  name: "HudMarker",
  schema: { shown: Types.f32 },
  defaults: { shown: 0 },
});

const HUDPrefab = definePrefab([{ def: HUD, defaults: { shown: 1 } }]);

definePlugin({ provides: ["scoreBoard"] }, () => ({
  name: "score-board",
  setup(engine: GwenEngineBase) {
    engine.provide("scoreBoard", createScoreBoard());
  },
}));

export const ScoreSystem = defineSystem(() => {
  const board = useService("scoreBoard");
  onUpdate(() => {
    board.total += 0;
  });
});

export const HUDActor = defineActor(HUDPrefab, () => {
  const board = useService("scoreBoard");
  onUpdate(() => {
    renderScore(board.total);
  });
});
```

## 3. The chunk loop

`useQuery` returns a `Query`. `for (const chunk of query)` yields one archetype at a time. `chunk.get(Def)` returns the live columns for that chunk. The index is the row, not the entity id. `Types.string`, `Types.i64`, and `Types.u64` are absent from those columns.

Adding a component that is not already on the entity writes the defaults, then the keys you pass. Adding it again patches only those keys. Removing it drops that component's row. Inside an open chunk loop, add, remove, and destroy wait until the loop closes.

`query.each()` is the per-entity path. During an update phase it logs `CORE:QUERY_PER_ENTITY_PATH`.

`chunk.get(Def)` costs a lookup each time it is called. Call it once per chunk, before the row loop, and index the returned columns inside the loop. A loop that calls it on every row pays that lookup on every row. The next section covers the build step that does this for you.

A write in one system's chunk loop is visible to a later system in the same frame:

```ts run
import assert from "node:assert/strict";
import { defineComponent, Types } from "@gwenjs/core";
import { defineSystem, onUpdate, useQuery } from "@gwenjs/core/system";

const Position = defineComponent({
  name: "DocsPerfChunkPos",
  schema: { x: Types.f32 },
  defaults: { x: 0 },
});

const id = engine.createEntity();
engine.addComponent(id, Position, { x: 1 });

await engine.use(
  defineSystem("docs-perf-writer", () => {
    const query = useQuery([Position]);
    onUpdate(() => {
      for (const chunk of query) {
        const pos = chunk.get(Position);
        for (let row = 0; row < chunk.count; row += 1) pos.x[row] = 11;
      }
    });
  })(),
);

let readBack = 0;
await engine.use(
  defineSystem("docs-perf-reader", () => {
    const query = useQuery([Position]);
    onUpdate(() => {
      for (const chunk of query) {
        const pos = chunk.get(Position);
        readBack = pos.x[0] ?? 0;
      }
    });
  })(),
);

await engine.startExternal();
await engine.advance(0.016);
assert.equal(readBack, 11);
```

## 4. The optimizer option

On by default (`optimizer: true`), `gwen:hoist-chunk-columns` moves each `chunk.get(Def)` of a chunk row loop out of the loop. It reads it once, in a `const` before the row loop, and the loop uses that local. In a loop with a call, such as `emit`, the locals are read again after a call that ran: a call in a rare branch keeps the gain, and a call on every row gains little. The rewrite keeps the loop's results. It runs only on loops that pass its preconditions. A loop that fails one stays as you wrote it. A dev build warns [`VITE:CHUNK_LOOP_NOT_HOISTED`](/api/errors#vite-chunk-loop-not-hoisted) once per loop for a row loop left as written whose rows read `chunk.get(Def)`. Every other loop is silent. See [Hoisting column lookups](/advanced/build-pipeline#hoisting-column-lookups) for the preconditions and the generated names, [the `optimizer` key](/advanced/vite-config#optimizer) of `gwen.config.ts`, and [`gwenVitePlugin`](/api/vite) for the option. `optimizer: false` also leaves the array of `useQuery([A, B])` where you wrote it.

Two tools keep you in control:

- `// @gwen-no-optimize` before a loop, or before a statement around it, keeps that loop as written. See [Opting out](/advanced/build-pipeline#opting-out).
- `optimizer: { debug: true }` logs one line for each chunk row loop it inspects and leaves alone, with the first precondition it failed. See [Skipped loops](/advanced/build-pipeline#skipped-loops) for the loops that log nothing. A related build warning, [`VITE:HOT_PATH_LOOKUP`](/api/errors#vite-hot-path-lookup), flags a `useQuery`, `useService` or `useWasmModule` call inside a frame callback.

### What is measured

Timings depend on the machine, so this page quotes none. Three files hold the evidence. You can run the first two, and `pnpm test:alloc` reads the third:

- `packages/core/bench/system-iteration.bench.ts` runs chunk loops twice on a real engine: as written, and as the transform writes them. Each row measures one `advance` call: a plain loop at two entity counts, and a loop with calls. A loop that already reads its columns once has nothing for the unit to change.
- `packages/core/tests/integration-wasm/p69-hot-path-parity.test.ts` runs both versions on a real engine and compares every `Position` and `Velocity` value. The values are equal bit for bit.
- The `update.system.optimized` row of `packages/core/bench/alloc-thresholds.json` records the allocation gate for the rewritten loop. The gate fails when the bytes per entity per frame rise above the recorded value by more than its margin.

## Hot path

Inside `onUpdate`:

- Read and write columns in the chunk loop.
- Do not `await`. The callback is synchronous.
- Structural add, remove, and destroy inside an open chunk loop wait until the loop closes. So do an actor factory and its `onStart`.
- Do not construct an object on each row.

## Summary

| Pattern | Rule |
|---|---|
| Many entities | A system chunk loop |
| Shared pure logic | A plain function |
| Shared runtime state | `engine.provide` and `useService` in the factory |
| Bulk iteration | `for (const chunk of query)` and `chunk.get(Def)` |
| In `onUpdate` | No `await`. Structural changes, an actor factory and its `onStart` in an open chunk loop wait until it closes. |

## Node instance capacity

With the V8 trap handler, each WASM instance reserves about 10 GiB of virtual address space. Linux arm64 samples (Node v22.23.3) record `vm_per_inst_gib` of 10. That run failed at instance 24147 while holding 24146.

Under `ulimit -v` of L GiB, instance creation fails at instance `floor((L - base_vm_gib) / 10) + 1` ± 1. `base_vm_gib` is the process virtual memory in GiB before the first instance. The error is `RangeError: WebAssembly.Instance(): Out of memory: Cannot allocate Wasm memory for new instance`.

`--disable-wasm-trap-handler` combined with that limit aborts the process. The recorded exit code on Linux arm64 is 134 (V8 fatal heap out of memory). That combination is unsupported.
