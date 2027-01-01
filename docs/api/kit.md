---
title: "@gwenjs/kit"
description: "API reference for @gwenjs/kit."
---

# @gwenjs/kit API Reference

`pnpm add @gwenjs/kit`

## `@gwenjs/kit` — Shared types

Types shared between plugin and module authors.

**Exports:** `AutoImport`, `DeepPartial`, `EngineSlot`, `getCurrentScope`, `tryUseEngine`, `GwenContextError`, `KitErrorCodes`, `GwenContextErrorCodes`, `GWEN_CONTEXT_BOUNDARIES`, `GwenContextBoundary`, `useLogger`, `useErrorReporter`, `usePerfMark`, `GwenModuleDefinitionError`

`GwenContextError(code, composable, options?)` names the composable and `validContexts`. `GWEN_CONTEXT_BOUNDARIES` maps each code to those callsites. `tryUseEngine()` returns the engine `useEngine()` returns, or `undefined` where that call throws `CORE:OUTSIDE_ENGINE_CONTEXT`. It never throws.

**Usage:**
```ts check
import type { AutoImport, DeepPartial } from '@gwenjs/kit'
```

## Observability composables

`useLogger()` and `usePerfMark()` read the logger of the active scope. `useErrorReporter().report` throws a `GwenError` (code `NAMESPACE:REASON`, optional cause) and writes no log.

`useLogger()` must run inside a `defineSystem()`, `defineActor()` or `defineScene()` factory, or in a plugin `setup()`. It returns that engine's logger, tagged `<type>:<name>` (for example `system:Mover` or `plugin:audio`). When the scope has no name, the tag uses the scope id.

Outside any scope, including after an `await` in a plugin `setup()`, it throws `GwenContextError` with code `CORE:OUTSIDE_ENGINE_CONTEXT`. `useErrorReporter()` and `usePerfMark()` throw the same way.

```ts check
import { defineSystem } from '@gwenjs/core/system'
import { useLogger } from '@gwenjs/kit'

export const mover = defineSystem('Mover', () => {
  const log = useLogger()
  log.info('ready')
})
```

## Build flags and `featureDisabled`

`@gwenjs/schema` declares the build flags once, and `@gwenjs/kit` loads that declaration. A file that imports `@gwenjs/kit` only can read `__GWEN_DEV__` and each engine flag (`__GWEN_SCENES__`, `__GWEN_SCENE_NAV__`, `__GWEN_SCENE_STACK__`, `__GWEN_SCENE_KEEPALIVE__`, `__GWEN_SCENE_GUARDS__`, `__GWEN_SCENE_PRELOAD__`, `__GWEN_SCENE_HISTORY__`, `__GWEN_SIM_HOLD__`, `__GWEN_HIDDEN_HOLD__`). `__GWEN_DEV__` is a `boolean`. An engine flag is `boolean | undefined`. Read it as `typeof __GWEN_X__ !== "undefined" ? __GWEN_X__ : true`.

A flag a module owns is named by that module, never by kit. The module declares it in `features` of `defineGwenModule`. Its runtime file types it at module scope, with `declare const __GWEN_X__: boolean | undefined`, and reads it with the same `typeof` form. With no define it reads `true`.

`featureDisabled(namespace, feature, what)` returns the `GwenError` to throw when a gated call runs while its feature is off:

```ts check
import { featureDisabled } from "@gwenjs/kit";

declare const timeScaleOn: boolean;

if (!timeScaleOn) throw featureDisabled("AUDIO", "audioTimeScale", "followTimeScale");
```

The code is `<NAMESPACE>:FEATURE_DISABLED` (`AUDIO:FEATURE_DISABLED` above). The docs link uses the docs base of that namespace. A dev build says `followTimeScale needs the build feature "audioTimeScale", which is off in this build. Set features.audioTimeScale = true in gwen.config.ts.` A prod build says `features.audioTimeScale is off (followTimeScale)`. A game that never calls the helper pays no byte for it.

The rule for satellite error codes: one namespace per package, listed in `GWEN_ERROR_NAMESPACES` of `@gwenjs/schema` with its docs base. The disabled code is always `<NAMESPACE>:FEATURE_DISABLED`. A namespace the table does not hold, or an empty argument, throws `KIT:FEATURE_DISABLED_INVALID`. The `error-prefix` check of `@gwenjs/plugin-conformance` reports a `featureDisabled` call whose namespace is not the `gwen.errorPrefix` of the package.

## Module features

`features` of `defineGwenModule` lists the optional features a module owns or needs. It is a list, or a function of the resolved options (user values over `defaults`, `defaults` alone without a section). `@gwenjs/app` calls the function once per module run, so two `GwenApp`s with two option sets keep two lists.

```ts check
import { defineGwenModule } from "@gwenjs/kit/module";

export default defineGwenModule<{ timeScale: boolean }>({
  meta: { name: "@gwenjs/audio", configKey: "audio" },
  defaults: { timeScale: true },
  features(options) {
    const uses = [{ call: "playSound", from: "@gwenjs/audio", argument: 1, option: "followTimeScale" }];
    const stream = [{ call: "defineSound", from: "@gwenjs/audio", argument: 0, value: "stream" }];
    return [
      { name: "audioTimeScale", flag: "__GWEN_AUDIO_TIMESCALE__", ...(options.timeScale ? { uses } : { off: true }) },
      { name: "audioStream", flag: "__GWEN_AUDIO_STREAM__", uses: stream },
    ];
  },
  setup() {},
});
```

`off: true` fixes the feature to `false`, as `features.audioTimeScale: false` of `gwen.config.ts` does, with or without a `flag`. Any other value is an `APP:CONFIG_INVALID` issue at `<module>.features.<name>`.

- A use of the feature in the game, or a module that needs it, fails the build with `VITE:FEATURE_OFF`, naming the module. The hint says to change the module option or remove the use, never to set `features.<name>` to `true`.
- `features.<name>: true` against a module that turns it off fails with `VITE:FEATURE_OFF`. `features.<name>: false` is no error.
- A function that throws, or returns something other than an array, is an `APP:CONFIG_INVALID` issue at `<module>.features`.

A declaration turns its feature on with `uses`, a list of rules. The build reads each rule on the code of the game. It follows the export of `from`, under an alias or a namespace too, and never the same word of another package.

- `{ import, from }`: the code uses that export. With `doubt: true`, it warns under `false` instead of failing.
- `{ call, from, option }`: an object given to the call sets the key `option`. `argument` names the one argument to read. With `value`, only that value counts. With `topLevel: true`, the option is a key of the argument itself: the value of another key is not read, except a literal `__proto__: value`, and an array argument is no use.
- `{ call, from, argument, value }`: the argument of index `argument` (0 for the first) is `value`, a string, a number or a boolean. Another literal, or no argument, is no use.
- `{ service }`: the code can reach that service.
- `{ method, option }`: a call of a method of that name, on any object, sets the key `option`. `value`, `argument` and `topLevel` are those of a `call` rule. The method taken from its object counts too: read for its value, or destructured. So does `x[name](…)` with a name the build cannot read. A read that only tests or computes (`if (x.shake)`, `x.shake * 2`) does not count. A `for` test, a `switch` value and a read beside `&&`, `||` or `??` still count. The object is not proven: every object with that method counts, so give this rule to a method with a rare name. It prints no build note without `engine.debug: true` and never fails a build: under `false` it warns. For `x[name](…)` it does not warn: `engine.debug: true` lists it. A method taken without a call, under a name the build cannot read (`const f = camera[name]`), is not seen. A call built from data (`Reflect.apply`) is not seen: `features.<name>: true` keeps the feature.

Each rule also takes `what`, the words of the build message. What the build cannot read turns the feature on, to stay safe.

In the example above, `defineSound("stream", url)` turns `audioStream` on. `defineSound("clip", url)` does not. `defineSound(kind, url)` does, since the build cannot read `kind`.

## `@gwenjs/kit/plugin`

Plugin authoring utilities and schema type re-exports.

**Exports:** `definePlugin`, `createExtensionRegistry`, `isExtensionApiCompatible`, `satisfiesPluginContract`, `optionalService`, `watchService`, `GwenPluginFactory`, `GwenPluginDeclaration`, `GwenPluginOptionsInput`, `GwenPluginSetupEngine`, `GwenPluginDefinition`, `GwenDeclaredPlugin`, `GwenPluginProvidedKeys`, `ExtensionRegistry` (types), plus schema re-exports: `GwenPlugin`, `GwenProvides`, `GwenRuntimeHooks`, `EntityId`, `ComponentType`, `PluginErrorContext`, `createEntityId`, `unpackEntityId`.

**Usage:**
```ts check
import { createExtensionRegistry, definePlugin, isExtensionApiCompatible, satisfiesPluginContract } from '@gwenjs/kit/plugin'
import type { ExtensionRegistry, GwenPlugin } from '@gwenjs/kit/plugin'
import type { GwenEngineBase } from '@gwenjs/schema'
```

### definePlugin(declaration?, factory)

**Signature:**
```ts check
import type {
  GwenDeclaredPlugin,
  GwenPluginDeclaration,
  GwenPluginDefinition,
  GwenPluginFactory,
  GwenPluginOptionsInput,
} from '@gwenjs/kit/plugin'
import type { GwenExtensionApi, GwenPluginServiceKey } from '@gwenjs/schema'

// 1. No services, no options
declare function definePlugin<TPlugin extends GwenPluginDefinition<never>>(
  factory: () => TPlugin
): GwenPluginFactory<void, TPlugin & GwenDeclaredPlugin<never>>

// 3. Options, with or without services (`provides` may be `[]`)
declare function definePlugin<O extends object, const K extends GwenPluginServiceKey, TPlugin extends GwenPluginDefinition<K>>(
  declaration: GwenPluginDeclaration<O, K>,
  factory: (options: Readonly<O>) => TPlugin
): GwenPluginFactory<GwenPluginOptionsInput<O>, TPlugin & GwenDeclaredPlugin<K>>

// 2. Services, no options
declare function definePlugin<const K extends GwenPluginServiceKey, TPlugin extends GwenPluginDefinition<K>>(
  declaration: { readonly provides: readonly K[]; readonly extensionApi?: GwenExtensionApi },
  factory: () => TPlugin
): GwenPluginFactory<void, TPlugin & GwenDeclaredPlugin<K>>
```

**Description.** Creates a reusable plugin factory. The optional first argument declares the service keys the plugin provides, its options (`defaults`, optional `validate`), and an optional `extensionApi`. The factory function receives the frozen resolved options, which are `defaults` merged one level deep with the caller's argument, and returns a plugin definition. `definePlugin` writes `provides` and `validateOptions` onto it, and `extensionApi` when the declaration has one. The only keys in the factory return are `name`, `setup(engine)`, `teardown`, `onError`, `requires` and `hot`. Any other key is a type error, and `engine.use()` rejects a frame callback such as `onUpdate` with `CORE:PLUGIN_INVALID_SHAPE`. Register frame work with `engine.hooks.hook` inside `setup`. A `setup()` error is not wrapped: it is published as `CORE:PLUGIN_SETUP_ERROR`, then `engine.use()` rejects with the original error.

### createExtensionRegistry({ name })

**Signature:**
```ts check
import type { ExtensionRegistry } from '@gwenjs/kit/plugin'

declare function createExtensionRegistry<T>(opts: { readonly name: string }): ExtensionRegistry<T>
```

**Description.** Returns a registry of extension contributions. It reads no ambient context, so a base creates one inside `setup` for each engine. `register(owner, item)` returns an idempotent disposer. `forEach` and `invokeEach` walk the items that were registered when the pass started, in that order. A dispose during the pass skips an item not yet visited. `invokeEach(errors, failureCode, fn)` never rethrows: a throwing item emits one `error` event on `errors` and that registration is disposed.

### isExtensionApiCompatible(required, actual)

**Signature:**
```ts check
import type { GwenExtensionApi } from '@gwenjs/schema'

declare function isExtensionApiCompatible(required: GwenExtensionApi, actual: GwenExtensionApi | undefined): boolean
```

**Description.** Pure. True when `actual` is defined, `actual.major === required.major`, and `actual.minor >= required.minor`. This is the check `engine.use` runs for an object entry of `requires.plugins`.

**Example:**
```ts check
import { definePlugin } from '@gwenjs/kit/plugin'

declare module '@gwenjs/schema' {
  interface GwenProvides {
    input: { isKeyDown: (k: string) => boolean }
  }
}

export const InputPlugin = definePlugin(
  { provides: ['input'], options: { defaults: { deadzone: 0.1 } } },
  (opts) => ({
    name: 'input',
    setup(engine) {
      const keys = new Set<string>()
      engine.hooks.hook('engine:init', () => {
        window.addEventListener('keydown', (e) => keys.add(e.key))
        window.addEventListener('keyup', (e) => keys.delete(e.key))
      })
      engine.provide('input', { isKeyDown: (k: string) => keys.has(k) })
    },
  }),
)
```

## `@gwenjs/kit/module`

Build-time module authoring.

**Exports:** `defineGwenModule`, `validateGwenModule`, `GwenModuleDefinitionError`, `GwenModule` (type), `GwenModuleDefinition` (type), `GwenKit` (type), `GwenBuildHooks` (type), `GwenBaseConfig` (type), `GwenConstantCall` (type), `GwenConstantReport` (type)

**Usage:**
```ts check
import { defineGwenModule } from '@gwenjs/kit/module'
import type { GwenKit, GwenModule } from '@gwenjs/kit/module'
```

### defineGwenModule(definition)

**Signature:**
```ts check
import { defineGwenModule as engineDefineGwenModule } from '@gwenjs/kit/module'
import type { GwenBroughtModules, GwenModuleDefinition, GwenModuleFactory } from '@gwenjs/kit/module'

type Listed = { readonly 'gwen:no-slot'?: never }
declare function defineGwenModule<Options extends object & { modules?: never } = Record<string, never>, Brings extends GwenBroughtModules = never>(
  definition: Omit<GwenModuleDefinition<Options>, 'modules'> & { modules?(options: Options): Brings | Promise<Brings> | Listed | Promise<Listed> }
): GwenModuleFactory<Options, Brings>

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
export const signature: Equal<typeof defineGwenModule, typeof engineDefineGwenModule> = true
```

**Description.** Defines a GWEN module for build-time configuration. A module registers plugins, auto-imports, and Vite extensions. It is referenced by name in `gwen.config.ts`. It returns a `GwenModuleFactory<Options>` (exported from `@gwenjs/kit/module`): the module with its `meta`, `defaults` and `setup`, which is also a function. Call it with partial options to make an entry of `modules`, or list it bare.

**Parameters:**
| Param | Type | Description |
|---|---|---|
| `definition.meta.name` | `string` | Module identifier (e.g. `'@my-scope/input'`) |
| `definition.meta.configKey` | `string` | Key used in `gwen.config.ts` (optional) |
| `definition.meta.coreBuild` | `{ id: string }` | Core build the module needs, e.g. `{ id: 'physics2d' }` (optional; absent means the build with no physics) |
| `definition.defaults` | `DeepPartial<Options>` | Default option values (optional) |
| `definition.setup` | `(options, gwen) => void` | Build-time setup function |
| `definition.modules` | `(options) => GwenBroughtModules` | Modules it brings, by slot name (optional) |

**Validation.** `defineGwenModule()` checks the definition and throws `GwenModuleDefinitionError` (`KIT:MODULE_INVALID`). `fields` lists every failing path: `meta` (missing object), `meta.name` (missing, empty, or padded; `:` is allowed), `meta.configKey` and `meta.version` (not strings when present), `meta.coreBuild.id` (`meta.coreBuild` is not an object with a non-empty string `id`, when present), `defaults` (not a plain object), `setup` (not a function), `validate` (not a function when present). `meta.name` is required. This is a breaking change from earlier versions, where a name-less definition loaded. `modules` (not a function) and `defaults.modules` (reserved key) are refused too.

**Example:**
```ts check
import { defineGwenModule } from '@gwenjs/kit/module'

export default defineGwenModule<{ volume?: number }>({
  meta: {
    name: '@my-scope/audio',
    configKey: 'audio',
  },
  defaults: { volume: 0.8 },
  setup(options, gwen) {
    gwen.addPlugin({ src: "@my-scope/audio", export: "AudioPlugin", options })
    gwen.addAutoImports([
      { name: 'useAudio', from: '@my-scope/audio' },
    ])
  },
})
```

### Types

#### GwenModuleDefinition

```ts check
import type { DeepPartial } from '@gwenjs/kit'
import type { GwenBroughtModules, GwenKit, GwenModuleDefinition as EngineDefinition } from '@gwenjs/kit/module'
import type { GwenConfigIssue, GwenModuleFeature } from '@gwenjs/schema'

interface GwenModuleDefinition<Options extends object = Record<string, never>> {
  meta: {
    name: string
    configKey?: string
    version?: string
    coreBuild?: { id: string }
  }
  defaults?: DeepPartial<Options>
  implements?: import('@gwenjs/schema').GwenImplements
  constantCalls?: readonly import('@gwenjs/schema').GwenConstantCall[]
  definers?: readonly import('@gwenjs/schema').GwenDefiner[]
  features?: readonly GwenModuleFeature[] | ((options: Options) => readonly GwenModuleFeature[])
  setup(options: Options, gwen: GwenKit): void | Promise<void>
  validate?(options: Options): readonly GwenConfigIssue[]
  modules?(options: Options): GwenBroughtModules | Promise<GwenBroughtModules>
}

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
interface Options { mixer: { volume: number; muted: boolean } }
export const definition: Equal<GwenModuleDefinition<Options>, EngineDefinition<Options>> = true
```

`constantCalls` lists the calls of the module that take constant data, see [`GwenConstantCall`](./schema#constant-calls). It is data, read without running `setup`. A wrong entry, or a name used twice, is an `APP:CONFIG_INVALID` issue with its path, for example `<module>.constantCalls.0.argument`. `GwenApp.constantCalls` lists the rules. `@gwenjs/vite` runs `check` while the game builds: see [Constant Calls](../kit/constant-calls).

`definers` lists the functions of the module's package that make what a function of GWEN makes, see [`GwenDefiner`](./schema#definers): `gwen()` gives `definers` to the build.

#### GwenKit

The build-time API passed to `setup()`:

| Method | Purpose |
|--------|---------|
| `addPlugin(declaration)` | Declare a runtime plugin: { src, export?, name?, options?, optionsFrom?, requires?, provides?, devOnly? } |
| `addAutoImports(imports)` | Declare auto-imported utilities |
| `addVitePlugin(plugin)` | Add a Vite plugin to the build |
| `addSourceTransform(transform)` | Register a build transform named `<namespace>:<transform>` |
| `extendViteConfig(fn)` | Extend Vite configuration |
| `hook(event, fn)` | Subscribe to a build-time event |
| `options` | Access resolved config options |

`optionsFrom` replaces `options` when the plugin options live in `gwen.config`. A string is a top-level key: the generated entry passes `gwenConfig[key] ?? {}` to the factory at run time. A map `{ field: key }` passes `{ field: gwenConfig[key] }`; a field whose key has no value stays `undefined`. Do not set `options` and `optionsFrom` together: `kit.addPlugin()` throws `APP:PLUGIN_NOT_DECLARATIVE`, as it does for an empty string, an empty map or a non-string value.

#### GwenBuildHooks

Available build-time hook events:

| Event | When |
|---|---|
| `'build:before'` | Before the build starts |
| `'build:done'` | After the build completes |
| `'module:before'` | Before a module's setup runs |
| `'module:done'` | After a module's setup completes |

#### AutoImport

```ts check
import type { AutoImport as EngineAutoImport } from '@gwenjs/kit'

interface AutoImport {
  name: string   // Export name from the source module
  from: string   // npm package or path
  as?: string    // Override the name used in auto-import
}

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
export const autoImport: Equal<AutoImport, EngineAutoImport> = true
```
