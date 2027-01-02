---
title: "@gwenjs/vite"
description: "API reference for @gwenjs/vite — Vite plugins for GWEN projects."
---

# @gwenjs/vite

`pnpm add -D @gwenjs/vite`

Vite integration for GWEN. Provides the composite main plugin and build-time plugins for 2D/3D physics.

---

## `gwen(options?)` {#gwen-options}

The plugin of a game: it reads `gwen.config.ts`. `gwen build` and `gwen dev` add it.

| Option | Type | Default | Description |
|---|---|---|---|
| `root` | `string` | `process.cwd()` | Folder of the `gwen.config.ts` whose [Vite plugins](/advanced/vite-config#vite-plugins) run. Set it to the Vite `root` when the current folder is another one. |

With a game in `./game` and a `vite.config.ts` above it, write `root: './game'` in the config and `gwen({ root: './game' })` in its plugins.

A folder without `gwen.config.ts` adds no plugin and raises no error. When that folder is not the Vite root and Vite would run a plugin of the Vite root, the build and the dev server fail with `VITE:PROJECT_ROOT_MISMATCH`: the message holds both folders and the line to write. A plugin left out by `apply`, `false`, or a promise of nothing does not count. `vite preview` only warns. When only the folder of the list has a plugin that runs, the Vite logger warns once that it runs in this game.

The build also warns of a version out of the range of a kit that the game chose itself, and goes on.

`vite.root` of `gwen.config.ts` moves the page, `public` and the addresses in `/…`, not `src` nor `.gwen`: those stay in the folder of `gwen.config.ts`. A game that kept its scenes in `web/src/scenes` moves them to `src/scenes`. See [The Vite root](/advanced/vite-config#vite-root).

---

## `gwenVitePlugin(options?)`

The main entry point. A composite Vite plugin that wires up in-place updates of actors and scenes, auto-imports, TypeScript declarations, layout support, and tween helpers — all from a single registration.

Names are injected by `gwen:transform-pipeline` in both `gwen()` and `gwenVitePlugin()`, matched by import binding. Layout names are a statement guarded by `__GWEN_DEV__`, so production bundles carry none.

```ts check
// vite.config.ts
import { defineConfig } from 'vite'
import { gwenVitePlugin } from '@gwenjs/vite'

export default defineConfig({
  plugins: [
    gwenVitePlugin({
      dts: true,
      actors: { dir: 'src/actors', hmr: true },
      optimizer: { debug: false },
    }),
  ],
})
```

### Options

| Option | Type | Default | Description |
|---|---|---|---|
| `autoImports` | `AutoImport[]` | `[]` | Additional auto-import entries injected into the virtual module. A local name hides an auto-import, from this option or from a module, only where it reaches. Some cases are left: the own name of a class expression or of an `async` function expression (`const A = class box {}`) can hide it in the whole file; the variable of a `for` loop without braces (`for (const box of list) use(box)`) can hide it after the loop, up to the whole file; a default parameter (`(a = box())`) gets no import when the function body declares `box`. Put braces around the loop body, rename the local, or import `box` by hand. |
| `gwenDir` | `string` | `'.gwen'` | Directory where generated files (dts, virtual modules) are written. |
| `dts` | `boolean` | `true` | Emit `.d.ts` files (auto-imports, wasm modules). |
| `actors.dir` | `string` | `'src/actors'` | Root directory scanned for actor files. |
| `actors.hmr` | `boolean` | `true` | `false` skips accept code under `dir` and this folder's server reaction. An edit is applied in place. A file added or removed reloads the page with `VITE:HMR_FILE_LIST_CHANGED` (`packages/vite/src/types.ts:15`). |
| `layout.include` | `string[]` | — | Glob patterns of layout files to include. |
| `layout.disableNameInjection` | `boolean` | `false` | When true, the `gwen:layout-name` unit is not registered. |
| `prefab.disableNameInjection` | `boolean` | `false` | When true, the `gwen:prefab-name` unit is not registered. An unnamed prefab is then `anonymous` in error messages. |
| `tween` | `GwenTweenOptions` | — | Options forwarded to the tween transform. |
| `optimizer` | `boolean \| GwenOptimizerUserOptions` | `true` | Hoists query arrays and chunk columns unless `optimizer: false`. See below. |

`gwen({ debug })` replaces `engine.debug` of the loaded `gwen.config.ts`. `logger.minLevel` follows (`debug` when `true`, `warn` when `false`) unless the config set another level. Omitted, the config decides (`GwenPluginOptions.debug`).

`gwen:auto-imports` injects into the project's files only: not into a file outside the folder of the game (a linked package; the Vite root with `gwenVitePlugin()` alone), nor into a package's built `dist` (a `dist` directly under a directory with its own `package.json`, other than the root). `<root>/dist` and `src/dist` keep their auto-imports.

### Reload reasons

The server sends five codes. The page raises the other six. `gwen()` sends all five server codes. `gwenVitePlugin()` sends only `VITE:HMR_FILE_LIST_CHANGED`. Each code is documented in [Errors](/api/errors).

| Code | Who |
|---|---|
| [`VITE:HMR_FILE_LIST_CHANGED`](/api/errors#vite-hmr-file-list-changed) | Server. A file added to or removed from a watched folder (`packages/vite/src/hmr/server.ts:135`). |
| [`VITE:HMR_SCENE_SET_CHANGED`](/api/errors#vite-hmr-scene-set-changed) | Server. The scene names, the main scene or the way a scene is exported changed (`packages/vite/src/index.ts:462`). |
| [`VITE:HMR_MODULE_CHANGED`](/api/errors#vite-hmr-module-changed) | Server. A file under the local modules folder. The server restarts. The page keeps the reason and does not reload by itself (`packages/vite/src/index.ts:488`, `packages/vite/src/hmr/runtime.ts:197`). |
| [`VITE:HMR_CONFIG_CHANGED`](/api/errors#vite-hmr-config-changed) | Server. `gwen.config.ts` changed. The server restarts. The page keeps the reason and does not reload by itself (`packages/vite/src/index.ts:478`, `packages/vite/src/hmr/runtime.ts:197`). |
| [`VITE:HMR_WASM_REBUILT`](/api/errors#vite-hmr-wasm-rebuilt) | Server. The dev core binary was rewritten (`packages/vite/src/hmr/wasm.ts:32`). |
| [`VITE:HMR_NO_BOUNDARY`](/api/errors#vite-hmr-no-boundary) | Page. No module accepted the update (`packages/vite/src/hmr/runtime.ts:148`), or, in a save its file accepts, the written name of an actor, a system or a zone changed, or the counter name (`actor-<n>`) of an actor did (`applyHotUpdate`). |
| [`VITE:HMR_COMPONENT_LAYOUT_CHANGED`](/api/errors#vite-hmr-component-layout-changed) | Page. A component field layout changed (`packages/core/src/hmr/hot-compare-component.ts:46`, `packages/vite/src/hmr/runtime.ts:261`). |
| [`VITE:HMR_PLUGIN_IN_USE`](/api/errors#vite-hmr-plugin-in-use) | Page. A plugin that does not name the swapped plugin requires its service, or a scene or a plugin outside it and the plugins that name it read it, or the plugin was renamed (`packages/core/src/hmr/hot-replace-plugin.ts:112`, `packages/vite/src/hmr/runtime.ts:154`). |
| [`VITE:HMR_EXTENSION_API_MISMATCH`](/api/errors#vite-hmr-extension-api-mismatch) | Page. The new plugin no longer matches the extension API a plugin that requires it was built for (`packages/core/src/hmr/hot-replace-plugin.ts:233`, `packages/vite/src/hmr/runtime.ts:158`). |
| [`VITE:HMR_PLUGIN_SWAP_FAILED`](/api/errors#vite-hmr-plugin-swap-failed) | Page. A plugin that requires the swapped plugin could not be installed again (`packages/core/src/hmr/hot-replace-plugin.ts:152`, `packages/vite/src/hmr/runtime.ts:156`). |
| [`VITE:HMR_ENGINE_NOT_RUNNING`](/api/errors#vite-hmr-engine-not-running) | Page. The engine is not running (`packages/vite/src/hmr/runtime.ts:318`). |

Vite can also reload the page by itself, with no code, when you delete a file that nothing imports. A file the page already dropped (renamed, or deleted after the save of its importer) does not reload it at its delete. Three cases still reload: a dropped file that a worker also runs, a file that only a dropped file imported, and two dropped files that import each other.

In dev, GWEN sets `import.meta.hot.prune` in a file that calls `defineActor`, unless its folder has `hmr: false`, so a `prune` callback you set there is replaced (Vite keeps one per module); `onDestroy` and `onCleanup` do not stand in for it, because they run when an instance is destroyed and not when a save drops the file.

### The `optimizer` option

The optimizer is on by default. It keeps `gwen:query-hoist` among the built-in units, and registers `gwen:hoist-chunk-columns` after them (`packages/vite/src/pipeline/registry.ts:24`, `packages/vite/src/pipeline/registry.ts:27`). The unit reads each `chunk.get(Def)` of a chunk row loop once, before the loop. See [Hoisting column lookups](/advanced/build-pipeline#hoisting-column-lookups). `optimizer: false` removes those two units and no other. `true` and an object keep it on. The option accepts `boolean` or `{ debug?: boolean }`. `gwen()` accepts the same option (`GwenPluginOptions.optimizer`): given, it wins whole over the [`optimizer` key](/advanced/vite-config#optimizer) of `gwen.config.ts`. `gwenVitePlugin()` does not read that file.

With `{ debug: true }` the unit logs one line for each chunk row loop it inspects and leaves alone, through the Vite logger, in `vite dev` and in `vite build`. The output does not change. `true` and `{ debug: false }` log no skip line. With any of them, a dev build warns [`VITE:CHUNK_LOOP_NOT_HOISTED`](/api/errors#vite-chunk-loop-not-hoisted) once per loop for a row loop left as written that keeps a `chunk.get(Def)` on each row. Every other loop is silent.

```text
[gwen:hot-path] skip src/systems/skipped.ts:8 — P5
```

The line holds the module path relative to the Vite root, the line of the loop, and the first precondition it failed. See [Skipped loops](/advanced/build-pipeline#skipped-loops).

```ts check
import { gwenVitePlugin } from '@gwenjs/vite'

gwenVitePlugin()

gwenVitePlugin({ optimizer: true })

gwenVitePlugin({ optimizer: { debug: true } })
```

---

## `gwenLibrary()` {#gwen-library}

The plugin that compiles a kit or a plugin when you publish its package. It takes no option. The build of a game never works on `node_modules`: the package ships its code compiled.

Write `plugins: [gwenLibrary()]` in the `vite.config.ts` of the package, with `build.lib`.

It names actors, systems, prefabs and layouts, writes the `deps` of an actor, keeps the context after an `await`, hoists query arrays and [reads the columns of a chunk row loop once](/advanced/build-pipeline#hoisting-column-lookups), as the build of a game does. It adds no auto-import: write your imports. It turns `build.minify` off, so that the published code keeps its names.

Never publish a package with `gwen()` nor `gwenVitePlugin()`. They are the plugins of a game: they write `true` or `false` for `__GWEN_DEV__`, so the package would lose its dev checks, or keep them, in every game. `gwenLibrary()` writes a guard: the game that installs the package decides.

---

## `physics3dVitePlugin(options?)`

Build-time Vite plugin for 3D physics support. The 3D module registers no layer inlining unit. Provides one feature:

**BVH pre-baking** — when `bvhPrebake: true`, the `physics3d:bvh-prebake` unit rewrites `useMeshCollider` when its first argument is a relative `.glb` string (`./` or `../`) or an identifier bound by `const` to one visible at the call (the same or an enclosing scope of the same module; a name also declared with `var`, `enum`, `namespace` or `import name =` is not followed; for example `const p = "./a.glb"`; the declaration stays). The arguments become `{ __bvhUrl: import.meta.env.BASE_URL + "bvh-<hash>.bin" }` followed by the other keys of the second argument, in order. `mesh` is read at build time and is not kept. A call the unit cannot read (a spread, a computed key, a non-literal `mesh`, a repeated `mesh`, or a path that is neither a literal nor a `const` string binding) stays as written and is not baked (`readCandidate` in `packages/physics3d/src/transforms/bvh-prebake.ts`). The unit also rewrites `preloadMeshCollider("./x.glb"[, { mesh: "<name>" }])` to the url `import.meta.env.BASE_URL + "bvh-<hash>.bin"`; a preload call with any other option stays as written. A build emits that file at the root of the output directory. Vite replaces `import.meta.env.BASE_URL` with the resolved `base` (`/game/`, a CDN url), so with an absolute `base` the url reaches the file from any page, and both forms give the same string. With a relative `base` (`./` or an empty string) a build writes `./bvh-<hash>.bin`, relative to the page, and the dev server resolves that `base` to `/`. `experimental.renderBuiltUrl` is not applied to this url. Dev serves the same bytes from memory at `GET <base><name>`. An absent file or a failed bake throws `PHYSICS3D:BVH_PREBAKE_FAILED`. `useConvexCollider` is not rewritten.

:::tip Auto-registered
When you use the `@gwenjs/physics3d` module in `gwen.config.ts`, this plugin is registered automatically. You do not need to add it manually in most cases.
:::

### Module config (`vite` sub-key)

```ts check
// gwen.config.ts
import { defineConfig } from '@gwenjs/app'
import physics3d from '@gwenjs/physics3d/module'

export default defineConfig({
  modules: [
    physics3d({
      gravity: { x: 0, y: -9.81, z: 0 },
      vite: {
        bvhPrebake: true,
      },
    }),
  ],
})
```

### Manual usage

```ts check
// vite.config.ts
import { defineConfig } from 'vite'
import { gwen } from '@gwenjs/vite'
import { physics3dVitePlugin } from '@gwenjs/physics3d/module'

export default defineConfig({
  plugins: [gwen(), physics3dVitePlugin({ bvhPrebake: true })],
})
```

`gwen()` must be in the Vite config. Without `gwen:transform-pipeline`, the plugin throws `PHYSICS3D:VITE_PIPELINE_MISSING`.

### Options

| Option | Type | Default | Description |
|---|---|---|---|
| `bvhPrebake` | `boolean` | `false` | Rewrite a relative `.glb` path given to `useMeshCollider` or `preloadMeshCollider`. Dev serves the baked asset from memory. |

---

## `@gwenjs/vite/scanners` {#vite-scanners}

`@gwenjs/vite/scanners` reads project files and returns facts about them (`packages/vite/package.json:22`). It has no Vite import, so an app or a CLI can call it without a Vite peer. The pipeline rewrites one module at a time; see [Build Pipeline](/advanced/build-pipeline).

```ts check
import {
  scanScenes,
  scanDefineHooks,
  scanLayoutNames,
  scanEasingNames,
  scanWasmModuleNames,
} from '@gwenjs/vite/scanners'

const root = '/path/to/project'
const scenes = scanScenes(root)
const hooks = scanDefineHooks(root)
const layouts = scanLayoutNames(root, ['src/layouts/**/*.ts'])
const easings = scanEasingNames(root)
const wasmModules = scanWasmModuleNames(root, ['src'])
```

| Function | Reads | Returns |
|---|---|---|
| `scanScenes(projectRoot, options?)` | `src/scenes/*.ts` (`packages/vite/src/scanners/index.ts:139`) | `SceneInfo[]` |
| `scanDefineHooks(root, options?)` | `src/hooks.ts`, then `src/hooks/*.ts` in name order (`packages/vite/src/scanners/index.ts:288`) | `HookExport[]`: `{ file, name }` per binding |
| `scanLayoutNames(root, include, options?)` | the files under the base directory of each `include` glob, the text before its first `**` (`packages/vite/src/scanners/index.ts:320`) | `LayoutName[]`: `{ file, name }` per `defineLayout` binding, sorted by file |
| `scanEasingNames(root, options?)` | `src/**` (`packages/vite/src/scanners/index.ts:356`) | `string[]`, sorted and unique |
| `scanWasmModuleNames(root, dirs)` | every `.ts`, `.tsx`, `.js` and `.jsx` file under each directory of `dirs` (`packages/vite/src/scanners/index.ts:532`) | `WasmModuleScan`: `{ hits, skipped }` |

`resolveMainScene(scenes, fromConfig?)` returns the given `mainScene` when it was discovered (`packages/vite/src/scanners/index.ts:222`), and the first scene when `mainScene` is omitted (`packages/vite/src/scanners/index.ts:224`).

- **Scenes.** A scene file exports its `defineScene` result by name or as its default (`export default defineScene(...)`, `export default Level`, `export { Level as default }`, `export { Level }`). A named scene wins over a default export of its file, a default class included: an exported `defineScene` const, or an exported class with a literal `name`. The scene name of a default export is the one of the exported call. `className` is then the binding the scenes module imports, made from the file name.
- **Hooks.** A binding counts when it is `export const X = defineHooks(...)`, or a top-level `const X = defineHooks(...)` named in `export { X }`. A default export is not typed. `options.file` and `options.dir` replace the default paths, relative to `root`.
- **Easings.** A name counts when it is the string literal of `easing:` in an object argument of a `useTween` call. A template literal or an identifier is not read.
- **Wasm module names.** A call counts when it is `<object>.loadWasmModule<T>({ name: '<literal>' })`, or a bare call of a `loadWasmModule` bound by a destructuring pattern. This scanner matches the method name, not an import binding. A local function with that name, an aliased method, `.call`, `.apply` and a computed property are not seen. `T` must be a type imported by name. A call with a name that is not a string literal, with no type argument, or with a type that is not importable (declared in the same file, generic, inline or namespaced) goes to `skipped`, with the reason `non-literal name`, `no type argument` or `type not importable`. A `node_modules` directory is never entered. Each hit is `{ name, typeImport: { from, name }, file, line }`; `from` is the specifier as written and `name` is the original export name. [Typed names](/kit/custom-plugin#typed-names) shows what the Vite plugin writes from it.
- **Strict parse.** Every scanner parses with `parseModule`. A file with a syntax error throws `VITE:TRANSFORM_PARSE_FAILED` and names `<file>:<line>:<column>`. A file that cannot be read throws the same code, with the Node error as `cause` (`packages/vite/src/scanners/read.ts:39`). No file is skipped.
- **`autoImports`.** Callees match through import bindings, never by text. Pass `options.autoImports` (type `ScanOptions`) to match a bare `defineScene(...)` that relies on an auto-import. Without it, only an explicit import from a GWEN package matches. An alias and a namespace import match. A local function with the same name, or a function from another package, does not.
- **No barrels.** A scanner does not follow a re-export (`packages/vite/src/scanners/read.ts:50`). A scanned file must import the GWEN function from its package, or rely on `autoImports`.

## `ViteErrorCodes`

Exported from `@gwenjs/vite`.

| Key | Code |
|---|---|
| `SCENE_NAME_UNRESOLVED` | `VITE:SCENE_NAME_UNRESOLVED` |
| `SCENE_NAME_DUPLICATE` | `VITE:SCENE_NAME_DUPLICATE` |
| `MAIN_SCENE_UNKNOWN` | `VITE:MAIN_SCENE_UNKNOWN` |
| `WASM_MODULE_DUPLICATE` | `VITE:WASM_MODULE_DUPLICATE` |

`scanScenes` throws `VITE:SCENE_NAME_UNRESOLVED` and `VITE:SCENE_NAME_DUPLICATE`. `resolveMainScene` throws `VITE:MAIN_SCENE_UNKNOWN`. Those three hints are present when `process.env["NODE_ENV"]` is not `"production"` (`packages/vite/src/scanners/index.ts:162`, `packages/vite/src/scanners/index.ts:177`, `packages/vite/src/scanners/index.ts:216`).

## Type Definitions

### `GwenViteOptions`

```ts check
import type { AutoImport } from '@gwenjs/kit'

interface GwenTweenOptions {
  disableEasingAnalysis?: boolean
}

interface GwenViteOptions {
  autoImports?: AutoImport[]
  gwenDir?: string
  dts?: boolean
  actors?: {
    dir?: string
    hmr?: boolean
  }
  layout?: {
    include?: string[]
    disableNameInjection?: boolean
  }
  prefab?: {
    disableNameInjection?: boolean
  }
  tween?: GwenTweenOptions
  optimizer?: boolean | { debug?: boolean }
}
```

## Migration

Names that left `@gwenjs/vite`. The query-warning plugin is part of the physics 3D module now. `physics2dVitePlugin` is removed from `@gwenjs/physics2d`. The BVH prebake unit and its error code moved to the physics3d module. The layer inlining unit and the `layer-utils` entry are removed.

| Kind | Old | New |
| --- | --- | --- |
| function | `gwenPhysics3DOptimizerPlugin` (`@gwenjs/vite`) | `gwenPhysics3DOptimizerPlugin`, imported from `@gwenjs/physics3d/module`. Same plugin name `gwen:physics3d-optimizer`, same warnings |
| type | `GwenPhysics3DOptimizerOptions` (`@gwenjs/vite`) | `GwenPhysics3DOptimizerOptions`, imported from `@gwenjs/physics3d/module` |
| function | `physics2dVitePlugin` (`@gwenjs/physics2d/module`) | Removed. Use the `@gwenjs/physics2d` module in `gwen.config.ts`. It adds the Vite plugin itself, with the same `PHYSICS2D:VITE_PIPELINE_MISSING` check |
| entry | `@gwenjs/vite/shared/layer-utils` | Removed. Of its two units, `physics:layer-inline` is removed with no replacement, and the `physics3d` module registers `physics3d:bvh-prebake` |
| function | `layerInlineTransform` (`@gwenjs/vite/shared/layer-utils`) | Removed. No replacement. The unit `physics:layer-inline` is no longer registered by any module or exported by `@gwenjs/physics-core` |
| function | `evalConstInt` (`@gwenjs/vite/shared/layer-utils`) | Removed. It was internal to `physics:layer-inline`, in `@gwenjs/physics-core`. No public replacement |
| function | `createBvhPrebakeTransform` (`@gwenjs/vite/shared/layer-utils`) | Removed. The `@gwenjs/physics3d` module registers the unit `physics3d:bvh-prebake` when `bvhPrebake: true` is set on its `vite` options |
| error code | `VITE:BVH_PREBAKE_FAILED` | `PHYSICS3D:BVH_PREBAKE_FAILED`, same causes, raised by the unit `physics3d:bvh-prebake` |
