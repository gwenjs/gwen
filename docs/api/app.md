---
title: "@gwenjs/app"
description: "API reference for @gwenjs/app."
---

# @gwenjs/app

`pnpm add @gwenjs/app`

High-level app configuration and module system for GWEN projects. Integrates with the build system and plugin ecosystem.

## Configuration

### defineConfig(input)

**Signature:**
```ts check
import type { GwenUserConfig } from '@gwenjs/app'

declare function defineConfig(input: GwenUserConfig): GwenUserConfig
```

**Description.** Defines the top-level GWEN app configuration. Used in your app config file (typically `gwen.config.ts`).

**Parameters:**
| Param | Type | Description |
|---|---|---|
| input | `GwenUserConfig` | Configuration object |

**Returns:** `GwenUserConfig` — validated configuration.

**Example:**
```ts check
import { defineConfig } from '@gwenjs/app'
import physics2d from '@gwenjs/physics2d/module'

export default defineConfig({
  modules: [physics2d()],
  engine: {
    maxEntities: 10_000,
    variant: 'physics2d',
  },
})
```

## Configuration Options

### GwenUserConfig

**Properties:**

| Property | Type | Default | Description |
|---|---|---|---|
| `mainScene` | `GwenSceneName` | first scene file | Name of the initial scene (must match the first argument of a `defineScene()` call). By default the framework picks the first scene file alphabetically — set this explicitly when your initial scene is not the first one. |
| `modules` | `GwenModuleEntry[]` | `[]` | Modules to activate. Each entry is a module call, or a module value with no options. Import the module from `<pkg>/module` and pass its options in the call (e.g. `physics2d({ pixelsPerMeter: 50 })`). |
| `contracts` | `{ visual?: string, hud?: string }` | — | The module behind each contract entry `#gwen/<entry>`, by its `meta.name`. Needed when two modules implement one entry and something imports it: without it that import fails `APP:CONFIG_INVALID`. Read by the build only: the browser does not get it. See [Contract Entries](/kit/custom-module#contract-entries). |
| `engine.maxEntities` | `number` | `10_000` | Max simultaneous entities. Integer from `1` to `2_000_000`. See [Sizing](/essentials/engine#sizing). |
| `engine.targetFPS` | `number` | `0`, or `60` with `loop: 'external'` | Limit of pictures per second, in the variable and the fixed loop. `0` = no limit. |
| `engine.variant` | `'light' \| 'physics2d' \| 'physics3d'` | the core build the modules declare, else `'light'` | WASM core variant to load. A module declares its core build in `meta.coreBuild.id`; `GwenApp.setupModules` sets this field to it. Written explicitly, it must match the declared core build. |
| `engine.loop` | `'internal' \| 'external'` | `'internal'` | Who owns the game loop (`requestAnimationFrame`). |
| `engine.maxDeltaSeconds` | `number` | `0.1` | Maximum delta time clamp per frame (seconds). |
| `engine.physicsHz` | `number` | `60`, or `0` with `loop: 'external'` | Fixed simulation rate in Hz. When non-zero, each display frame runs up to `maxCatchupSteps` steps and one `engine:render(alpha)`. `advance(dt)` uses the same accumulator. |
| `engine.maxCatchupSteps` | `number` | `Math.max(2, Math.ceil(physicsHz / 15))` (`4` at 60 Hz), or `2` with `loop: 'external'` | Maximum fixed steps per display frame. Whole steps beyond the cap are dropped. |
| `engine.debug` | `boolean` | `false` | When `logger.minLevel` is omitted, `true` lowers the engine logger minimum level to `debug` (plugin setup logs included). A set `logger.minLevel` wins. Per-frame sentinel checks, phase timing, and the isolation warning run only when `__GWEN_DEV__` is also true (`true` with `vite` and `vite build --mode development`, `false` with `vite build`). |
| `logger.providers` | `PluginDeclaration[]` | console provider | Declarations `{ src, export?, options? }` of the engine log providers. `createEngine` receives the instances they build. `[]` delivers nothing. |
| `logger.minLevel` | `'debug' \| 'info' \| 'warn' \| 'error'` | `debug` when `engine.debug` is true and this is omitted, otherwise `warn` | Minimum level delivered to the providers. When set, it wins over `engine.debug`. |
| `globalCss` | `string[]` | `[]` | CSS files injected into every page, relative to project root (e.g. `'./src/styles/global.css'`). |
| `optimizer` | `boolean \| { debug?: boolean }` | `true` | What the build hoists. `false` hoists no `useQuery` array and no chunk column. `{ debug: true }` also logs each skipped loop. The `optimizer` option of `gwen()` wins whole over it. See [The optimizer](/advanced/vite-config#optimizer). |
| `viewports` | `Record<string, ViewportRegion>` | — | Static viewport declarations (normalized 0–1 screen regions). If absent, a fullscreen `'main'` viewport is created automatically. |
| `hooks` | `Partial<GwenBuildHooks>` | — | Build-time hook subscriptions. |
| `plugins` | `PluginDeclaration[]` | — | Runtime plugins to register directly, without a module wrapper, as declarations `{ src, export?, options? }`. An instance or a function fails `APP:CONFIG_INVALID`. |

**Example:**
```ts check
import { defineConfig } from '@gwenjs/app'
import physics2d from '@gwenjs/physics2d/module'
import type {} from '@gwenjs/renderer-core/module'

export default defineConfig({
  modules: [physics2d({ pixelsPerMeter: 50 })],
  engine: {
    maxEntities: 5_000,
    variant: 'physics2d',
    debug: true,
  },
  logger: {
    providers: [{ src: '@gwenjs/core', export: 'consoleLogProvider' }],
  },
  globalCss: ['./src/styles/reset.css'],
  viewports: {
    main: { x: 0, y: 0, width: 1, height: 1 },
  },
})
```

### ResolvedGwenConfig

**Signature:**
```ts check
import type { GwenModuleEntry, GwenUserConfig } from '@gwenjs/app'
import type { GwenEngineConfig, GwenLogLevel } from '@gwenjs/schema'

type GwenLoggerConfig = NonNullable<GwenUserConfig['logger']>

type ResolvedGwenConfig = GwenUserConfig & {
  engine: GwenEngineConfig
  modules: GwenModuleEntry[]
  logger: GwenLoggerConfig & { minLevel: GwenLogLevel }
}
```

**Description.** Fully resolved configuration with engine defaults filled in. `engine.variant` is the explicit value, or the variant derived from `modules`. A module reads it on `kit.options`, one object frozen in depth per `setupModules` call, except `plugins` (elements), `vite` and `hooks`, which keep their identity, and functions and class instances are never copied.

`resolveGwenConfig` loads `gwen.config.ts`. Plain objects merge deeply. An array from the higher layer replaces the lower array. `undefined` leaves the lower value. `null` is a value. A function or a class instance is kept by reference. An own `__proto__` key does not change the prototype.

Loading has two phases. `resolveGwenConfig` rejects an engine field, a non-object `engine` or `logger`, and a `modules` that is not an array of module values: a module name, a tuple or a plain object is `APP:CONFIG_INVALID` and the issue says which import to write. `GwenApp.setupModules` rejects an unknown top-level key (a section named by the `configKey` of a module listed as a value is one), a reserved or duplicate `configKey`, two modules that declare different core builds, an explicit `engine.variant` that differs from the declared core build (all `APP:CONFIG_CONFLICT`), a module `validate` issue, a module section that is not an object, and a value that is not JSON-serializable, including a cycle or `undefined` in an array. It also rejects, with `APP:CONFIG_INVALID`, a bad `contracts` and a bad `implements`. Two modules that implement one contract entry with no choice in `contracts` pass both phases: an import of the entry reports it, with the same code, in a build, in the dev server and under Vitest. Each phase throws one `GwenAppConfigError`. A config with an engine issue and an unknown key throws twice. A module entry is a module call or a module value, imported from `<pkg>/module`. A module value listed twice is refused at its second place. A default module also listed in `modules` runs once, as that value. The section of a default module must be an object; `false`, `null`, arrays and primitives are rejected. There is no top-level `debug` block. `engine.loop` is `"internal"` or `"external"`.

c12 does not read `.env`, rc files, `package.json`, or `$development` / `$test` layers. `NODE_ENV` does not select a layer.

### GwenBuildHooks

**Signature:**
```ts check
import type { ViteUserConfig } from '@gwenjs/kit'

interface GwenBuildHooks {
  'build:before': () => void
  'build:done':   () => void
  'module:before': (mod: { meta: { name: string } }) => void
  'module:done':   (mod: { meta: { name: string } }) => void
  'vite:extendConfig': (config: ViteUserConfig) => void
}
```

**Description.** Build-time hooks available in `gwen.config.ts` via the `hooks` field, or inside a module via `gwen.hook()`.

| Event | Fires when |
|---|---|
| `build:before` | Before any module `setup()` runs |
| `build:done` | After all modules have been set up |
| `module:before` | Before each individual module's `setup()` |
| `module:done` | After each individual module's `setup()` |
| `vite:extendConfig` | When a module calls `gwen.extendViteConfig()` |

**Example:**
```ts check
import { defineConfig } from '@gwenjs/app'

export default defineConfig({
  hooks: {
    'build:done': () => {
      console.log('All modules loaded')
    },
  },
})
```

## `prepare`

`GwenApp.prepare(rootDir, options)` writes `.gwen/types/` (`packages/app/src/app.ts:269`). `options.sceneNames` is the list written into `.gwen/types/scenes.d.ts` (`packages/app/src/app.ts:271`). An omitted list writes an empty registry (`packages/app/src/app.ts:285`). Unchanged files keep their mtime (`packages/app/src/scenes-dts.ts:15`).

It writes `.gwen/types/contracts.d.ts`, the types of the contract entries: `#gwen/visual`, `#gwen/hud`, and each other entry a module of the project implements. `visual` and `hud` are there with no module too. Each type is the member of `GwenContractEntries`, which `@gwenjs/app` exports, so a change of module does not change the types of a game.

## `generateScenesDts`

`generateScenesDts(names)` returns the `scenes.d.ts` source (`packages/app/src/scenes-dts.ts:25`). Names are sorted (`packages/app/src/scenes-dts.ts:26`). An empty list emits `interface GwenSceneRegistry {}` (`packages/app/src/scenes-dts.ts:28`).

## `writeScenesDts`

`writeScenesDts(projectRoot, names)` writes `<projectRoot>/.gwen/types/scenes.d.ts` only when the text changed (`packages/app/src/scenes-dts.ts:42`).

## Migration

The core build comes from the modules, not from package names. Each module declares its build in `meta.coreBuild.id`. After `GwenApp.setupModules`, `GwenApp.coreBuild` holds the picked `build` and the `declarations` in load order, and `config.engine.variant` equals `build`.

- A project that loads two modules that declare different core builds is refused with `APP:CONFIG_CONFLICT` on `engine.variant`, before any `setup` runs. Fix: load modules of one core build, or remove the module that declares the other.
- `resolveGwenConfig` alone no longer derives `engine.variant` from `modules`. It returns the written value, or `light`. Fix: read `engine.variant` after `GwenApp.setupModules`, or read `GwenApp.coreBuild`.
- An explicit `engine.variant` that differs from the declared core build is still refused with `APP:CONFIG_CONFLICT`. It is now checked in `GwenApp.setupModules`.

`RenderHostPlugin` and `ScreenPlugin` are no longer exports of `@gwenjs/app`, and `GwenApp.plugins` is now `[]`. The default modules of the app declare the two plugins: after `GwenApp.setupModules`, `GwenApp.bootstrapDeclarations` holds `gwen:viewports` and `gwen:screen`, and the generated entry installs them from `@gwenjs/renderer-core` before `gwenConfig.plugins`, with the `viewports` and `screen` keys of `gwen.config.ts`.

- Code that imports `RenderHostPlugin` or `ScreenPlugin` from `@gwenjs/app` no longer compiles. Fix: import them from `@gwenjs/renderer-core`, their home.
- Code that reads the two plugin instances from `GwenApp.plugins` finds none. Fix: read `GwenApp.bootstrapDeclarations`, which holds declarations, not instances.
- The `viewports` and `screen` keys of `defineConfig` are typed by `@gwenjs/renderer-core/module`, no longer by `GwenUserConfig`. `gwen prepare` writes `.gwen/types/default-modules.d.ts`, which type-imports that module, so a prepared project keeps both keys typed. Fix: run `gwen prepare`; a project that does not use `.gwen/tsconfig.json` adds `import type {} from "@gwenjs/renderer-core/module"` to a `.d.ts` file of its program.
