---
title: "@gwenjs/schema"
description: "API reference for @gwenjs/schema."
---

# @gwenjs/schema

`pnpm add @gwenjs/schema`

Shared type definitions for GWEN. Primarily used internally and by plugin authors. Provides unified types for components, systems, and hooks.

## Type Definitions

### GwenHookHandler

**Signature:**
```ts check
import type { GwenHookHandler as Engine } from "@gwenjs/schema"

type GwenHookHandler = (...args: readonly unknown[]) => unknown

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
export const same: Equal<GwenHookHandler, Engine> = true
```

**Description.** Generic hook handler. The arguments are a `readonly unknown[]`. The return type is `unknown`.

### DeepPartial\<T\>

**Signature:**
```ts check
import type { DeepPartial as Engine } from "@gwenjs/schema"

type DeepPartial<T> = T extends object
  ? {
      [P in keyof T]?: DeepPartial<T[P]>;
    }
  : T

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
type Probe = { a: { b: number }; c: string[]; d: string }
export const same: Equal<DeepPartial<Probe>, Engine<Probe>> = true
```

**Description.** When `T` is an object, every property is optional and itself a `DeepPartial`. Otherwise the type is `T`.

User configuration is `GwenUserConfig` in `@gwenjs/app` and `resolveGwenConfig` in `@gwenjs/app/resolve`. See `### ResolvedGwenConfig` in `docs/api/app.md`. The field table is `## Config Reference` in `docs/essentials/engine.md`.

### GwenServiceKey

**Signature:**
```ts check
import type { GwenProvides, GwenServiceKey as Engine } from "@gwenjs/schema"

type GwenServiceKey = keyof GwenProvides & string

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
export const same: Equal<GwenServiceKey, Engine> = true
```

**Description.** A key of `GwenProvides`. Service keys have no naming rule except the reserved prefix `renderer:<name>`. Only a `RendererService` value may use that prefix. Nothing checks this prefix yet.

### GwenEngineServices

**Signature:**
```ts check
import type { GwenEngineServiceKey as EngineKey, GwenEngineServices as Engine } from "@gwenjs/schema"
import type { GwenIntrospection, IGwenLogger } from "@gwenjs/schema"
import type { TransformReader2D, TransformReader3D } from "@gwenjs/schema"

interface GwenEngineServices {
  logger: IGwenLogger
  'transform:2d': TransformReader2D
  'transform:3d': TransformReader3D
  introspection: GwenIntrospection
}
type GwenEngineServiceKey = keyof GwenEngineServices & string

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
// The engine also holds the keys merged elsewhere: compare it without them.
type Merged = "errors" | "memory" | "scenes" | "wasm:bridge"
export const same: Equal<Omit<Engine, Merged>, GwenEngineServices> = true
export const keys: Equal<Exclude<EngineKey, Merged>, GwenEngineServiceKey> = true
```

**Description.** The services the engine registers itself. `GwenProvides` extends this interface, so each key is also a `GwenServiceKey`. A plugin never declares one in `provides`. `GwenPluginServiceKey` is every `GwenServiceKey` that is not a `GwenEngineServiceKey`. `@gwenjs/core` adds `errors`, `wasm:bridge` and `memory` through declaration merging. Only the framework packages augment it:

```ts check
import type { EngineErrorBus } from "@gwenjs/schema"

declare module "@gwenjs/schema" {
  interface GwenEngineServices {
    errors: EngineErrorBus
  }
}
```

A plugin that augments `GwenEngineServices` gets `AUGMENT_TARGET` from `@gwenjs/plugin-conformance`. A plugin augments `GwenProvides` instead.

### GwenEngineBase

Service registry methods and the WASM loader on the engine surface plugins receive. Each service key is a `GwenServiceKey`. The value type is `GwenProvides[K]`. See [WASM Plugins](/kit/custom-plugin#wasm-plugins) for `loadWasmModule`.

| Method | Signature |
|---|---|
| `provide` | `provide<K extends GwenServiceKey>(key: K, value: GwenProvides[K]): void` |
| `inject` | `inject<K extends GwenServiceKey>(key: K): GwenProvides[K]` |
| `tryInject` | `tryInject<K extends GwenServiceKey>(key: K): GwenProvides[K] \| undefined` |
| `loadWasmModule` | `loadWasmModule<Exports extends WebAssembly.Exports = WebAssembly.Exports>(options: WasmModuleOptions<Exports>): Promise<WasmModuleHandle<Exports>>` |

## Errors

`GwenError` fields: `code`, `composable`, `hint`, `docsUrl`.

Every call renders `[where] what`, an optional `Fix:` line, and a `See` line. Two arguments use `GWEN` as where. `docsUrl` is always set from the code and the constructing class's `docsBase`.

Values: `GWEN_DOCS_BASE`, `errorDocsAnchor`, `errorDocsUrl`.

## Framework range

`CORE_RANGE` is `"^1.0.0-alpha.0"`.

Dependency range of the linked framework group: core, kit, schema, math, physics2d, physics3d, physics-core, renderer-core, and camera-core. A plugin declares its `@gwenjs/*` peers on it. It does not satisfy `0.2.x`. It matches stack-harness stamps `1.0.0-integration.<UTC yyyymmddHHMMSS>.g<sha7>`.

`FRAMEWORK_RANGES` is a frozen `Readonly<Record<string, string>>`. Each package of the release-please manifest has one entry. A package of the linked group maps to `CORE_RANGE`. Every other package maps to `"^"` plus its manifest version. The value is generated from `.release-please-manifest.json` and `release-please-config.json` (11 entries).

Values: `CORE_RANGE`, `FRAMEWORK_RANGES`.

## Constant calls {#constant-calls}

A module says in `constantCalls` that a call of its package takes constant data. `GwenConstantCall` and `GwenConstantReport` are types, exported by `@gwenjs/schema` and `@gwenjs/kit/module`.

`@gwenjs/vite` runs `check` while the game builds: a wrong value of a call stops the build. See [Constant Calls](../kit/constant-calls).

### GwenConstantCall

| Field | Type | Description |
|---|---|---|
| `name` | `string` | `<namespace>:<rule>` in lower case, as a source transform. `gwen:` is reserved. |
| `call` | `string` | The name exported. |
| `from` | `string` | The import source. |
| `argument` | `number` | Position of the argument that holds the data, from 0. |
| `check` | `(value: unknown, report: GwenConstantReport) => void` | Checks the value of the argument. Optional. |

### GwenConstantReport

| Method | Description |
|---|---|
| `raise(path: readonly (string \| number)[], error: GwenError): never` | Stops the build at the value of `path`, with the error of the kit. An empty path (`[]`) is the argument itself. |

## Definers {#definers}

A module says in `definers` that a function of its package makes what a function of GWEN makes. `GwenDefiner` is a type, exported by `@gwenjs/schema` and `@gwenjs/kit/module`.

`gwen()` gives `definers` to the build: a call of a declared function is read as the call of GWEN it stands for. `GwenApp.definers` lists them. A wrong entry, or the same `call` and `from` twice, is an `APP:CONFIG_INVALID` issue with its path, for example `<module>.definers.0.makes`. `from` never names GWEN: a `@gwenjs/` dependency of `@gwenjs/app`, with any subpath, `#gwen` and `#gwen/<x>` are refused.

`vite build` and the start of the dev server also stop on a definer that is surely wrong, with `APP:CONFIG_INVALID`: `from` resolves to nothing (`<module>.definers.0.from`), or does not export `call` (`<module>.definers.0.call`). One error holds all of them. A `from` that resolves under `node_modules` is not read, and a module that another one brings can have a `from` the game does not see.

### GwenDefiner

| Field | Type | Description |
|---|---|---|
| `call` | `string` | The name exported. |
| `from` | `string` | The import source, compared letter for letter: a package that exports the function from two paths declares both. |
| `makes` | `"scene" \| "actor" \| "system" \| "prefab" \| "query" \| "component" \| "layout" \| "zone"` | What the call makes. |
| `takesName` | `true` | The name is written as the first argument. The build writes it for an actor, a system and a prefab only. The game names the other kinds. Without it, nothing is added to the call. Optional. |
| `optionsAt` | `number` | For `"scene"` only: position, from 0, of the argument that holds the options of the scene. That object is given to `defineScene` as it is, same key, same meaning. A package that renames or computes an option does not set it. Optional. |

## Assets contract

Types only. A loader package provides `AssetsService` and extends `AssetValueMap`. This contract has no runtime value. `ASSETS:` codes belong to `@gwenjs/assets`.

### AssetKind

**Signature:**

```ts check
import type { AssetKind as Engine } from "@gwenjs/schema";

type AssetKind = "image" | "audio" | "json" | (string & {});

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
export const same: Equal<AssetKind, Engine> = true;
```

**Description.** Built-in asset kinds, plus any other string a loader names. `"image"`, `"audio"` and `"json"` are the built-ins. A custom kind is any other string.

### AssetRef

**Signature:**

```ts check
import type { AssetKind, AssetRef as Engine } from "@gwenjs/schema";

interface AssetRef<K extends AssetKind = AssetKind> {
  readonly kind: K;
  readonly key: string;
  readonly url: string;
}

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
export const sameDefault: Equal<AssetRef, Engine> = true;
export const sameImage: Equal<AssetRef<"image">, Engine<"image">> = true;
```

**Description.** Handle of one asset. `K` is the kind. A renderer or a scene holds the ref. The loader that owns the bytes extends the value side.

### AssetValueMap

**Signature:**

```ts check
import type { AssetValueMap as Engine } from "@gwenjs/schema";

interface AssetValueMap {
  image: ImageBitmap | HTMLImageElement;
  audio: AudioBuffer;
  json: unknown;
}

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
// The engine map also holds `mesh`, which the loader example below adds.
export const same: Equal<Pick<Engine, keyof AssetValueMap>, AssetValueMap> = true;
export const keys: Equal<keyof AssetValueMap, Exclude<keyof Engine, "mesh">> = true;
```

**Description.** Maps a kind to the value a loader returns. A loader extends this interface by declaration merging on `"@gwenjs/schema"`.

```ts check
declare module "@gwenjs/schema" {
  interface AssetValueMap {
    mesh: { vertices: Float32Array };
  }
}
```

### AssetValue

**Signature:**

```ts check
import type { AssetKind, AssetValue as Engine, AssetValueMap } from "@gwenjs/schema";

type AssetValue<K extends AssetKind> = K extends keyof AssetValueMap ? AssetValueMap[K] : unknown;

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
export const builtIn: Equal<AssetValue<"image">, Engine<"image">> = true;
export const loaded: Equal<AssetValue<"mesh">, Engine<"mesh">> = true;
export const fallback: Equal<AssetValue<"other">, Engine<"other">> = true;
```

**Description.** Loaded value of kind `K`. A kind that no loader declared reads as `unknown`. An augmentation of `AssetValueMap` narrows it.

### AssetsService

Registry a loader provides. The `assets` key of `GwenProvides` is this service. Game code reads it with `engine.inject('assets')`.

| Method | Signature                                                   |
| ------ | ----------------------------------------------------------- |
| `has`  | `has(ref: AssetRef): boolean`                               |
| `get`  | `get<K extends AssetKind>(ref: AssetRef<K>): AssetValue<K>` |

`has` is true once the asset is loaded. It never throws. `get` throws when the asset is not loaded yet. The code is `ASSETS:NOT_LOADED`. That constant lives in `@gwenjs/assets`.

## Save storage contract

Types only. A runtime plugin provides it as the `saveStorage` service of `GwenProvides`. [`indexedDbStorage()`](/api/renderer-core#indexeddbstorage) is the browser implementation.

### SaveStorage

**Signature:**

```ts check
import type { SaveStorage as Engine } from "@gwenjs/schema";

interface SaveStorage {
  read(slot: string): Promise<string | undefined>;
  write(slot: string, text: string): Promise<void>;
  remove(slot: string): Promise<void>;
}

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
export const same: Equal<SaveStorage, Engine> = true;
```

**Description.** Keeps one text per slot. `read` gives `undefined` when nothing is in the slot; `""` is a text. `write` is all or nothing: a write that fails or is cut leaves the last text. `remove` empties the slot. Calls take effect in the order they are made, without awaiting the one before.

## Introspection contract

A development build provides a read-only `introspection` service. A production build does not. Read it with `engine.tryInject("introspection")`. `engine.inject("introspection")` throws `CORE:PLUGIN_NOT_FOUND` when the service is absent. A dev-only plugin lists `introspection` in `requires.services`. See [Dev-only plugins](/kit/custom-module#dev-only-plugins).

`GwenProvides.introspection` is `GwenIntrospection`. The key is engine-owned and dev-only: no plugin may provide it, and only a development build registers it. The contract module imports no `@gwenjs/*` package.

Values:

- `GWEN_INTROSPECTION_SERVICE` is `"introspection"`.
- `GWEN_INTROSPECTION_VERSION` is `2`.
- `GWEN_INTROSPECTION_DEFAULT_MAX_PAGE` is `1000`.
- `GWEN_INTROSPECTION_ERROR_CODES` is frozen. `PAGE_INVALID` is `"CORE:INTROSPECTION_PAGE_INVALID"`.

### GwenIntrospection

Every member is a `readonly` property. The service is frozen, as are `limits` and the objects returned by `revisions`, `snapshot`, `entities`, `entity` and `hooks`. Nothing here changes the engine.

| Field | Description |
|---|---|
| `version` | Contract version. The type is `number`, so a later version still typechecks. Compare it with `GWEN_INTROSPECTION_VERSION` before you read. |
| `limits` | `GwenIntrospectionLimits` fixed for this engine. |
| `revisions` | `() => GwenIntrospectionRevisions`. Poll this, then read what moved. |
| `snapshot` | `() => GwenIntrospectionSnapshot`. The engine, without entity rows. |
| `entities` | `(page: GwenIntrospectionPageRequest) => GwenIntrospectionEntityPage`. A request outside the limits throws [`CORE:INTROSPECTION_PAGE_INVALID`](/api/errors#core-introspection-page-invalid). |
| `entity` | `(id: bigint) => GwenIntrospectionEntity` or `undefined` when that id is not a live entity with a component. A dormant entity is returned with `dormant: true`. It is also `undefined` on a stopped or faulted engine. Never throws. |
| `hooks` | `() => readonly GwenIntrospectionHookCount[]`. Listeners on the engine bus, except the introspection scene recorder. The engine's own `engine:stop` listener is counted. |

```ts check
import type { GwenIntrospection, GwenIntrospectionEntityPage } from "@gwenjs/schema";

export function firstPage(introspection: GwenIntrospection): GwenIntrospectionEntityPage {
  return introspection.entities({ offset: 0, limit: introspection.limits.maxPageSize });
}
```

### GwenIntrospectionLimits

| Field | Description |
|---|---|
| `maxPageSize` | Largest `limit` an `entities` page accepts. A larger request is an error, never clamped. |

### GwenIntrospectionPageRequest

| Field | Description |
|---|---|
| `offset` | Index of the first entity to list. A safe integer, `0` or more. |
| `limit` | How many entities to list. A safe integer from `1` to `limits.maxPageSize`. |

### GwenIntrospectionPageInvalid

This type names the three facts the error message states. The thrown error does not carry this object.

| Field | Description |
|---|---|
| `field` | `"page"` when the request is not an object, otherwise `"offset"` or `"limit"`. |
| `value` | The value received, as given. |
| `maxPageSize` | The `limits.maxPageSize` in force. |

`entities` throws a `GwenError`. Its own keys are `name`, `code`, `composable`, `hint` and `docsUrl`. It has no `field`, `value` or `maxPageSize` property. The message names the refused part, the value and the cap. Checks run in this order: the page, then `offset`, then `limit`.

### GwenIntrospectionRevisions

Each counter only grows. Compare a counter with the value you read last time. A section changed between those two reads when its counter moved. The first read has no earlier value: keep it, and compare the next read with it.

| Field | Description |
|---|---|
| `frame` | Frames already run. |
| `scenes` | Scene stack pushed or popped. |
| `systems` | Systems added, removed, paused or resumed. |
| `plugins` | Plugins installed or removed. |
| `services` | Services provided or removed. |
| `components` | Components registered. |
| `hooks` | Hook listeners added or removed. |

### GwenIntrospectionComponent

| Field | Description |
|---|---|
| `name` | Component name. |
| `typeId` | Numeric type id in the component store. |
| `fields` | Field names, in schema order. |

### GwenIntrospectionSystem

| Field | Description |
|---|---|
| `id` | Stable id. The `phases` lists hold this id. |
| `name` | Display name. |
| `paused` | True while the system is paused. |
| `isolated` | True when an error isolated the system. |
| `frameMs` | Optional. Synchronous time of `onBeforeUpdate`, `onUpdate`, `onAfterUpdate` and `onRender`, plus `total`. Present only when `timing` is true and this system has run once while timed. |
| `lastRunFrame` | Optional. The frame `frameMs` describes. Present if and only if `frameMs` is present. |

### GwenIntrospectionPlugin

| Field | Description |
|---|---|
| `name` | Plugin name. |
| `provides` | Service keys the plugin provides. |
| `requires` | `plugins`, `services` and `optional`, as declared. A `plugins` entry is a name, or `{ name, extensionApi }` with `extensionApi` typed `unknown`. |
| `extensionApi` | `{ major, minor }`, or `null` when the plugin exposes none. |
| `isolated` | True when an error isolated the plugin. |

### GwenIntrospectionService

| Field | Description |
|---|---|
| `key` | Service key. |
| `owner` | Plugin name, `"<engine>"` for an engine-owned key, or `null` when no plugin provided the key from its `setup()`. |

### GwenIntrospectionSnapshot

| Field | Description |
|---|---|
| `state` | `GwenEngineState`: `idle`, `starting`, `running`, `stopping`, `stopped` or `faulted`. |
| `frameCount` | Completed frames. |
| `entityCount` | Live entities. `0` when `state` is `"faulted"` or `"stopped"`. |
| `debug` | The engine `debug` option, as it was set. |
| `timing` | Equals `debug` in a development build. Says whether a system row can carry `frameMs`. |
| `scenes` | Active scene stack, bottom to top. The last name is the active scene. Empty before the first enter. |
| `components` | Registered component types. |
| `systems` | Registered systems. |
| `phases` | System ids per phase, in dispatch order: `beforeUpdate`, `update`, `afterUpdate`, `render`. An unsubscribed system is dropped. |
| `plugins` | Installed plugins, in install order. |
| `services` | Registered services, in registration order. |

### GwenIntrospectionEntity

| Field | Description |
|---|---|
| `id` | Entity id. An `EntityId` is a `bigint`. |
| `dormant` | `true` when a pool parked this entity. It is alive, keeps its components and is skipped by queries. Listing it never wakes it. |
| `actor` | Optional `{ id, name }`, present when a live actor scope owns this id. |
| `components` | Components on the entity. Each `values` snapshot may hold a `bigint`. |

### GwenIntrospectionEntityPage

| Field | Description |
|---|---|
| `available` | False only when `state` is `"faulted"`. Then `items` is empty and `total` is `0`. A stopped engine returns an empty page with `available` true. |
| `total` | Live entities in the engine. |
| `listed` | Entities that have at least one component, awake or dormant, over the whole engine. `total - listed` counts live entities with no component. |
| `items` | This page of those entities, ascending by entity index. |

### GwenIntrospectionHookCount

`hooks()` returns one row per hook that has a listener, sorted by name. `beforeEach` and `afterEach` spies are not counted.

| Field | Description |
|---|---|
| `name` | Hook name. |
| `count` | Listeners registered on that hook. |

## Physics debug contract

A dev build of `@gwenjs/physics2d` provides the colliders and rays of its world under `physics2d:debug`. A production build does not: `engine.tryInject("physics2d:debug")` gives `undefined`.

| `PhysicsDebug2D` | Meaning |
| --- | --- |
| `visible` | The `debug` option of the physics config. An overlay starts shown when it is true. |
| `colliders()` | A list of `DebugCollider2D`: the colliders in the world now. The read changes nothing. |
| `rays()` | A list of `DebugRay2D`: the live `useRaycast` rays, each as its last cast. The read casts nothing. |

| `DebugCollider2D` | Meaning |
| --- | --- |
| `shape` | The outline, a union on `kind`. See below. |
| `x`, `y`, `angle` | World pose of the collider, in world units and radians. The offset is applied and turned. |
| `state` | `static`, `dynamic`, `kinematic` or `asleep`: a dynamic body that sleeps. |
| `sensor` | True for a sensor. |
| `entityId` | Absent for a tilemap chunk. |
| `colliderId` | Absent when the add gave none. |

| `kind` | Other members |
| --- | --- |
| `box` | `hw`, `hh`: half sizes. |
| `circle` | `radius`. A one-way ball is a circle. |
| `capsule` | `radius`, `halfHeight`, along local Y. |
| `polygon` | `points`: local `{ x, y }`, closed. |
| `polyline` | `points`: local `{ x, y }`, open. |

A collider is not listed when it is removed or has `enabled = false`, when its body is removed or disabled, or when its entity is destroyed, released to its pool or dormant.

| `DebugRay2D` | Meaning |
| --- | --- |
| `start` | The origin `{ x, y }` of the last cast, in world units. |
| `end` | The hit point. On a miss, the point `maxDist` away along the direction. |
| `hit` | Absent on a miss. `point` and `normal`, both `{ x, y }`. The normal is `(0, 0)` when a solid ray starts inside a shape. |

A ray is not listed before its first cast or after one that throws, when it is disposed, when its scope ends or is released to its pool, when its scene sleeps, or when its physics plugin is removed. A ray that threw, slept or was released comes back at its next cast that answers. `castRay`, `castShape`, `useShapeCast` and the overlap queries are never listed.

A dev build of `@gwenjs/renderer-core` provides the [collider overlay](../advanced/debug-mode.md#collider-overlay) under `colliderOverlay`. In a production build `engine.tryInject("colliderOverlay")` gives `undefined`.

| `ColliderOverlayService` | Meaning |
| --- | --- |
| `visible` | True while the overlay is shown. False before the start and without `physics2d:debug`. |
| `toggle(visible?)` | Shows or hides it, or flips it with no argument. Before the start, it sets the start. |

### 3D colliders

A dev build of `@gwenjs/physics3d` provides the colliders of its world under `physics3d:debug`. A production build does not. Nothing draws them: the collider overlay shows 2D only.

| `PhysicsDebug3D` | Meaning |
| --- | --- |
| `visible` | The `debug` option of the physics config. |
| `colliders()` | A list of `DebugCollider3D`: the colliders in the world now. The read changes nothing. |

| `DebugCollider3D` | Meaning |
| --- | --- |
| `shape` | A union on `kind`. See below. |
| `x`, `y`, `z` | World position of the collider, in metres. The offset is applied and turned. |
| `rotation` | World quaternion `{ x, y, z, w }`. It holds the `axis` of a capsule along X or Z. |
| `state` | `static`, `dynamic`, `kinematic` or `asleep`: a dynamic body that sleeps. |
| `sensor` | True for a sensor. |
| `entityId` | The entity of the body. |
| `colliderId` | Absent for a box of `bulkSpawnStaticBoxes`. |

| `kind` | Other members |
| --- | --- |
| `box` | `hw`, `hh`, `hd`: half sizes. |
| `sphere` | `radius`. |
| `capsule` | `radius`, `halfHeight`, along local Y. |
| `convex` | `points`: the local `{ x, y, z }` vertices as given. `addCollider` keeps your array: do not write in it. |
| `mesh` | `vertices`: `[x0, y0, z0, …]`, local. `indices`: three per triangle. Both are empty for a baked mesh: none is held in JS. |
| `heightfield` | `rows`, `cols`, `heights`, `scaleX`, `scaleY`, `scaleZ`. See below. |

The `heights` of a heightfield are row-major: rows along Z, cols along X. The grid is centred on the position of the collider. Sample `[r * cols + c]`, of height `h`, is at local `((c / (cols - 1) - 0.5) * scaleX, h * scaleY, (r / (rows - 1) - 0.5) * scaleZ)`.

The arrays of a mesh and of a heightfield are those of the list, the same at each read: do not write in them.

Not listed: what 2D does not list.

## Migration

A plugin that imports `@gwenjs/core` moves its imports to `@gwenjs/schema` and the `#gwen/<x>` entries: see [Moving a Plugin Off the Core](/kit/leaving-core).

`GWEN_FRAMEWORK_HOOK_NAMESPACES` keeps its name and changes its shape. It was a frozen object that mapped each framework namespace to its owner package. It is now a frozen list of the four names: `["viewport", "camera", "physics", "physics3d"]`. `FrameworkHookNamespace` is still the union of those four names.

| Kind | Old | New |
| --- | --- | --- |
| value | `GWEN_FRAMEWORK_HOOK_NAMESPACES.viewport` (the owner package) | no replacement: the owner of each name is internal to `@gwenjs/plugin-conformance` |
| value | `Object.keys(GWEN_FRAMEWORK_HOOK_NAMESPACES)` | `GWEN_FRAMEWORK_HOOK_NAMESPACES` |
| value | `key in GWEN_FRAMEWORK_HOOK_NAMESPACES` | `GWEN_FRAMEWORK_HOOK_NAMESPACES.includes(key)` |

The diagnostics of `@gwenjs/plugin-conformance` keep their messages, including `owned by <package>`.

### Engine contracts now declared in `@gwenjs/schema`

A plugin names its engine contracts and its query types from `@gwenjs/schema` alone. `@gwenjs/core` re-exports every name below from the same entry it used before, so no import needs to change.

| Kind | Names now available from `@gwenjs/schema` |
| --- | --- |
| engine | `EngineErrorBus`, `EngineFrame`, `EngineMemory`, `GwenWasmError` |
| query | `Query`, `QueryChunk`, `ChunkColumns`, `LiveQuery`, `EntityAccessor` |
| memory | `MemoryView`, `MemoryViewArray`, `MemoryViewDescriptor`, `MemoryViewType`, `WasmMemoryRegion` |
| component | `Types`, `ComponentDefinition`, `ComponentSchema`, `InferComponent`, `InferSchemaType`, `SchemaType`, `ComponentBody`, `ComponentDef` |
| error | `CoreErrorCodes`, `GwenPluginNotFoundError`, `GwenConfigError` |
| plugin engine | `GwenPluginEngine`, `PluginHookBus`, `EngineLocal` |
| wasm surface | `WasmEntityId`, `WasmEngineBase`, `WasmSurfaceSpec`, `WasmSurfaceHandle` |
| wasm module | `WasmModuleOptions`, `WasmModuleHandle`, `WasmChannelOptions`, `WasmRegionView`, `WasmRingBuffer` |
| prefab spawn | `PrefabDefinition`, `PrefabEntries`, `PrefabInit`, `PrefabSetter`, `SpawnArgs`, `SpawnPlace`, `SpawnParent` |

