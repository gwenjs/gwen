---
title: Async Context
description: How GWEN propagates engine context across async lifecycle callbacks, and what to do when it doesn't.
---

# Async Context

GWEN composables — `useEngine()`, `useHTML()`, `usePhysics2D()`, and any service composable from a plugin — rely on an internal engine context being active when they are called. By default this context is **synchronous**: it is set before a callback runs and cleared when it returns.

This means that after an `await` inside an async callback, the context is no longer active:

```ts
const GameScene = defineScene('game', () => {
  onEnter(async () => {
    await loadAssets()
    useHTML().mount('hud')  // ❌ GwenContextError — context lost after await
  })
})
```

GWEN solves this automatically for `onEnter`, `onExit` and `onPreload` via a Vite build transform. For other cases, an explicit escape hatch is available.

---

## Automatic fix — `onEnter`, `onExit` and `onPreload`

`gwen dev` and `gwen build` already instrument every `await` inside `onEnter`, `onExit` and `onPreload`. A hand-written Vite config gets the same transform through `gwenVitePlugin()`.

The context is there in each part of the handler, not while it waits. A part runs from the start of the handler, or from an `await`, to the next `await` or to the end. So a timer that fires while the handler waits has no context: `useStore` there throws `CORE:OUTSIDE_SCENE_CONTEXT`, and `useEngine()` throws `CORE:OUTSIDE_ENGINE_CONTEXT`. A plain helper gets the same errors after its own `await`.

`for await` works like `await`: its body and the code after the loop have the context, and it is not there while the loop waits.

`await using` works too: the code after the block has the context. A release has none, from its first line, so read what it needs before.

The typed `onEnter` of a scene factory works the same: `self.onEnter` under any name of the argument, or `onEnter` destructured from it, renamed or not. It is not followed when the build cannot be sure: the argument or the name is shadowed or written again, the call goes through `?.`, `[...]` or a copy of the argument, the parameter has a default or is a rest parameter, or a factory passed by name is exported or used for something else.

```ts
// vite.config.ts — a hand-written config gets the transform through gwenVitePlugin()
import { defineConfig } from 'vite'
import { gwenVitePlugin } from '@gwenjs/vite'

export default defineConfig({
  plugins: [gwenVitePlugin()],  // ← async context transform included
})
```

With the plugin configured, async `onEnter`, `onExit` and `onPreload` work transparently:

```ts
const GameScene = defineScene('game', () => {
  onEnter(async () => {
    await loadAssets()         // ← transform instruments this await
    useHTML().mount('hud')     // ✅ context restored automatically
  })

  onExit(async () => {
    await saveProgress()
    useHTML().unmount()        // ✅
  })

  onPreload(async (event) => {
    await loadAssets(event)       // ← transform instruments this await
    event.progress('level', 1, 1) // ✅ context restored automatically
  })
})
```

`gwen dev` and `gwen build` already do it. A hand-written config needs no imports, no wrappers, and no configuration beyond `gwenVitePlugin()`.

---

## Actors — the capture pattern

For actors, the recommended approach is to capture composable handles during the **synchronous factory phase**, then use those handles inside async callbacks. This is identical to the Vue `setup()` convention. The callback closes over those handles.

```ts
const PlayerActor = defineActor(PlayerPrefab, () => {
  // ✅ capture during sync factory — engine context is always active here
  const transform = useTransform()
  const html = useHTML()

  onStart(async () => {
    await loadPlayerAssets()
    transform.setPosition(400, 300)  // ✅ closure — no context required
    html.show('player-hud')          // ✅ same
  })

  onDestroy(() => {
    html.hide('player-hud')
  })
})
```

The factory runs once when the plugin is set up, with the engine context active. The handles (`transform`, `html`) capture everything they need at that point — they work as plain closures in any callback, sync or async.

---

## `withAsyncContext` — the escape hatch

If you genuinely need to call a composable **after** an `await` inside `onStart` or a custom async callback, use `withAsyncContext`:

```ts
import { withAsyncContext } from '@gwenjs/core'

const EnemyActor = defineActor(EnemyPrefab, () => {
  onStart(withAsyncContext(async () => {
    await spawnAnimation()
    useHTML().show('enemy-hp-bar')  // ✅ context restored
  }))
})
```

Write the async function directly inside `withAsyncContext(...)`. The context is there in each part of it, not while it waits: the earlier context comes back as soon as the function returns its promise. A function passed by name is not rewritten and loses the context at its first `await`.

`withAsyncContext` requires:
1. **`gwen dev` and `gwen build` already do it.** A hand-written Vite config gets the same transform through `gwenVitePlugin()`.
2. **Called from within an active engine context** — must be defined inside a factory (`defineActor`, `defineSystem`, `defineScene`), not at module top-level

::: warning Performance — avoid in high-frequency paths
`withAsyncContext` sets the engine context at each invocation. If used inside `onStart` of an actor that spawns hundreds of times per frame (bullets, particles), prefer the **capture pattern** above — it has no overhead at spawn time.
:::

::: tip Prefer the capture pattern
`withAsyncContext` is an escape hatch, not the default. If the capture pattern works for your use case, use it — it is simpler, faster, and requires no transform knowledge.
:::

---

## Systems — synchronous by design

System hooks (`onUpdate`, `onBeforeUpdate`, `onAfterUpdate`, `onRender`) run inside the frame loop and are always synchronous. They have no async variant by design — awaiting inside a frame would stall the engine.

The engine context is always active inside these hooks. No special handling is needed.

```ts
const RenderSystem = defineSystem(() => {
  const html = useHTML()  // ✅ captured in sync setup

  onUpdate((dt) => {
    html.update(dt)  // ✅ closure — always works
  })
})
```

---

## Error guide — `GwenContextError`

When a composable is called outside its context, GWEN throws a `GwenContextError`. `code` is the boundary. `composable` is the call. `validContexts` lists the callsites that are valid.

```ts
import { GwenContextError } from '@gwenjs/core'

try {
  useEngine()
} catch (e) {
  if (e instanceof GwenContextError) {
    console.log(e.code)          // 'CORE:OUTSIDE_ENGINE_CONTEXT'
    console.log(e.composable)    // 'useEngine'
    console.log(e.validContexts) // defineSystem(), defineActor(), ...
  }
}
```

### Diagnosing "context lost after await"

If you see `GwenContextError` thrown from code that is inside an `onEnter`, `onExit` or `onPreload`:

1. **`gwen dev` and `gwen build` already instrument awaits.** A hand-written config gets the transform through `gwenVitePlugin()`. Without that plugin, the transform does not run and contexts are not propagated.
2. **Check that the function is directly passed to `onEnter`/`onExit`/`onPreload`** — the transform looks for `onEnter(async () => {...})` or `onPreload(async (event) => {...})`. Assigning the function to a variable first defeats the transform.
3. **For `onStart` and custom callbacks**, use `withAsyncContext()` or the capture pattern.

### Diagnosing "called outside engine context"

If the error appears in code that is not inside any lifecycle callback at all:

```ts
// ❌ module top-level — no engine context
const engine = useEngine()
```

Use `engine.run()` to scope the context explicitly:

```ts
const engine = await createEngine(...)
engine.run(() => {
  // ✅ context active here
  const svc = useMyPlugin()
})
```

---

## Quick reference

| Where | Async composable calls work? | How |
|---|---|---|
| `defineSystem()` factory | ✅ Yes (sync) | Engine context active |
| `defineScene()` factory | ✅ Yes (sync) | Engine context active |
| `defineActor()` factory | ✅ Yes (sync) | Engine context active |
| `onUpdate` / `onRender` | ✅ Yes (sync) | Frame loop context |
| `onEnter` / `onExit` / `onPreload` | ✅ Yes (async) | Vite transform |
| `onStart` async after `await` | ⚠️ Opt-in | `withAsyncContext()` or capture pattern |
| Module top-level | ❌ Never | Use `engine.run()` |

---

## Next Steps

- **[Scenes](/essentials/scenes)** — `onEnter` and `onExit` in detail.
- **[Actors](/essentials/actors)** — Actor lifecycle and the capture pattern.
- **[Debug Mode](/advanced/debug-mode)** — Engine-wide debug flags and logging.
