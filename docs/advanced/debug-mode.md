---
title: Debug Mode
description: Visualize engine state, colliders, and phase timings.
---

# Debug Mode

Debug mode enables visual and console diagnostics to understand what's happening inside the engine. A development build can also draw the 2D colliders: see [Collider overlay](#collider-overlay). Per-system handler timings (`frameMs`) are in [Introspection](#introspection).

## Enabling Debug Mode

### Global Engine Debug

Set `engine.debug: true` in `gwen.config.ts` to activate engine-wide debug mode. When `logger.minLevel` is omitted, this lowers the engine logger minimum level to `debug`, so `debug` and `info` are delivered. A set `logger.minLevel` wins. These run only when `__GWEN_DEV__` is also true:
- Per-frame sentinel checks
- Phase timing warnings when the frame budget is exceeded
- The isolation warning (`isolated after …`)

```typescript
// gwen.config.ts
import { defineConfig } from '@gwenjs/app'

export default defineConfig({
  engine: {
    debug: true,
  },
})
```

### Module Debug

Individual modules may also expose their own `debug` option. Pass it in the module call:

```typescript
import { defineConfig } from '@gwenjs/app'
import physics2d from '@gwenjs/physics2d/module'

export default defineConfig({
  modules: [physics2d({ debug: true })],
})
```

This enables the physics debug renderer (collision shape overlays) independently of the global engine debug flag.

## The Basics

Enable debug mode in your engine configuration:

```ts
// gwen.config.ts
import { defineConfig } from '@gwenjs/app'
import physics2d from '@gwenjs/physics2d/module'

export default defineConfig({
  modules: [physics2d({ debug: true })],
})
```

When `debug: true`:
- The [collider overlay](#collider-overlay) is shown
- Verbose logging is active
- The WASM memory sentinel is checked only when `__GWEN_DEV__` is also true. Component arrays are not bounds-checked, and entity IDs are not verified.

## Errors on the page {#errors-on-the-page}

The dev server shows a failure of the game in a strip at the top of the page, with or without `engine.debug`.

- **What:** an `error` or `fatal` event of core (code `CORE:…`) with a thrown value, any `fatal`, any event with `showOnPage: true`, and a file that throws while it is read. Other events stay in the console.
- **Where:** the kind and name of what failed, the message, and the `file:line` of your source. Each owner has one message.
- **Owner of a `showOnPage: true` event:** its `target`, else the scope that runs `emit` (a scene and its `onEnter`, an actor, a system, a plugin). With no owner, its `source` titles it, else its `code`: the same `source` and `code` replace it, another `code` adds one, and once clicked the same message stays closed. A frame hook can have no owner: set `target`.
- **A file that throws while it is read:** at the first load, the next save reloads the page. After a save, the game runs on with its old code and the next good save applies. Each file that throws has its own message. A syntax error stays with the overlay of Vite.
- **A name another file does not have yet:** the file that imports it is not applied, and the game runs on with its old code. The page and the terminal name the file: `[GWEN HMR] not applied <file> — <reason>`. It is read again at each save and loaded once the name exists, with no other save. The same holds for a file that throws because of another file. The terminal prints a reason once, and with `server.hmr.overlay: false` it is the only place that does. The message goes once the file is applied. Closed with a click, it stays closed until the file itself is saved or the reason changes. A local plugin is read again only when it is saved.
- **Gone:** after a good save of what failed, or of a file of its stack that runs again, after a click on it, and on `engine.stop()`. The message of a scene also goes when the scene starts well again without it. One exception: when a start fails and the game goes back to a scene of the same name, its message stays, also after a good save, until the next good start by the navigator, a click or `engine.stop()`. A `showOnPage: true` message that the new code still emits stays. A broken first load keeps its message, and the next save reloads the page.
- **Off:** a game with its own error screen sets `server.hmr.overlay: false`: `vite: { server: { hmr: { overlay: false } } }` in `gwen.config.ts`. This also turns off the overlay of Vite. The console keeps the errors. A production build has no such message.

## Collider overlay

A development build draws the colliders and `useRaycast` rays of `@gwenjs/physics2d` over the game, through its cameras. A production build has none of it.

- `physics2d({ debug: true })` shows it at start. Without it, nothing is drawn until you show it.
- The **F2** key shows and hides it. A held key, a key with a modifier and a key typed in a field do nothing.
- In code: `engine.tryInject("colliderOverlay")?.toggle()`. `toggle(true)` shows it, `toggle(false)` hides it, and `visible` reads the state.
- It needs `@gwenjs/physics2d` in the game. Without it, F2 and `toggle()` do nothing.
- **Blue**: static. **Green**: dynamic. **Yellow**: kinematic. **Red**: asleep, a dynamic body only. **Magenta**, dashed: sensor, whatever its body.
- **Cyan**: each live `useRaycast` ray of the last cast, from its origin to its hit, or as far as `maxDist` on a miss. A hit adds a cross and the normal. `castRay`, `castShape` and `useShapeCast` are not drawn.
- It draws 2D colliders and `useRaycast` rays only: colliders at the pose of the last step, rays as their last cast.
- It needs an active camera. Without one it writes `Colliders: no active camera`.

## Engine Stats

Access per-frame performance data via `engine.getStats()`:

```typescript
const stats = engine.getStats()

console.log(stats.fps)              // smoothed FPS from the raw frame
console.log(stats.rawFrameTime)     // uncapped, unscaled frame duration in seconds
console.log(stats.deltaTime)        // last step in seconds, after the cap and timeScale
console.log(stats.frameCount)       // completed frames
console.log(stats.entityCount)      // alive entities at this call
console.log(stats.budgetMs)         // frame budget (1000 / targetFPS, 1000 / 60 when it is 0)
console.log(stats.wasmMemoryBytes)  // linear memory bytes, or undefined
console.log(stats.overBudget)       // set only when __GWEN_DEV__ && debug

// Per-phase breakdown (all in ms). Present only when __GWEN_DEV__ and debug are both true.
const p = stats.phaseMs
if (p) {
  console.log(p.tick)       // engine:tick
  console.log(p.plugins)    // engine:before-update, including the physics step and kinematic sync
  console.log(p.wasm)       // community WASM module steps
  console.log(p.update)     // update_transforms and engine:update
  console.log(p.render)     // engine:after-update and engine:render
  console.log(p.afterTick)  // engine:afterTick
  console.log(p.total)      // whole frame
}
```

With `physicsHz > 0`, one display frame can run several simulation steps. `getStats()` adds those steps into each `phaseMs` field. `total` covers the steps and the render pass. `frameCount` counts the steps. `engine:render` runs once per display frame, so `phaseMs.render` includes that single pass.

> **Note:** Use `engine.getStats()` — not `engine.stats`. It is a method call.

`phaseMs` is omitted when `debug` is off. There is no `physics` field. The fields are `tick`, `plugins`, `wasm`, `update`, `render`, `afterTick`, and `total`.

```ts run
import assert from "node:assert/strict";

const hasPhases = "phaseMs" in engine.getStats();
assert.equal(hasPhases, false);
```

## Introspection

### Reading the service

A development build provides the read-only `introspection` service. A production build does not. Read it with `engine.tryInject("introspection")`, which returns `undefined` in production. `engine.inject("introspection")` throws `CORE:PLUGIN_NOT_FOUND` there. The members are specified in [Introspection contract](/api/schema#introspection-contract).

```ts run
import assert from "node:assert/strict";

const introspection = engine.tryInject("introspection");
assert.ok(introspection);
assert.equal(introspection.version, 2);
assert.equal(introspection.limits.maxPageSize, 1000);

const page = introspection.entities({ offset: 0, limit: 1000 });
assert.equal(page.available, true);
assert.equal(page.total, 0);
assert.deepEqual(page.items, []);

for (const request of [
  { offset: 0, limit: 0 },
  { offset: 0, limit: 1001 },
  { offset: -1, limit: 10 },
]) {
  assert.throws(() => introspection.entities(request), {
    code: "CORE:INTROSPECTION_PAGE_INVALID",
  });
}
```

### What each member returns

The service is frozen, and so is each value it returns. Nothing here changes the engine.

| Member | Returns |
|---|---|
| `version` | Contract version, `2` on this contract. |
| `limits` | The `maxPageSize` in force for this engine. |
| `revisions` | Counters. Compare each one with the value you read last time. On a new engine, the first call already returns `1` for `systems`, `plugins`, `services`, `components` and `hooks`. |
| `snapshot` | The engine, without entity rows. The fields are `state`, `frameCount`, `entityCount`, `debug`, `timing`, `scenes`, `components`, `systems`, `phases`, `plugins` and `services`. `entityCount` is `0` when the engine is faulted or stopped. |
| `entities` | One page of entities, awake and dormant. A dormant entity (a parked pool slot) is listed with `dormant: true`. A request outside the limits is an error. |
| `entity` | One entity for a `bigint` id, or `undefined` when that id is not a live entity with a component. A dormant entity is returned with `dormant: true`. It is `undefined` on a stopped or faulted engine, and for an id outside the 64-bit range. Never throws. |
| `hooks` | Listener counts on the engine bus. The engine's own `engine:stop` listener is counted. |

### System timing

`snapshot().timing` equals `debug` in a development build. `systems[i].frameMs` (`beforeUpdate`, `update`, `afterUpdate`, `render`, `total`) and `lastRunFrame` are present only when `debug` is `true` and the system has run in a timed pass. Only the synchronous part of the handlers is timed.

### Paging entities

`offset` is a safe integer of `0` or more. `limit` is a safe integer from `1` to `limits.maxPageSize`. The request is never clamped. A bad request throws [`CORE:INTROSPECTION_PAGE_INVALID`](/api/errors#core-introspection-page-invalid). The message names the field and the value. The error carries `code`, plus `composable`, `hint` and `docsUrl`. It has no `field` or `value` property, and the exported type `GwenIntrospectionPageInvalid` is not attached to it. Checks run in the order `page`, then `offset`, then `limit`. `available` is `false` when the engine is faulted.

### Raising the page cap

`introspection.maxPageSize` is an option of `createEngine` and `setupGwen`. It is not a `gwen.config.ts` field. It is an integer from `1` to `2_000_000`. The default is `1000`. A value outside that range throws `CORE:INVALID_CONFIG`. Development and production builds both check it.

```ts check
import type { GwenEngineOptions } from "@gwenjs/core";

export const options: GwenEngineOptions = {
  debug: true,
  introspection: { maxPageSize: 5000 },
};
```

### Reading it from a dev-only plugin

A dev-only plugin reads the service through `requires.services`. Declare it with `devOnly: true` in `gwen.addPlugin`; without it, a production build has no provider for `introspection`. See [Dev-only plugins](/kit/custom-module#dev-only-plugins).

```ts check
import { definePlugin } from "@gwenjs/kit/plugin";

export const DevSystemsPlugin = definePlugin(() => ({
  name: "dev-systems",
  requires: { services: ["introspection"] },
  setup(engine) {
    const introspection = engine.inject("introspection");
    if (introspection.version !== 2) return;
    const { systems, timing } = introspection.snapshot();
    for (const system of systems) {
      const ms = timing ? system.frameMs?.total : undefined;
      void [system.name, system.paused, ms];
    }
  },
}));
```

## Structured Logging

GWEN provides a built-in logger via `createLogger(tag, options?)`. Log levels: `debug` < `info` < `warn` < `error`. The default minimum level is `warn`, so `debug` and `info` are dropped. Each entry goes to the providers you pass. The default provider writes to the console. `providers: []` delivers nothing.

```typescript
import { createLogger } from '@gwenjs/core'

const logger = createLogger('MyPlugin', { minLevel: 'debug' })

logger.debug('initializing...')
logger.info('plugin started')
logger.warn('slow frame detected', { frameMs: 32 })
logger.error('unhandled error', { reason: 'load failed' })
```

```ts
import { createLogger, useEngine } from '@gwenjs/core'
import { defineSystem, onUpdate } from '@gwenjs/core/system'

export const MySystem = defineSystem(function MySystem() {
  const engine = useEngine()
  const log = createLogger('game:my-system', { minLevel: 'info' })

  // This runs once during setup
  log.info('System initialized')

  onUpdate(() => {
    if (someWarning) {
      log.warn('Unexpected state detected', { state: 'foo' })
    }
  })
})
```

### Log Levels

`createLogger` keeps entries at or above `minLevel`. The default is `warn`.

| Level | When it is delivered | Use |
|---|---|---|
| `debug` | `minLevel` is `debug` | Detailed diagnostics |
| `info` | `minLevel` is `debug` or `info` | Informational events |
| `warn` | `minLevel` is `debug`, `info`, or `warn` | Unexpected but recoverable conditions |
| `error` | Always, for a non-empty `providers` list | Problems that need attention |

`log.debug()` does nothing unless `minLevel` is `debug`.

### Custom providers

Pass a provider to send entries somewhere other than the console:

```ts
import { createLogger } from '@gwenjs/core'
import type { GwenLogEntry } from '@gwenjs/schema'

const log = createLogger('app:core', {
  minLevel: 'debug',
  providers: [
    {
      handle(entry: GwenLogEntry) {
        console.log(`[${entry.level.toUpperCase()}] ${entry.tag}: ${entry.message}`)
        if (entry.payload) {
          console.table(entry.payload)
        }
        if (entry.level === 'error' && entry.tag !== undefined) {
          analytics.logError(entry.tag, entry.message, entry.payload)
        }
      },
    },
  ],
})

log.error('Critical issue', { userId: 123, errorCode: 'LOAD_FAILED' })
```

## Conditional Features

### Debug stays off unless you set it

`engine.debug` defaults to `false`. A development server does not turn it on.

`__GWEN_DEV__` is the build-time flag. On a build it follows the Vite mode, not `NODE_ENV`. `vite build` (mode `production`) sets it to `false`. `vite build --mode development` sets it to `true`, so a development build keeps every check. On `vite` / `vite dev`, the dev server sets the flag to `true`, whatever `NODE_ENV` is. Vite's own `import.meta.env.DEV` follows `NODE_ENV`, and `vite build` defaults `NODE_ENV` to `production` when it is unset, so it stays `false` on `vite build --mode development` ([Vite: NODE_ENV and Modes](https://vite.dev/guide/env-and-mode#node-env-and-modes)). Migration: `NODE_ENV=development vite build` (or `NODE_ENV=development` in `.env`) now gives `false`; pass `--mode development` instead. A mode other than `development` (for example `staging`) gives `false`. `GWEN_DEV` from `virtual:gwen/env` has the same value as `__GWEN_DEV__`. Per-frame timing and the WASM memory sentinel run only when both `__GWEN_DEV__` and `debug` are true.

### Conditional System Registration

Register debug-only systems:

```ts
import { defineScene, useSystem } from '@gwenjs/core/scene'

export const GameScene = defineScene('game', () => {
  useSystem(GameplaySystem())
  if (__GWEN_DEV__) {
    useSystem(DebugVisualizationSystem())
    useSystem(PerformanceProfilingSystem())
  }
})
```

## In Practice

### Profiling a Performance Problem

You've noticed frame rate drops. Debug mode helps:

1. **Enable debug mode:**
   ```ts
   debug: true
   ```

2. **Read `engine.getStats().phaseMs`.** With `debug` on, the fields are `tick`, `plugins`, `wasm`, `update`, `render`, `afterTick`, and `total`.

3. **Check the system's logging:**
   ```ts
   const log = createLogger('game:physics', { minLevel: engine.debug ? 'debug' : 'warn' })
   onUpdate(() => {
     log.debug('Physics step', { bodyCount: physics.bodyCount() })
   })
   ```

4. **Analyze the logs.** You discover that body count jumps from 10 to 200 when enemies spawn, and physics thrashes.

5. **Fix:** Reduce the number of active physics bodies or use spatial partitioning.

### Validating Collisions

The [collider overlay](#collider-overlay) helps verify collision geometry:

```ts
import { defineScene, useSystem } from '@gwenjs/core/scene'

export const TestScene = defineScene('test', () => {
  useSystem(ColliderTestSystem())
})

// In your test system, spawn entities normally.
// With physics2d({ debug: true }), their colliders are drawn.
```

### Filtering Logs During Testing

Pass a capture provider:

```ts
import { createLogger } from '@gwenjs/core'
import type { GwenLogEntry } from '@gwenjs/schema'
import { describe, it, expect } from 'vitest'

describe('MySystem', () => {
  it('logs initialization', () => {
    const messages: string[] = []
    const log = createLogger('test:system', {
      minLevel: 'info',
      providers: [
        {
          handle(entry: GwenLogEntry) {
            messages.push(entry.message)
          },
        },
      ],
    })

    log.info('System initialized')

    expect(messages).toContain('System initialized')
  })
})
```

## Deep Dive

### Performance Impact

Production builds (`__GWEN_DEV__ === false`) remove dev-only warnings and the per-frame instrumentation, even when `debug` is `true`. When `logger.minLevel` is omitted, logger `debug` and `info` still follow `engine.debug`. A set `logger.minLevel` wins.

### Sentinel Checks

When `__GWEN_DEV__` and `debug: true`, GWEN checks the WASM memory sentinel after each frame. It does not bounds-check component arrays and it does not verify that entity IDs exist. The check is absent from production builds.

## API Summary

| Function | Description |
|---|---|
| `defineConfig({ debug })` | Enable/disable debug mode |
| `createLogger(tag, options?)` | Create a logger. Default `minLevel` is `warn`. Default provider is the console. |
| `logger.debug(msg, payload?)` | Delivered when `minLevel` is `debug` |
| `logger.info(msg, payload?)` | Delivered when `minLevel` is `debug` or `info` |
| `logger.warn(msg, payload?)` | Delivered when `minLevel` allows `warn` |
| `logger.error(msg, payload?)` | Delivered when `minLevel` allows `error` |
| `logger.child(tag, entityId?)` | Child sharing providers, minimum level and frame getter |
| `options.providers` | Objects with `handle(entry)`. `[]` delivers nothing. |
| `__GWEN_DEV__` | Build-time flag. `true` in dev, `false` in production |
| `engine.tryInject("introspection")` | Dev-only service. `undefined` in production. |
| `introspection.entities(page)` | One page of entities. The request is never clamped. |
| `introspection.maxPageSize` | Option of `createEngine` and `setupGwen`. Not a `gwen.config.ts` field. |

## Next Steps

- **[Introspection contract](/api/schema#introspection-contract)** — The dev-only `introspection` service and its page cap.
- **[Actor Leak Detection](/advanced/actor-leak-detection)** — Detect unbounded actor growth with `watchActorLeaks`.
- **[Error Bus](/advanced/error-bus)** — Structured error handling alongside logging.
- **[Systems](/essentials/systems)** — Write systems that log and profile efficiently.
