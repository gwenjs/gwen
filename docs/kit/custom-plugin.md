---
title: Writing a Custom Plugin
description: How to create and register a custom GWEN plugin with @gwenjs/kit.
---

# Writing a Custom Plugin

A **plugin** is a TypeScript object conforming to the `GwenPlugin` interface. You create plugins using `definePlugin()` from `@gwenjs/kit/plugin`, which returns a factory function you can customize with options.

## The Basics

### Simple Plugin

Here's a basic input handling plugin:

```ts
// Example plugin
import { definePlugin } from '@gwenjs/kit/plugin'

declare module '@gwenjs/schema' {
  interface GwenProvides {
    input: { isKeyDown: (key: string) => boolean }
  }
}

const keys = new Set<string>()

export const InputPlugin = definePlugin({ provides: ['input'] }, () => ({
  name: 'input',
  setup(engine) {
    engine.hooks.hook('engine:init', () => {
      window.addEventListener('keydown', (e) => keys.add(e.key))
      window.addEventListener('keyup', (e) => keys.delete(e.key))
    })

    // Expose a service to systems
    engine.provide('input', {
      isKeyDown: (key: string) => keys.has(key),
    })
  },
}))
```

### Plugin with Options

Accept configuration when the plugin is instantiated:

```ts
// Example plugin
declare module '@gwenjs/schema' {
  interface GwenProvides {
    input: {
      isKeyDown: (key: string) => boolean
      isKeyPressed: (key: string) => boolean
    }
  }
}

interface InputOptions {
  repeatDelay: number
  preventDefault: string[] // Keys to prevent default on
}

const inputDefaults: InputOptions = { repeatDelay: 50, preventDefault: [] }

export const InputPlugin = definePlugin(
  { provides: ['input'], options: { defaults: inputDefaults } },
  (opts) => {
    const { repeatDelay, preventDefault } = opts
    const keys = new Set<string>()
    const lastRepeat = new Map<string, number>()

    return {
      name: 'input',
      setup(engine) {
        engine.hooks.hook('engine:init', () => {
          window.addEventListener('keydown', (e) => {
            if (preventDefault.includes(e.key)) e.preventDefault()
            keys.add(e.key)
          })
          window.addEventListener('keyup', (e) => keys.delete(e.key))
        })

        engine.provide('input', {
          isKeyDown: (key: string) => keys.has(key),
          isKeyPressed: (key: string) => {
            if (!keys.has(key)) return false
            const now = Date.now()
            const last = lastRepeat.get(key) ?? now - repeatDelay
            if (now - last >= repeatDelay) {
              lastRepeat.set(key, now)
              return true
            }
            return false
          },
        })
      },
    }
  },
)
```

### Declaring services and options

The first argument of `definePlugin` declares the services the plugin provides and the options it accepts. There are three forms:

```ts
declare module '@gwenjs/schema' {
  interface GwenProvides {
    clock: { now(): number }
    gravity: { value: number }
  }
}

// 1. No services, no options: the factory alone
export const Bare = definePlugin(() => ({ name: 'bare', setup() {} }))

// 2. Services, no options
export const Clock = definePlugin({ provides: ['clock'] }, () => ({
  name: 'clock',
  setup(engine) {
    engine.provide('clock', { now: () => performance.now() })
  },
}))

// 3. Options, with or without services (`provides` may be `[]`)
export const Gravity = definePlugin(
  { provides: ['gravity'], options: { defaults: { value: -9.8 } } },
  (opts) => ({
    name: 'gravity',
    setup(engine) {
      engine.provide('gravity', { value: opts.value })
    },
  }),
)

const plugin = Gravity({ value: -20 })
```

- Each `provides` key must be a key of `GwenProvides` and not a key of `GwenEngineServices`, the engine keys (`logger`, `errors`, `wasm:bridge`, `memory`, `transform:2d`, `transform:3d`, `introspection` (development builds only)). Augmenting `GwenEngineServices` in a plugin is reported as `AUGMENT_TARGET`: augment `GwenProvides`. In `setup`, `engine.provide` accepts only the declared keys at compile time. `provides` may be a function of the resolved options, `(opts) => [...]`.
- `options.defaults` gives the resolved shape and every default. The factory receives a frozen object: `defaults` merged one level deep with the caller's argument. A key the caller sets to `undefined` keeps its default. A nested object the caller passes replaces the nested default whole. The types reject an explicit `undefined` unless the option's type includes it.
- `options.validate` is an optional pure function that returns `GwenConfigIssue[]`. The factory never calls it and never throws for bad options. The plugin exposes the result as `plugin.validateOptions()`, and `plugin.provides` holds the deduplicated, frozen keys.
- `provides`, `validateOptions`, and `extensionApi` in the object the factory returns are type errors: `definePlugin` writes them.
- `engine.use()` checks the declaration at run time, for raw plugin objects too. `validateOptions()` runs first: issues reject with `CORE:PLUGIN_OPTIONS_INVALID`, `setup()` is not called, and nothing reaches `engine.errors`. A declared key that an installed or still-installing plugin, or the engine, already holds rejects with `CORE:PLUGIN_PROVIDE_DUPLICATE`; a second provider no longer overwrites the first. `engine.provide` on the `engine` argument of `setup()` throws `CORE:PLUGIN_PROVIDE_UNDECLARED` for a key outside `provides`, and a plugin without `provides` may not provide. When `setup()` resolves without every declared key, `use()` rejects with `CORE:PLUGIN_PROVIDE_MISSING` and the plugin is removed. `engine.provide` on the engine itself is unchanged.

### Declaring an extension API

A base sets `extensionApi: { major, minor }` on the first argument of `definePlugin`. That is the version of its extension surface, not the package version. `definePlugin` copies it onto the plugin as a frozen enumerable property. Leave it out of the factory return.

An extension names that base with `{ name, extensionApi }` inside `requires.plugins`. An object entry needs a registry entry with `extensionApi`, equal major. `isExtensionApiCompatible(required, actual)` is the check `engine.use` runs: `actual` is defined, the majors are equal, and `actual.minor` is greater than or equal to `required.minor`.

The base creates one registry per engine inside `setup` and calls callback items only through `invokeEach`. `register(owner, item)` returns an idempotent disposer. The extension passes that disposer to `onCleanup`. A throwing item emits one error naming its owner, that registration is disposed, and the next items still run. See [Extending a Plugin](/kit/extending-a-plugin) for the rule, the package layout and a complete example.

```ts
import { createExtensionRegistry, definePlugin, isExtensionApiCompatible } from '@gwenjs/kit/plugin'
import type { ExtensionRegistry } from '@gwenjs/kit/plugin'
import type { GwenExtensionService } from '@gwenjs/schema'

declare module '@gwenjs/schema' {
  interface GwenProvides {
    'widgets:extension': GwenExtensionService
  }
  interface GwenPluginRegistry {
    widgets: { readonly extensionApi: { readonly major: 1; readonly minor: 0 } }
  }
}

export const Widgets = definePlugin(
  { provides: ['widgets:extension'], extensionApi: { major: 1, minor: 0 } },
  () => ({
    name: 'widgets',
    setup(engine) {
      const presets: ExtensionRegistry<{ id: string }> = createExtensionRegistry({ name: 'presets' })
      engine.provide('widgets:extension', {
        extensionApi: { major: 1, minor: 0 },
        get registrations() {
          return presets.size
        },
      })
    },
  }),
)

const fits = isExtensionApiCompatible({ major: 1, minor: 0 }, { major: 1, minor: 2 })
```

### Registering a Plugin

There are two ways to register a plugin in GWEN. For local, project-specific plugins, drop a file in `src/plugins/` — no configuration needed. For plugins that need options from `gwen.config.ts`, wrap them in a local module at `src/modules/`.

See [Local Plugin (Auto-Discovery)](#local-plugin-auto-discovery) below for the full details and constraints.

## Local Plugin (Auto-Discovery)

The simplest way to add a plugin to your project: drop a `.ts` file in `src/plugins/`. GWEN discovers all files in that directory alphabetically and registers them automatically after `config.plugins`.

### Minimal example

```typescript
// src/plugins/analytics.ts
import { definePlugin } from '@gwenjs/kit/plugin'

export default definePlugin(() => ({
  name: 'analytics',
  setup(engine) {
    engine.hooks.hook('engine:init', () => {
      console.log('[analytics] session started')
    })
  },
}))
```

Two rules for local plugins:
1. **`export default`** — not a named export. The framework imports the default export.
2. **Factory, not instance** — export the `definePlugin(...)` result, not the result of calling it.

### Registration patterns

**Option A — Plugin with no external config (drop in `src/plugins/`):**

```typescript
// src/plugins/input.ts
import { definePlugin } from '@gwenjs/kit/plugin'

declare module '@gwenjs/schema' {
  interface GwenProvides {
    input: { isKeyDown: (key: string) => boolean }
  }
}

const keys = new Set<string>()

export default definePlugin({ provides: ['input'] }, () => ({
  name: 'input',
  setup(engine) {
    engine.hooks.hook('engine:init', () => {
      window.addEventListener('keydown', (e) => keys.add(e.key))
      window.addEventListener('keyup', (e) => keys.delete(e.key))
    })
    engine.provide('input', {
      isKeyDown: (key: string) => keys.has(key),
    })
  },
}))
```

**Option B — Plugin that needs options (wrap it in a local module):**

```typescript
// src/modules/input.ts
import { defineGwenModule } from '@gwenjs/kit/module'

interface InputOptions {
  repeatDelay?: number
  preventDefault?: string[]
}

export default defineGwenModule<InputOptions>({
  meta: { name: 'local:input' },
  defaults: { repeatDelay: 50, preventDefault: [] },
  setup(options, gwen) {
    gwen.addPlugin({ src: "./src/plugins/input", options })
  },
})
```

`defineGwenModule<InputOptions>` declares the options, and `defaults` gives their values. A local module has no call in `gwen.config.ts`: it runs with its `defaults`.

### Where a relative `src` starts

A `src` that starts with `./` or `../` is read from the root of the game, in `gwen.addPlugin`, `plugins` and `logger.providers`. It is not read from the folder of the file that writes it.

A module of a package writes the name of its package instead, such as `my-kit/plugin`. A relative `src` there is also read from the root of the game: if the game has a file at that path, that file is taken.

When no file is there, the build and the dev server stop with `VITE:PLUGIN_FILE_NOT_FOUND` ([Errors](/api/errors#vite-plugin-file-not-found)). The message gives the `src`, its `export` and the path that was tried.

### When to use a local module instead

If your plugin needs options, wrap it in a local module at `src/modules/`. Local plugins are always called with no arguments — all options must have defaults baked in. To let the user pass options in a module call, publish the module as a package.

| Need | Use |
|---|---|
| Plugin with no config | `src/plugins/my-plugin.ts` |
| Plugin with options | `src/modules/my-plugin.ts` wrapping the plugin |

See [Writing a Custom Module](/kit/custom-module) for the module approach.

### Hot reload in dev

An edit of a local plugin is applied in place. The engine waits for the frame in flight, tears the previous plugin down, installs the next one, and builds again the readers of its services (`packages/core/src/hmr/hot-replace-plugin.ts:4`). Closure state starts again when the plugin declares no `hot` (`packages/schema/src/plugin.ts:373`).

A file added or removed in `src/plugins/` reloads the page with `VITE:HMR_FILE_LIST_CHANGED` (`packages/vite/src/plugins/local-plugins.ts:132`, `packages/vite/src/hmr/server.ts:135`).

A plugin that names the swapped plugin in `requires.plugins`, directly or through another such plugin, is taken down and installed again with it. The same objects are installed in the order they were first installed. When the new plugin rejects one of them, the page reloads with `VITE:HMR_EXTENSION_API_MISMATCH` or `VITE:HMR_PLUGIN_SWAP_FAILED` (`packages/core/src/hmr/hot-replace-plugin.ts:233`, `packages/core/src/hmr/hot-replace-plugin.ts:152`). A plugin that names the swapped plugin keeps its `hot` state: `hot.save` runs before any teardown and `hot.restore` runs after its own install.

A plugin that does not name the swapped plugin and still requires one of its services, a scene or a plugin outside the swapped plugin and the plugins that name it that read such a service, or a rename of the plugin, still reloads the page with `VITE:HMR_PLUGIN_IN_USE` (`packages/core/src/hmr/hot-replace-plugin.ts:112`, `packages/core/src/hmr/hot-replace-plugin.ts:121`).

The page prints the reason after the reload (`packages/vite/src/entry-gen.ts:270`, `packages/vite/src/hmr/runtime.ts:187`).

### Keep state across a swap

`GwenPluginHot` is `{ save, restore }` (`packages/schema/src/plugin.ts:375`). `save` runs before the old plugin tears down. `restore` runs after the new `setup` and receives the saved value by reference (`packages/schema/src/plugin.ts:372`). A plugin with no `hot` starts fresh (`packages/schema/src/plugin.ts:373`). A throw in `save` or `restore` leaves the swap applied. The page prints `hot state not restored` (`packages/core/src/hmr/hot-replace-plugin.ts:176`, `packages/vite/src/hmr/runtime.ts:264`). The engine reports `CORE:PLUGIN_RUNTIME_ERROR` and names the plugin (`packages/core/src/hmr/hot-replace-plugin.ts:69`). This runs in dev only (`packages/core/src/hmr/hot-replace-plugin.ts:2`).

```ts check
import { definePlugin } from '@gwenjs/kit/plugin'

export const Score = definePlugin(() => {
  let points = 0
  return {
    name: 'score',
    setup(engine) {
      engine.hooks.hook('engine:update', () => {
        points += 1
      })
    },
    hot: {
      save: () => points,
      restore(state) {
        if (typeof state === 'number') points = state
      },
    },
  }
})
```

### Constraints

::: warning Flat files only
`src/plugins/audio.ts` ✅ — `src/plugins/audio/index.ts` ❌. Subdirectories are not scanned.
:::

## Plugin Lifecycle

Each plugin receives a `setup()` function that runs once when the engine initializes, before any scenes load.

### Available Hooks

```ts
export const MyPlugin = definePlugin(() => ({
  name: 'my-plugin',
  setup(engine) {
    // Called once during engine init
    // Register services, event listeners, etc.

    engine.hooks.hook('engine:init', () => {
      // Called by engine.start(), after every plugin is set up
      // Safe to use engine features here
    })

    engine.hooks.hook('engine:stop', () => {
      // Called before engine shutdown
      // Cleanup listeners, free resources
    })
  },

  teardown() {
    // Called by engine.unuse() and engine.stop(), after this plugin's services are removed.
  },
}))
```

A plugin takes part in scene preloading through `scene:preload`. Register the handler in `setup()` with `engine.hooks.hook`. The router awaits those handlers before the current scene leaves. Dismissing an overlay does not run a preload. `event.kind` tells a base scene (`scene`) from an overlay that opens (`modal` or `passthrough`).

## Frame callbacks are hooks

`engine.use()` rejects a plugin that declares a frame callback. The code is `CORE:PLUGIN_INVALID_SHAPE`. Register the hook in `setup()`. Only own keys are checked.

| Key | Hook |
| --- | --- |
| `onBeforeUpdate` | `engine:before-update` |
| `onUpdate` | `engine:update` |
| `onAfterUpdate` | `engine:after-update` |
| `onRender` | `engine:render` |
| `onStart` | `engine:start` |
| `onStop` | `engine:stop` |
| `onDestroy` | `engine:stop` |

```ts
setup(engine) {
  engine.hooks.hook('engine:update', (dt) => {
    // dt is seconds
  })
}
```

In a development build with `debug: true`, an own key other than `name`, `setup`, `teardown`, `onError`, `requires`, `hot`, `provides`, `validateOptions`, or `extensionApi`, and not starting with `_`, logs a warning and is ignored.

The same keys fail at compile time. `definePlugin` replaces every key outside `name`, `setup`, `teardown`, `onError`, `requires` and `hot` with a `PluginKeyError` message, so an extra key in the returned object is a type error. Declare the options in the first argument, `definePlugin({ provides: [], options: { defaults } }, (opts) => ...)`. Leave the type arguments to inference: the options type comes from `options.defaults`.

## Teardown

`engine.unuse(name)` and `engine.stop()` call `teardown()`. `stop()` calls it after the `engine:stop` hook, in reverse install order. A teardown must be idempotent with work the plugin already did on `engine:stop`. Services provided through the `engine` argument of `setup()`, including after `setup()` resolves, are removed before `teardown()` runs. `useEngine().provide(...)` is not removed. Replacing an engine-owned key (`wasm:bridge`, `logger`, `errors`, `memory`, `transform:2d`, `transform:3d`, `introspection` (development builds only)) does not make `stop()` or `unuse()` remove that key.

## Requirements

A plugin names what must already be installed. `engine.use()` checks `requires` before `setup()`. GWEN does not reorder or install those requirements for you.

```ts
declare module '@gwenjs/schema' {
  interface GwenPluginRegistry { input: {} }
}

export const GamePlugin = definePlugin(() => ({
  name: 'game',
  requires: {
    plugins: ['input'],
    services: ['logger'],
  },
  setup(engine) {
    engine.inject('logger')
  },
}))
```

`plugins` are checked first, then `services`, each in the order written. A service the engine already provides (`wasm:bridge`, `logger`, `errors`, `memory`, `transform:2d`, `transform:3d`, `introspection` (development builds only)) counts as installed. A plugin whose `setup()` is still running does not.

When a name is missing, `engine.use()` rejects `GwenPluginDependencyError` with code `CORE:PLUGIN_DEPENDENCY_MISSING` and does not call `setup()`. Calling `use()` again with a name that is already installed resolves. In a development build with `debug: true` it also logs a warning.

An actor name is one definition on an engine. The same definition again resolves with no warning. `use()` rejects another `defineActor` under a held name with [`CORE:ACTOR_NAME_DUPLICATE`](/api/errors#core-actor-name-duplicate). A development build may let such a definition pass until the page reloads; a release build always refuses it.

`optional` names services that may be absent. `use()` does not check them. `unuse()` does not count them as dependents.

## Optional services

Read an optional service with `optionalService` or `tryInject`. Both are typed through `GwenProvides`. `tryInject` returns `GwenProvides[K] | undefined`. Neither throws when the key is absent.

```ts run
import assert from "node:assert/strict";
import { optionalService } from "@gwenjs/kit/plugin";

const logger = optionalService(engine, "logger");
assert.equal(typeof logger.current?.warn, "function");
```

`watchService(key, onChange)` subscribes during `setup()` and calls `onChange` with the current value. A replacement calls `onChange` with the value still stored. A removal calls `onChange(undefined)`. The function it returns stops the subscription. Removing the plugin does too.

`service:provided` and `service:removed` carry `{ key, value, owner, reason }`. `reason` is `install`, `unuse`, `stop`, `overwrite`, or `hot-replace` (a dev-server swap). On a replacement, `service:removed` names the previous owner and `service:provided` names the plugin that stored the new value. Engine-owned keys (`wasm:bridge`, `logger`, `errors`, `memory`, `transform:2d`, `transform:3d`, `introspection` (development builds only)) do not fire these hooks. A plugin's `provide` calls during `setup()` are announced after `setup()` resolves and before `plugin:registered`, and only when every declared key is present. A failed `setup()`, an undeclared `provide` or a missing declared key announces nothing. A `provide` of a declared key after `setup()` has resolved is announced then.

## Providing Services

Use `engine.provide()` to register a service that systems can access. Merge the key into `GwenProvides` first, and list it in the plugin's `provides`. A key outside `provides` throws `CORE:PLUGIN_PROVIDE_UNDECLARED`. Service keys have no naming rule except the reserved prefix `renderer:<name>`. Only a `RendererService` value may use that prefix. Nothing checks this prefix yet.

```ts
declare module '@gwenjs/schema' {
  interface GwenProvides {
    myService: { getData(): unknown; setData(val: unknown): void }
  }
}

engine.provide('myService', {
  getData() { /* ... */ },
  setData(val) { /* ... */ },
})
```

A custom hook name is typed the same way, by merging into `GwenRuntimeHooks`. Both interfaces come from `@gwenjs/schema`.

Access the service in a system using `useService()`:

```ts
import { defineSystem, useService, onUpdate } from '@gwenjs/core/system'

export const MySystem = defineSystem(function MySystem() {
  const myService = useService('myService')

  onUpdate(() => {
    const data = myService.getData()
  })
})
```

## Writing Reusable Composables

Plugins often need to expose composables — functions like `useHTML()` or `useDynamicBody()` that game code calls inside actors (and eventually scenes) to acquire a resource and have it cleaned up automatically.

### Name the composable first

The first line of a composable that needs an actor is `useEntityId('useMyThing')`, whatever it calls next. Outside an actor, the error then names your composable, not a call inside it.

```ts check
import { useEntityId, useSelf } from '#gwen/actor'
import { onUpdate } from '#gwen/system'

export function usePlatformerMovement(speed = 120) {
  const id = useEntityId('usePlatformerMovement')
  const self = useSelf()
  const position = { x: 0 }
  onUpdate((dt) => {
    position.x += speed * dt
    if (position.x > 1000) self.release()
  })
  return { id, position }
}
```

A composable of a system or of a scene starts with `useEngine('useMyThing')`. It checks only that an engine is current. A later call made in the wrong place still reports its own name.

```ts check
import { useEngine } from '#gwen/core'

export function useFrameNumber() {
  const engine = useEngine('useFrameNumber')
  return () => engine.frameCount
}
```

### `onCleanup` — the right lifecycle primitive

When writing a composable, call `getCurrentScope()?.onCleanup(fn)` with `getCurrentScope` from `@gwenjs/kit` instead of `onDestroy` from `@gwenjs/core/actor`. A kit plugin depends on `@gwenjs/kit`, not on `@gwenjs/core`.

```ts
// ✅ CORRECT — works in actors, scenes, plugins and any other context that opens a scope
import { getCurrentScope } from '@gwenjs/kit'
import { useEngine } from '#gwen/core'
import { useService } from '@gwenjs/core/system'

export function useParticles(opts?: { layer?: string }): ParticleHandle {
  useEngine('useParticles')
  const service = useService('renderer:particles')
  const handle = service.allocateHandle(opts?.layer ?? 'game')
  getCurrentScope()?.onCleanup(() => handle.destroy())   // runs whenever the surrounding scope ends
  return handle
}
```

```ts
// ❌ WRONG — throws if called outside a defineActor() factory
import { onDestroy } from '@gwenjs/core/actor'

export function useParticles(): ParticleHandle {
  const service = useService('renderer:particles')
  const handle = service.allocateHandle('game')
  onDestroy(() => handle.destroy())   // error: no active actor context
  return handle
}
```

### How `onCleanup` works

`getCurrentScope()?.onCleanup(fn)` registers `fn` on the active GwenScope. In a plugin `setup()`, that plugin scope runs the callbacks in LIFO order on `engine.unuse(name)` and on `engine.stop()`. `getCurrentScope()` is `null` outside a scope, so the optional call registers nothing there and the cleanup never runs.

| Scope | Cleanup trigger |
|---|---|
| `defineActor()` factory | Actor despawned |
| `definePlugin()` setup | On `engine.unuse(name)` or `engine.stop()` (LIFO) |
| `defineScene()` factory | The scene is left (`replace`, `back()`, `close` of an overlay) or at `engine.stop()` |
| `withCleanup(() => { ... })` | Manual `dispose()` call |

If a cleanup of an actor or plugin scope throws, the other cleanups still run, and so does the rest of the dispose. The first error is rethrown (a plugin reports it as a teardown error, an actor despawn rethrows it). Later errors are logged, not rethrown. A `withCleanup` disposer follows the same rule: it runs every cleanup in LIFO order, then rethrows the first error and logs the later ones under the tag `withCleanup`.

`onCleanup` from `#gwen/core` is the strict form. Outside a scope or a `withCleanup` block it throws `CORE:OUTSIDE_CLEANUP_CONTEXT`. Use it when a missing scope is a bug, and `getCurrentScope()?.onCleanup(fn)` when the composable may run without one.

### Composable pattern for plugin authors

```ts
import { getCurrentScope } from '@gwenjs/kit'
import { useEngine } from '#gwen/core'
import { useService } from '@gwenjs/core/system'
import type { MyHandle } from './types.js'

/**
 * Acquires a resource from MyPlugin and releases it automatically
 * when the enclosing scope ends (actor despawn, scene exit, etc.).
 *
 * Call it inside a scope: `defineActor()`, `defineScene()` or `definePlugin()`.
 * Outside a scope `getCurrentScope()` is `null` and the release never runs.
 */
export function useMyResource(id: string): MyHandle {
  useEngine('useMyResource')
  const service = useService('my-plugin')
  const handle = service.acquire(id)
  getCurrentScope()?.onCleanup(() => handle.release())
  return handle
}
```

Game code then has automatic lifecycle management with no manual cleanup:

```ts
export const PlayerActor = defineActor(PlayerPrefab, () => {
  const particles = useMyResource('trail')   // released on despawn automatically
  onUpdate((dt) => particles.setPosition(Position.x[id], Position.y[id]))
})
```

A composable that must act after the whole factory registers `onFactoryEnd(fn)`. `fn` runs when the factory has returned, before every `onStart`, in registration order. It runs outside the actor context: read the id and the services in the composable. A throw aborts the spawn, as an `onStart` throw does. A pool reuse runs no factory, so `fn` does not run again. A dev hot swap runs it again. It is not auto-imported: import it by hand. `onFactoryEnd` answers `true`. In the `enter` and `exit` of a `useStates()` state no factory runs: it registers nothing and answers `false`, so do the work at once there.

```ts
import { onFactoryEnd, useEntityId } from '#gwen/actor'
import { useService } from '@gwenjs/core/system'

export function useMySprite(options = { layer: 0 }) {
  const id = useEntityId('useMySprite')
  const service = useService('my-plugin')
  // The factory can still change `options` here.
  onFactoryEnd(() => service.createSprite(id, options))
  return options
}
```

### Using `withCleanup` directly

A plugin `setup()` already runs in a plugin scope. `onCleanup` there runs on `engine.unuse(name)` and `engine.stop()`, in LIFO order, without `withCleanup`. Use `withCleanup` only outside a GwenScope:

```ts
import { withCleanup, onCleanup } from '#gwen/core'

const [handle, dispose] = withCleanup(() => {
  const h = service.acquire('my-resource')
  onCleanup(() => h.release())
  return h
})

// Later, when done:
dispose()  // releases the resource
```

::: tip Scene support
`onEnter` runs in an entry scope, so `onCleanup` works there. The callback runs when the scene is left, put to sleep or stopped, after `onExit`. All composables work transparently in scenes.
:::

### `tryUseEngine()`

`tryUseEngine()` returns the engine `useEngine()` returns, or `undefined` where `useEngine()` throws `CORE:OUTSIDE_ENGINE_CONTEXT`. It never throws. Use it when a plugin must work with or without an engine.

```ts
import { tryUseEngine } from '@gwenjs/kit'

export function logIfRunning(message: string): void {
  const engine = tryUseEngine()
  if (engine === undefined) return
  engine.logger.info(message)
}
```

`reportRejectedHook` and `asFullEngine` are exports of `@gwenjs/core`. `tryUseEngine` stays in `@gwenjs/kit`.

```ts
import { asFullEngine, reportRejectedHook } from '@gwenjs/core'
```

`reportRejectedHook(engine, source, hook, result)` emits one `errors` event when `result` is a rejected `callHook` promise: level `error`, code `CORE:PLUGIN_RUNTIME_ERROR`, the message, `source`, the same `error` object, and `context` `{ frame: engine.frameCount, hook }`. It sets no `target`. A sync return and a resolved promise emit nothing. A `null` engine emits nothing and does not catch the promise.

`asFullEngine(base)` returns the object a plugin `setup()` received, typed with `errors` and `frameCount`.

### Test the composable surface

`@gwenjs/plugin-conformance` exports `runComposableSurfaceSuite(entry, { allow })`. Call it at the top of a test file with the main entry of your package:

```ts
// tests/composable-surface.test.ts
import { runComposableSurfaceSuite } from '@gwenjs/plugin-conformance'
import * as entry from '../src/index'

runComposableSurfaceSuite(entry, { allow: ['formatScore'] })
```

It registers three kinds of rows in a `composable surface` describe:

- `every function export matches a prefix rule` fails on a function export whose name does not match `^(define|use|on|place|create|get|with|set|bind|clear|is|try)[A-Z]`. Classes are skipped. A name in `allow` is exempt. An `allow` name that is not a function export fails the row. A name that already follows the prefix rule is accepted and has no effect.
- `<name> outside any context throws GwenContextError` is registered for each `use*` and `on*` function export. It calls the export with no argument and requires an instance of `GwenContextError` from `@gwenjs/kit`. An export that returns, or that throws another error, fails.
- `<name> outside any context returns undefined` is registered for each `try*` function export, the non-throwing twin of a `use*`. It calls the export with no argument and requires it to return `undefined`. An export that throws (a `GwenContextError` or another error) or that returns a value fails, and the message names the export.

The suite needs `vitest` and `@gwenjs/kit` in your project.

`describePluginConformance` runs the whole runtime suite: see [Plugin Conformance](/kit/plugin-conformance).

## Error Handling

`onError` runs when this plugin's `setup()`, `teardown()` or a hook handler it registered before the first `await` in `setup()` throws:

```ts
export const MyPlugin = definePlugin(() => ({
  name: 'my-plugin',
  setup(engine) {
    engine.hooks.hook('engine:render', () => { /* ... */ })
  },

  onError(error, context) {
    if (context.hook === 'engine:render') {
      // This plugin treats a render error as harmless: skip isolation and the bus event
      context.recover()
      return
    }
    // Not recovered: the plugin is isolated and the error is published on the error bus
    if (error instanceof Error) console.error(`[my-plugin] ${error.message}`)
  },
}))
```

`error` is `unknown`. The `context` object provides:
- `phase` — `'setup'`, `'teardown'`, `'onBeforeUpdate'`, `'onUpdate'`, `'onAfterUpdate'`, `'onRender'`, or `'hook'` for any other hook. `engine:render` maps to `'onRender'`
- `hook` — The hook name, when a hook handler threw
- `frame` — The frame index at the time of the error
- `recover()` — Mark the error as handled. The target is not isolated and no bus event is published

`onError` is not called for a WebAssembly trap, so `recover()` cannot handle one. A handler registered after an `await`, or for `engine:memory-grow`, never reaches `onError`. `recover()` does not make `engine.use()` resolve either: a `setup()` that threw still rejects.

## Single error path

A plugin error takes one path, whether it comes from `setup()`, `teardown()` or a hook.

- `setup()` throws: the bus receives `CORE:PLUGIN_SETUP_ERROR`, then `engine.use()` rejects with the original error, not wrapped.
- `teardown()` or a hook handler throws: the bus receives `CORE:PLUGIN_RUNTIME_ERROR`, and the `plugin:error` hook fires.

Listen with `engine.errors.on` (see [Error Bus](/advanced/error-bus)) or hook `plugin:error`. Neither sees an error that `recover()` handled. `plugin:error` does not fire for a `setup()` error. A WebAssembly trap publishes `CORE:WASM_PANIC` instead.

## Scope-bound composables

Three composables read the scope the engine opens around `setup()`. Import them from `@gwenjs/kit`, the root entry, not `@gwenjs/kit/plugin`.

| Composable | Returns |
|---|---|
| `useLogger()` | The engine logger, tagged `plugin:<name>` in a plugin |
| `useErrorReporter()` | `{ report(code, message, cause?) }`. `report` throws a `GwenError` and logs nothing. `code` is `NAMESPACE:REASON` |
| `usePerfMark(label)` | A stop function that logs the elapsed time at debug level and returns it in milliseconds |

```ts
import { definePlugin } from '@gwenjs/kit/plugin'
import { useLogger, useErrorReporter } from '@gwenjs/kit'

export const MyPlugin = definePlugin(() => ({
  name: 'my-plugin',
  setup() {
    const log = useLogger()
    const { report } = useErrorReporter()
    log.info('ready')
    // Later, in a closure: report('MY_PLUGIN:BAD_CONFIG', 'Missing key')
  },
}))
```

Call them before the first `await` in `setup()`. After an `await`, or outside a scope, they throw `GwenContextError` with code `CORE:OUTSIDE_ENGINE_CONTEXT`. Capture the logger in a variable and use it from the closure.

## Scene options

A plugin adds its own keys to the options of a scene by declaration merging on `GwenSceneOptions` from `@gwenjs/schema`. Game code then writes them in the third argument, `defineScene(name, factory, { ... })`, and the plugin reads them from `entry.options` in the `scene:stack` hook. A key core already declares cannot be redeclared with another type (TS2717).

```ts
import { definePlugin } from '@gwenjs/kit/plugin'

declare module '@gwenjs/schema' {
  interface GwenSceneOptions {
    /** On a modal overlay: dim the scenes it covers. */
    readonly dimCovered?: boolean
  }
}

export const DimPlugin = definePlugin(() => ({
  name: 'dim-covered',
  setup(engine) {
    engine.hooks.hook('scene:stack', (_names, entries) => {
      for (const entry of entries) {
        if (entry.kind !== 'scene' && entry.options.dimCovered === true) {
          // Dim the scenes this overlay covers.
        }
      }
    })
  },
}))
```

## In Practice

### Audio Plugin Example

Here's a realistic audio plugin using a library like Howler.js:

```ts
import { definePlugin } from '@gwenjs/kit/plugin'
import { defineGwenModule } from '@gwenjs/kit/module'
import { Howl } from 'howler'

interface AudioOptions {
  volume?: number
}

class AudioManager {
  private sounds = new Map<string, Howl>()

  constructor(private volume: number = 0.8) {}

  load(name: string, src: string) {
    const sound = new Howl({ src, volume: this.volume })
    this.sounds.set(name, sound)
  }

  play(name: string) {
    this.sounds.get(name)?.play()
  }

  stop(name: string) {
    this.sounds.get(name)?.stop()
  }

  setVolume(vol: number) {
    this.volume = Math.max(0, Math.min(1, vol))
    this.sounds.forEach((sound) => sound.volume(this.volume))
  }

  dispose() {
    this.sounds.forEach((sound) => sound.unload())
    this.sounds.clear()
  }
}

declare module '@gwenjs/schema' {
  interface GwenProvides {
    audio: AudioManager
  }
}

const audioDefaults: AudioOptions = {}

export const AudioPlugin = definePlugin(
  { provides: ['audio'], options: { defaults: audioDefaults } },
  (opts) => ({
    name: 'audio',
    setup(engine) {
      const manager = new AudioManager(opts.volume)
      engine.provide('audio', manager)

      engine.hooks.hook('engine:stop', () => {
        manager.dispose()
      })
    },
  }),
)

// Module to package the plugin
export default defineGwenModule({
  meta: { name: '@gwenjs/audio' },
  defaults: { volume: 0.8 },
  setup(options, gwen) {
    gwen.addPlugin({ src: "@gwenjs/audio", export: "AudioPlugin", options })
    gwen.addAutoImports([
      { name: 'useAudio', from: '@gwenjs/audio' },
    ])
  },
})
```

Use in a system:

```ts
import { defineSystem, useService, onUpdate } from '@gwenjs/core/system'

export const SoundEffectSystem = defineSystem(function SoundEffectSystem() {
  const audio = useService('audio')

  audio.load('jump', '/sounds/jump.mp3')
  audio.load('coin', '/sounds/coin.mp3')

  onUpdate(() => {
    // Play sounds based on game events
  })
})
```

## API Summary

### definePlugin

Factory function to create a plugin:

```ts
const MyPlugin = definePlugin(declaration, (opts) => ({
  name: string
  requires?: { plugins?: (GwenPluginName | GwenExtensionRequirement)[]; services?: GwenServiceKey[]; optional?: GwenServiceKey[] }
  setup(engine: GwenEngineBase): void | Promise<void>
  teardown?(): void | Promise<void>
  onError?(error: unknown, context: PluginErrorContext): void
  hot?: GwenPluginHot
}))
```

`declaration` is `{ provides, extensionApi?, options?: { defaults, validate? } }`. A plugin with neither services nor options passes only the factory: `definePlugin(() => ({ ... }))`.

### GwenEngineBase

The engine API available in `setup()`:

| Method | Purpose |
|--------|---------|
| `provide<K extends GwenServiceKey>(key, value)` | Register a service. `value` is `GwenProvides[K]` |
| `inject<K extends GwenServiceKey>(key)` | Return `GwenProvides[K]`. Throws when the key is absent |
| `tryInject<K extends GwenServiceKey>(key)` | Return `GwenProvides[K] \| undefined` |
| `hooks.hook(name, callback)` | Register frame work or a lifecycle callback. `engine:init` fires at `engine.start()` after every plugin is set up. Viewports declared on the render host already exist at setup. `engine:start` fires when the loop begins |

### PluginErrorContext

```ts
interface PluginErrorContext {
  phase: 'setup' | 'teardown' | 'onBeforeUpdate' | 'onUpdate' | 'onAfterUpdate' | 'onRender' | 'hook'
  hook?: string
  frame: number
  recover(): void
}
```

## WASM Plugins

Plugins can load a `.wasm` binary and interact with it via typed memory views and ring buffers. Call `engine.loadWasmModule()` inside `setup()`:

```ts check
import { definePlugin } from '@gwenjs/kit/plugin'

interface PhysicsExports extends WebAssembly.Exports {
  step(dt: number): void
}

export const PhysicsPlugin = definePlugin(() => ({
  name: 'PhysicsPlugin',
  async setup(engine) {
    const handle = await engine.loadWasmModule<PhysicsExports>({
      name: 'my-physics',
      url: new URL('./my-physics.wasm', import.meta.url),
      memory: {
        regions: [
          { name: 'agents', byteOffset: 65536, byteLength: 409600, type: 'f32' },
        ],
      },
      channels: [
        {
          name: 'commands',
          direction: 'ts→wasm',
          capacity: 256,
          itemByteSize: 16,
          byteOffset: 475136, // after the region: 65536 + 409600
        },
      ],
      step: (handle, dt) => {
        handle.exports.step(dt)
      },
    })

    // Memory region view — always live after memory.grow()
    const agents = handle.region('agents')
    agents.f32[0] = 1.0

    // Ring buffer
    const cmd = handle.channel('commands')
    const data = new Float32Array([1, 0, 0, 0])
    cmd.push(data)  // returns false if full
  },
  teardown() {},
}))
```

Give the binary as `url`, `bytes` or `module`, exactly one of the three. `bytes` and `module` do no fetch, which suits Node:

```typescript
import { readFile } from 'node:fs/promises'

const handle = await engine.loadWasmModule({ name: 'my-physics', bytes: await readFile('./my-physics.wasm') })
```

`maxBytes` caps a `url` or `bytes` source before compile (default `16 MiB`, `16777216` bytes). A `module` source is already compiled and is not checked (`packages/core/src/engine/engine-types.ts:74`).

### Typed names {#typed-names}

The Vite plugin `gwen:wasm-modules-dts` reads the `loadWasmModule` calls of your source and writes `.gwen/types/wasm-modules.d.ts`. That file augments `GwenWasmModules` from `@gwenjs/schema`, so `engine.getWasmModule('nav')` and `useWasmModule('nav')` are typed with no hand-written entry, and a name that is not listed is a type error.

```typescript
import type { NavExports } from './nav-types'

const handle = await engine.loadWasmModule<NavExports>({ name: 'nav', url })
```

The file is written when Vite starts, and again when a saved source file changes. It is rewritten only when its content changes. With `gwenVitePlugin`, `dts: false` writes nothing and `gwenDir` moves it. `gwen()` takes neither option and always writes `.gwen/types/wasm-modules.d.ts`. The plugin scans `src`, plus `localPluginsDir` and `localModulesDir` when they point outside `src`.

A call is listed when `name` is a string literal and `T` is a type imported by name. Import the type from its own module. An import specifier is copied as written, so an alias such as `@/x` must resolve in your own tsconfig; a relative one is rewritten from the generated file. A call that cannot be listed is not dropped silently. It becomes a `// skipped <file>:<line>: <reason>` line in the generated file:

| Reason | Cause |
|---|---|
| `non-literal name` | `name` is a variable, a template literal or missing |
| `no type argument` | the call has no `<T>`, so `getWasmModule('nav')` stays a type error |
| `type not importable` | `T` is declared in the same file, is generic, is written inline or comes from a namespace import |

The same name with the same type in several files is one entry. The same name with two different types throws `VITE:WASM_MODULE_DUPLICATE`, names both locations, and keeps the previous file.

Limits:

- The plugin matches the method name `loadWasmModule` on any object, and a bare call bound by a destructuring pattern. A local function with that name, an aliased method, `.call`, `.apply` and `engine['loadWasmModule']` are not seen.
- `.d.ts`, test and spec files, `node_modules`, `.vue` and `.svelte` sources are not read. A module shipped by an npm package declares its own entry: nothing is generated for it.
- Vite 8 reports no file creation or deletion to `handleHotUpdate`. After you add or delete a file that holds a call, restart the dev server.
- The file is written by the Vite plugin only. `gwen prepare` does not write it.
- Remove any hand-written `GwenWasmModules` entry for a listed name. A second declaration with another type is TS2717.

### WasmModuleOptions

| Field | Type | Description |
|---|---|---|
| `name` | `string` | Unique identifier — use with `useWasmModule('name')` in systems |
| `url` | `URL \| string` | Path to the `.wasm` binary. Fetched. Exactly one of `url`, `bytes`, `module` |
| `bytes` | `BufferSource` | Raw `.wasm` bytes. Compiled in process, no fetch |
| `module` | `WebAssembly.Module` | Already compiled module. No fetch, no compile |
| `maxBytes` | `number` | Byte cap for `url`/`bytes` before compile; default 16 MiB. Not checked for `module` |
| `memory.regions` | `WasmMemoryRegion[]` | Named slices of WASM linear memory |
| `channels` | `WasmChannelOptions[]` | Ring buffers for TS↔WASM message passing |
| `transformRegion` | `string` | Optional name of a `memory.regions` entry that receives the per-frame transform copy |
| `step` | `(handle, dt) => void` | Per-frame callback (optional). `dt` is seconds |

### Transform region

`transformRegion` names one entry of `memory.regions`. Each frame, before `step`, the engine copies that frame's world transforms into the start of the region. The copy is one bulk write. The module only reads it. Writes there are overwritten next frame and never reach core memory.

The offset is the export `gwen_<name>_ptr()` when the module provides it, otherwise the region's `byteOffset`. Without `transformRegion`, `transform_buffer_ptr()` returns `0` and nothing is copied.

When that export exists, the engine instantiates the module twice. The first instance reads the offset. The second is the handle the game keeps. The `start` function runs on both instances. The second `start` sees the offset the first export returned. The plugin API version is checked before that offset is accepted. A probe offset that differs from the second instance is `CORE:WASM_MODULE_REGION_INVALID`.

Import `gwen.transform_buffer_ptr`, `gwen.transform_stride` (`32`), `gwen.max_entities`, and `gwen.abi_version`. `abi_version` returns `2_001_000` and stays constant for the life of the module. Layout is little-endian, `32` bytes per entity index:

| Offset | Type | Meaning |
|---|---|---|
| 0 | f32 | world x |
| 4 | f32 | world y |
| 8 | f32 | world rotation, radians |
| 12 | f32 | world scale x |
| 16 | f32 | world scale y |
| 20 | u32 | bit 0 = the slot has a transform; every other bit is 0 |
| 24 | 8 bytes | reserved, zeros |

A slot with no transform is `32` zero bytes. Bytes past `maxEntities * 32` are left untouched.

### WasmRegionView

```typescript
const region = handle.region('agents')
region.f32   // Float32Array
region.u8    // Uint8Array
region.i32   // Int32Array
// Views are always backed by current ArrayBuffer after memory.grow()
```

### WasmRingBuffer

```typescript
const buf = handle.channel('commands')
buf.push(data)   // enqueue — returns false if full
buf.pop(dest)    // dequeue into dest — returns false if empty
buf.length       // items in buffer
buf.empty        // true if nothing to pop
buf.full         // true if push would fail
```

### Plugin ABI

The current ABI version is `2_001_000` (v2.1.0). The number is `major * 1_000_000 + minor * 1_000 + patch`.

`loadWasmModule` rejects a module whose `gwen_plugin_api_version` export is missing, not a function, or not exactly that number. The error is `GwenWasmAbiError` with code `CORE:WASM_MODULE_ABI_MISMATCH`. The message names the module and both versions. When the export is absent or not a function, the actual version reads "none declared". The module is not registered. The engine keeps running.

A later change bumps the number by 1_000 in the same pull request when it changes any of these:

- a `gwen` import name, its signature, or the meaning of the value it returns
- the transform region layout (slot size, field offsets, or flag bits)
- the ring-buffer channel layout, or the `gwen_<name>_ring_ptr` / `gwen_<name>_ptr` export convention

A change to a core export does not bump this number. The core ships with its own JavaScript glue.

In Rust, `gwen_plugin_abi!()` emits `gwen_plugin_api_version() -> i32` and returns `GWEN_PLUGIN_API_VERSION` from `gwen-wasm-utils`. Recompile the plugin after a bump. The host import `gwen.abi_version() -> i32` returns the same number for the life of the module.
