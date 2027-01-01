---
title: Writing a Custom Module
description: Learn how to create and use GWEN modules for build-time configuration.
---

# Writing a Custom Module

A **module** is a build-time extension defined using `defineGwenModule()` from `@gwenjs/kit/module`. While plugins handle runtime behavior, modules configure your GWEN project during the build process (`gwen dev`, `gwen build`, `gwen prepare`).

## The Basics

Put no side effect at the top level of a module file: the build can run the file more than once. Do the work in `setup`.

### Minimal Module

The simplest module just provides metadata:

```ts
import { defineGwenModule } from '@gwenjs/kit/module'

export default defineGwenModule({
  meta: {
    name: '@my-scope/my-module',
    version: '1.0.0',
  },
  setup(options, gwen) {
    // Module setup runs during build
    console.log('Building with options:', options)
  },
})
```

### Declaring the Core Build

A module that needs a specific core build names it in `meta.coreBuild`:

```ts
export default defineGwenModule({
  meta: {
    name: '@my-scope/my-physics',
    coreBuild: { id: 'physics2d' },
  },
  setup() {},
})
```

`id` is a non-empty string. The field is optional: without it, the module needs the build with no physics. Nothing reads the field yet; it only declares the need. A `coreBuild` without a non-empty string `id` throws `KIT:MODULE_INVALID` with `meta.coreBuild.id` in `fields`.

### Module with Plugin Registration

Most modules register one or more runtime plugins:

```ts
import { defineGwenModule } from '@gwenjs/kit/module'
import { definePlugin } from '@gwenjs/kit/plugin'

declare module '@gwenjs/schema' {
  interface GwenProvides {
    myService: { greet(): string }
  }
}

export const MyPlugin = definePlugin({ provides: ['myService'] }, () => ({
  name: 'my-plugin',
  setup(engine) {
    engine.provide('myService', {
      greet: () => 'Hello from plugin!',
    })
  },
}))

export default defineGwenModule({
  meta: { name: '@my-scope/my-module' },
  setup(options, gwen) {
    gwen.addPlugin({ src: "@my-scope/my-module", export: "MyPlugin" })
  },
})
```

### Module with Options

`defineGwenModule<Options>` declares the options once, and the user passes them in the module call:

```ts
interface MyModuleOptions {
  debug?: boolean
  apiUrl?: string
}

export default defineGwenModule<MyModuleOptions>({
  meta: {
    name: '@my-scope/my-module',
  },
  defaults: {
    debug: false,
    apiUrl: 'https://api.example.com',
  },
  setup(options, gwen) {
    console.log(`Debug mode: ${options.debug}`)
    console.log(`API URL: ${options.apiUrl}`)
  },
})
```

`defineGwenModule<Options>` declares the options, and `defaults` gives their values. The type of the call argument comes from `Options`, so no config interface is augmented.

Register it in `gwen.config.ts`. The user passes the options in the module call:

```ts
import { defineConfig } from '@gwenjs/app'
import myModule from '@my-scope/my-module/module'

export default defineConfig({
  modules: [myModule({ debug: true, apiUrl: 'https://dev.api.example.com' })],
})
```

## Local Module (Auto-Discovery)

For project-specific modules, drop a file in `src/modules/`. GWEN discovers all `.ts` files there (and `*/index.ts` one level deep) and loads them automatically — no `gwen.config.ts` entry required.

### Minimal Local Module

```ts
// src/modules/score.ts
import { defineGwenModule } from '@gwenjs/kit/module'
import { definePlugin } from '@gwenjs/kit/plugin'

declare module '@gwenjs/schema' {
  interface GwenProvides {
    score: { get(): number; add(n: number): void; reset(): void }
  }
}

export const ScorePlugin = definePlugin(
  { provides: ['score'], options: { defaults: { maxScore: 999 } } },
  (opts) => ({
    name: 'score',
    setup(engine) {
      let score = 0
      engine.provide('score', {
        get: () => score,
        add: (n: number) => { score = Math.min(score + n, opts.maxScore ?? 999) },
        reset: () => { score = 0 },
      })
    },
  }),
)

export default defineGwenModule({
  meta: { name: 'local:score' },
  defaults: { maxScore: 999 },
  setup(options, gwen) {
    gwen.addPlugin({ src: "./src/modules/score", export: "ScorePlugin", options })
  },
})
```

Drop this file and the module is active. No `gwen.config.ts` change needed.

A `src` that starts with `./` or `../` is read from the root of the game. It is not read from the folder of the file that writes it, nor from the folder of the command. A module of a package writes the name of its package instead, such as `my-kit/plugin`. When no file is there, the build and the dev server stop with `VITE:PLUGIN_FILE_NOT_FOUND` ([Errors](/api/errors#vite-plugin-file-not-found)).

### Name Inference

`defineGwenModule()` requires `meta.name`. A call without it throws `KIT:MODULE_INVALID` with `fields` `["meta.name"]`.

A local file that exports a plain object, not a `defineGwenModule()` result, still receives an inferred name when `meta.name` is missing or `""`:

| File | Inferred name |
|---|---|
| `src/modules/score.ts` | `local:score` |
| `src/modules/score/index.ts` | `local:score` |
| explicit `meta: { name: 'my-score' }` | `my-score` (declared value wins) |

### Options of a local module

A local module is auto-discovered, so `gwen.config.ts` holds no call for it. `defineGwenModule<Options>` declares the options, and `defaults` gives their values. `setup` receives them:

```ts
// src/modules/score.ts
import { defineGwenModule } from '@gwenjs/kit/module'
import { definePlugin } from '@gwenjs/kit/plugin'

interface ScoreOptions {
  initialScore?: number
  maxScore?: number
}

declare module '@gwenjs/schema' {
  interface GwenProvides {
    score: { get(): number; add(n: number): void; reset(): void }
  }
}

const scoreDefaults: ScoreOptions = { maxScore: 999 }

export const ScorePlugin = definePlugin(
  { provides: ['score'], options: { defaults: scoreDefaults } },
  (opts) => ({
    name: 'score',
    setup(engine) {
      let score = opts.initialScore ?? 0
      engine.provide('score', {
        get: () => score,
        add: (n: number) => { score = Math.min(score + n, opts.maxScore ?? 999) },
        reset: () => { score = opts.initialScore ?? 0 },
      })
    },
  }),
)

export default defineGwenModule<ScoreOptions>({
  meta: { name: 'local:score' },
  defaults: { initialScore: 0, maxScore: 999 },
  setup(options, gwen) {
    gwen.addPlugin({ src: "./src/modules/score", export: "ScorePlugin", options })
  },
})
```

Local modules are auto-discovered — no `modules:` entry is needed, and `gwen.config.ts` does not change. To let the user pass options in a module call, publish the module as a package (see [Module in Project](#module-in-project)).

::: tip No `@ts-expect-error` for local modules
Augment `@gwenjs/schema` (for example `GwenProvides`), not `@gwenjs/app`. Add `@gwenjs/schema` to your project's own dependencies so that it resolves from your project; the `declare module "@gwenjs/schema"` augmentation then works without any suppression comment.
:::

For a module called in `gwen.config.ts`, `defaults` is merged under the options of the call. `validate?` reads those merged options and returns `GwenConfigIssue[]`. Each issue `path` is relative to the options. An empty list accepts it (`packages/schema/src/module.ts:293-300`).

### Subdirectory Support

```
src/modules/
├── score.ts              # → local:score
└── hud/
    └── index.ts          # → local:hud
```

::: warning One level only
`src/modules/hud/index.ts` ✅ — `src/modules/ui/hud/index.ts` ❌. Only one level of nesting is supported.
:::

### Hot Reload in Dev

A change, an addition, or a removal under `src/modules/` sends `VITE:HMR_MODULE_CHANGED` (`packages/vite/src/index.ts:488`). A change of `gwen.config.ts` sends `VITE:HMR_CONFIG_CHANGED` (`packages/vite/src/index.ts:478`). The dev server restarts and the page does not reload by itself (`packages/vite/src/hmr/runtime.ts:197`). Modules of an npm package, under `node_modules`, are not watched (`packages/vite/src/index.ts:486`). An import of `gwen.config.ts` is re-read when the server restarts and is not watched (`packages/vite/src/index.ts:477`, `packages/vite/src/index.ts:287`).

## Build-Time API (GwenKit)

The `gwen` parameter passed to `setup()` is the build-time API. Use it to configure plugins, auto-imports, and Vite extensions.

### Adding Plugins

Register runtime plugins to be loaded:

```ts
gwen.addPlugin({ src: "@my-scope/my-module", export: "MyPlugin" })
```

`addPlugin` takes declarations only. `options` must be JSON-serializable. An instance, a factory, options that are not JSON-serializable, or a malformed `requires` / `provides` throw `APP:PLUGIN_NOT_DECLARATIVE`. Migrate with `kit.addPlugin({ src: "<pkg>", export: "<Factory>", options })`.

### Requirements of a declaration

A declaration may carry `name`, `requires` and `provides`. All three are data, read at build time. Keep them equal to the `name`, `requires` and `provides` of the plugin the declaration builds.

```ts
gwen.addPlugin({
  src: "@my-scope/my-camera",
  export: "MyCameraPlugin",
  requires: { plugins: ["camera-core"], optional: ["audio:mixer"] },
})
```

After every module has run its `setup`, the build walks the declarations in install order:

- A `requires.plugins` name that is a framework provider (`camera-core`) gets its declaration inserted right before the first declaration that requires it. Any number of consumers share one insertion.
- A provider you declared earlier is kept with your options. A provider declared later fails with `APP:PLUGIN_REQUIREMENT_ORDER`.
- A `requires.services` key must be provided by the engine, by `gwen:viewports` or `gwen:screen`, by a config plugin, by the `provides` of an earlier declaration, or by a framework provider. Otherwise the build fails with `APP:SERVICE_PROVIDER_MISSING`. A dev engine key counts only for a `devOnly` declaration, and a `devOnly` provider satisfies only a `devOnly` declaration.
- `requires.optional` never inserts a provider and never fails the build.
- A `requires.plugins` name must be installed before the declaration: by a bootstrap plugin, a config plugin, an earlier declaration whose `name` equals it, or a framework provider (first bullet). A declaration declared later fails with `APP:PLUGIN_REQUIREMENT_ORDER`. A name with no installer fails with `APP:PLUGIN_REQUIREMENT_MISSING`. A declaration without `name` satisfies no other plugin name. A `devOnly` declaration satisfies only a `devOnly` consumer.
- A `requires.plugins` entry given as `{ name, extensionApi }` counts by `name`. The build checks only the shape of `extensionApi`: `engine.use()` checks the compatibility at runtime.

The generated entry imports an inserted provider by its package name, for example `@gwenjs/camera-core`. The build resolves that import from `@gwenjs/app`, not from the project root, so the project does not install it. This holds even when the project root holds another copy of that package: the entry imports a framework provider `src` from the copy that `@gwenjs/app` depends on. The framework providers add nothing to the browser bundle until a declaration requires one.

### Dev-only plugins

A declaration with `devOnly: true` installs only when `__GWEN_DEV__` is true: in `vite dev` and in `vite build --mode development`. A production build holds no chunk of it.

```ts
gwen.addPlugin({ src: "@my-scope/my-inspector", export: "InspectorPlugin", devOnly: true })
```

- The generated entry loads it with a dynamic `import()`, at its place in the install order.
- A `devOnly` declaration may require `introspection`, a service the engine provides only in dev.
- A declaration without `devOnly` is not satisfied by a `devOnly` one: it is checked as if that declaration were absent, so an unmet requirement fails with the usual codes, such as `APP:PLUGIN_REQUIREMENT_MISSING` or `APP:SERVICE_PROVIDER_MISSING`.
- `devOnly` is `true` or absent. Any other value throws `APP:PLUGIN_NOT_DECLARATIVE`.
- An edit to the plugin module reloads the page in dev, with the reason `VITE:HMR_NO_BOUNDARY`: a `devOnly` plugin is not swapped in place.
- A framework provider that only a `devOnly` declaration requires is still installed in production.

### Auto-Imports

Register composables and utilities that auto-import into game code without explicit `import` statements:

```ts
gwen.addAutoImports([
  { name: 'useMyService', from: '@my-scope/my-module' },
  { name: 'MyHelper', from: '@my-scope/my-module', as: 'Helper' },
])
```

In game code, `useMyService` is available without an import:

```ts
// No import needed!
import { defineSystem, onUpdate } from '@gwenjs/core/system'

export const MySystem = defineSystem(function MySystem() {
  const service = useMyService()

  onUpdate(() => { /* ... */ })
})
```

### Vite Extensions

Extend the Vite build configuration:

```ts
gwen.extendViteConfig((config) => ({
  resolve: {
    alias: {
      '~assets': '/src/assets',
    },
  },
}))
```

Add a Vite plugin:

```ts
gwen.addVitePlugin({
  name: 'my-vite-plugin',
  transform(code) {
    return code.replace(/MY_CONSTANT/g, '"replaced"')
  },
})
```

`addVitePlugin` takes one Vite plugin: an object with a non-empty `name`. A list, a promise, `false` or any other value fails the build with `KIT:VITE_PLUGIN_INVALID`, and the message names your module. Call it once for each plugin, or write `gwen.extendViteConfig(() => ({ plugins: [first(), second()] }))`.

The plugins of the modules come after those of GWEN and before the game's `vite.plugins` (see [Order](/advanced/vite-config#order)). Vite then sorts the whole list by `enforce`: `'pre'`, then no value, then `'post'`. `setup` can run several times in one command, and only the plugins of the last run are used.

To rewrite source files at build time, see [Source Transforms](/kit/source-transforms).

Services and hooks are typed by static declaration merging in the package source (as `packages/physics2d/src/augment.ts` does), not generated by the module.

## Real-World Example: Score Module

Here's a complete module that provides a score tracking system:

```ts
import { defineGwenModule } from '@gwenjs/kit/module'
import { definePlugin } from '@gwenjs/kit/plugin'

declare module '@gwenjs/schema' {
  interface GwenProvides {
    score: {
      get(): number
      add(amount: number): void
      set(value: number): void
      reset(): void
    }
  }
}

interface ScoreModuleOptions {
  initialScore?: number
  maxScore?: number
}

// Runtime plugin
const scoreDefaults: ScoreModuleOptions = { initialScore: 0, maxScore: 999999 }

export const ScorePlugin = definePlugin(
  { provides: ['score'], options: { defaults: scoreDefaults } },
  (opts) => ({
    name: 'score',
    setup(engine) {
      let score = opts.initialScore ?? 0
      const maxScore = opts.maxScore ?? 999999

      engine.provide('score', {
        get: () => score,
        add: (amount: number) => {
          score = Math.min(score + amount, maxScore)
        },
        set: (value: number) => {
          score = Math.max(0, Math.min(value, maxScore))
        },
        reset: () => {
          score = opts.initialScore ?? 0
        },
      })
    },
  }),
)

// Build-time module
export default defineGwenModule<ScoreModuleOptions>({
  meta: {
    name: '@my-scope/score',
  },
  defaults: {
    initialScore: 0,
    maxScore: 999999,
  },
  setup(options, gwen) {
    gwen.addPlugin({ src: "@my-scope/score", export: "ScorePlugin", options })

    gwen.addAutoImports([
      { name: 'useScore', from: '@my-scope/score' },
    ])
  },
})
```

Use the score system in a game system:

```ts
import { defineSystem, useService, onUpdate } from '@gwenjs/core/system'

export const ScoreDisplaySystem = defineSystem(function ScoreDisplaySystem() {
  const scoreService = useService('score')

  onUpdate(() => {
    const currentScore = scoreService.get()
    // Render score on screen
  })
})

// Or use auto-import
export const RewardSystem = defineSystem(function RewardSystem() {
  const score = useScore()

  onUpdate(() => {
    if (playerCollectedCoin) {
      score.add(10)
    }
  })
})
```

## Build Hooks

Modules can subscribe to build-time events:

```ts
gwen.hook('build:before', () => {
  console.log('Build starting...')
})

gwen.hook('module:before', (mod) => {
  console.log(`Setting up module: ${mod.meta.name}`)
})

gwen.hook('module:done', (mod) => {
  console.log(`Finished module: ${mod.meta.name}`)
})

gwen.hook('build:done', () => {
  console.log('Build complete!')
})
```

## Module in Project

Register the module in `gwen.config.ts`. An npm module package must export `./module` (`defineGwenModule`) as its default export. The user imports it and passes the options in the module call.

```ts
import { defineConfig } from '@gwenjs/app'
import score from '@my-scope/score/module'

export default defineConfig({
  modules: [score({ initialScore: 0, maxScore: 9999 })],
})
```

## A Linked Kit in TypeScript

A linked kit can write in `.ts`, in its entry and in what it `import()`s: an import with no extension, `./x.js` for `x.ts`, an enum, a namespace, a parameter property. When the game does not list the kit, write `import`, never `require`, and import a type with `import type`. Set `"type": "module"` in the `package.json` of the game and of the kit, else Node prints `MODULE_TYPELESS_PACKAGE_JSON`. In `validate` and `features`, catch the promise of an `import()`, or load in `setup`. A kit that another one brings is read again only after a restart of `gwen dev`.

## Bring other modules

`modules(options)` lists the modules yours brings, by slot name. It only returns data: it must not change anything.

**platformer.ts**
```ts check
import { defineGwenModule, optionalModule } from "@gwenjs/kit/module";
import physics2d from "@gwenjs/physics2d/module";

export default defineGwenModule({
  meta: { name: "@me/platformer" },
  defaults: { gravity: 981 },
  modules: (options) => ({
    physics2d: physics2d({ gravity: { x: 0, y: options.gravity } }),
    camera: optionalModule(
      async () => (await import("@gwenjs/camera-core/module")).default(),
      { package: "@gwenjs/camera-core" },
    ),
  }),
  setup() {},
});
```

A game changes a slot with the key `modules` of the call. It gives options, another module, or `false` on an optional slot. `package` names the package that `load` imports. When the game does not have it, the build fails and gives the line that turns the slot off.

**game.ts**
```ts check
import platformer from "./platformer";

export const tuned = platformer({
  gravity: 900,
  modules: { physics2d: { pixelsPerMeter: 50 }, camera: false },
});
```

- A slot name is public: renaming it breaks games.
- A slot can hold `false` or `undefined` (`audio: options.sound && audio()`): your module does not bring it this time. Only `optionalModule` lets a game write `false`.
- A package stays optional only if `import()` is the only way your module reaches it.
- Do not give explicit types to `defineGwenModule`: the slots are inferred, and with explicit types `modules` is a type error.
- No option can be named `modules`.

The brought modules run before yours. The game wins over your module, which wins over the defaults. `false` removes the module for your module only.

Two modules that disagree, neither above the other, fail the build: the message gives the line to write in your config. A list is replaced, never merged: the build warns and names the items lost.

## Contract Entries

A package that draws does not have to name a renderer. It imports a contract entry, `#gwen/<entry>`, and the build links the entry to the module of the project that implements it. The entries are the keys of `GwenContractEntries` (`visual`, `hud`, `backdrop`).

A module says what it implements with `implements`: entry name to the file that exports it.

```ts
export default defineGwenModule({
  meta: { name: "@my-scope/renderer-html" },
  implements: { visual: "@my-scope/renderer-html/visual" },
  setup() {},
})
```

The file is a package specifier, or a path from the project root (`/src/draw/visual.ts`). It is data: the build reads it without running `setup`. A core entry (`#gwen/system`, `#gwen/actor`, …) stays the one of core: a module cannot take it.

A package that imports `#gwen/visual` lists a `@gwenjs/*` package in its `dependencies`, `peerDependencies` or `devDependencies`. The server build and Vitest then bundle it, so the entry resolves there too.

When two modules implement one entry, `contracts` in `gwen.config.ts` chooses one by its `meta.name`:

```ts
import { defineConfig } from '@gwenjs/app'
import rendererHtml from '@my-scope/renderer-html/module'
import rendererThree from '@my-scope/renderer-three/module'

export default defineConfig({
  modules: [rendererHtml(), rendererThree()],
  contracts: { visual: "@my-scope/renderer-three" },
})
```

The choice is asked only when something imports the entry: a file of the game, or a package. Without an import, the game builds, serves and plays. With one, that import fails `APP:CONFIG_INVALID` in a build, in the dev server and under Vitest:

```
Invalid gwen.config (/my-game/gwen.config.ts):
"contracts.visual" expected one module, chosen in gwen.config.ts: contracts: { visual: "@my-scope/renderer-html" }, received "@my-scope/renderer-html" and "@my-scope/renderer-three", which both implement "#gwen/visual", imported by src/scenes/menu.ts
```

Add the line of the message to the config. A type-only import asks for nothing, and a Vitest suite that mocks the entry passes without a choice.

When the config loads, the same code refuses a choice that names no implementer, at `contracts.<entry>`, and a wrong `implements`, at `<module>.implements`. When no module implements an entry that a file imports, the build fails: the import does not resolve. `gwenVitePlugin()` alone reads no config and links no contract entry: use `gwen()`.

## API Summary

### defineGwenModule

Create a build-time module:

```ts
export default defineGwenModule<Options>({
  meta: {
    name: string      // required on defineGwenModule(). A plain local file with no meta.name still gets local:<file>
    configKey?: string
    version?: string
  }
  implements?: GwenImplements // contract entry name to file, see Contract Entries
  defaults?: DeepPartial<Options>
  modules?(options: Options): GwenBroughtModules | Promise<GwenBroughtModules> // not with an explicit <Options>, see Bring other modules
  validate?(options: Options): readonly GwenConfigIssue[]
  setup(options: Options, gwen: GwenKit): void | Promise<void>
})
```

### Validation

`defineGwenModule()` throws `KIT:MODULE_INVALID` (`GwenModuleDefinitionError`) when a field is invalid. `fields` names every failing path: `meta`, `meta.name`, `meta.configKey`, `meta.version`, `defaults`, `defaults.modules`, `modules`, `setup`, `validate`. `meta.name` is required and may contain `:`. Omitting it throws `fields` `["meta.name"]`. This is a breaking change from earlier versions, where a name-less definition loaded. A local file that exports a plain object without `meta.name` (or with `meta.name: ""`) still receives its inferred name `local:<file>`. A `defineGwenModule(...)` call without `meta.name` throws `KIT:MODULE_INVALID`.

### GwenKit Methods

| Method | Purpose |
|--------|---------|
| `addPlugin(declaration)` | Declare a runtime plugin: { src, export?, name?, options?, requires?, provides?, devOnly? } |
| `addAutoImports(imports)` | Declare auto-imported utilities |
| `addVitePlugin(plugin)` | Add a Vite plugin to the build |
| `addSourceTransform(transform)` | Register a build transform named `<namespace>:<transform>` |
| `constantCalls` (field of the module) | Check the constant data of a call while building, see [Constant Calls](/kit/constant-calls) |
| `extendViteConfig(extender)` | Extend Vite configuration |
| `hook(event, fn)` | Subscribe to build-time events |
| `options` (property) | Access resolved config options |

See [Source Transforms](/kit/source-transforms) for `addSourceTransform`.

### AutoImport

```ts
interface AutoImport {
  name: string          // Export name from the module
  from: string          // NPM package or path
  as?: string           // Override name in auto-import
}
```
