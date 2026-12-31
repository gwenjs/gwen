# @gwenjs/kit

The official plugin and module authoring kit for GWEN. Provides `definePlugin`, `defineGwenModule`, and the plugin lifecycle types used by every first-party and third-party GWEN extension.

## Installation

```bash
npm install @gwenjs/kit
```

## definePlugin

`definePlugin` creates a self-contained, reusable game system. A plugin has a `name`, a `setup(engine)`, and an optional `teardown`. Register frame work with `engine.hooks.hook` inside `setup`. The first argument declares the service keys the plugin provides and the options it accepts. `engine.provide` in an unannotated `setup` accepts only the declared keys at compile time, and the factory receives the frozen options with the declared defaults filled in.

```typescript
import { definePlugin } from "@gwenjs/kit/plugin";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    "my-plugin": { add(amount: number): void };
  }
}

export const MyPlugin = definePlugin(
  { provides: ["my-plugin"], options: { defaults: { debug: false } } },
  (config) => {
    let score = 0;

    return {
      name: "my-plugin",

      setup(engine) {
        engine.provide("my-plugin", {
          add(amount: number) {
            score += amount;
          },
        });
        engine.hooks.hook("engine:update", () => {
          if (config.debug) score += 1;
        });
      },

      teardown() {
        score = 0;
      },
    };
  },
);
```

A plugin with no services and no options passes only the factory: `definePlugin(() => ({ name, setup }))`. A plugin with services and no options passes `{ provides: [...] }` first.

## defineGwenModule

`defineGwenModule` declares a build-time module. It needs a non-empty `meta.name` and a `setup` function, and throws `KIT:MODULE_INVALID` otherwise.

```typescript
import { defineGwenModule } from "@gwenjs/kit/module";

export default defineGwenModule({
  meta: { name: "my-module", configKey: "myModule" },
  setup(options, gwen) {
    gwen.addPlugin({ src: "./my-plugin", export: "MyPlugin", options });
  },
});
```

A module can bring other modules: `modules(options)` returns them by slot name. A game then writes its changes in the key `modules` of the call, and `optionalModule(load, { package })` marks a slot the game can turn off with `false`. `package` is the package `load` imports: when the game does not have it, the build says so and gives the line that turns the slot off.

```typescript
export default defineGwenModule({
  meta: { name: "@me/platformer" },
  modules: () => ({
    input: optionalModule(async () => (await import("@gwenjs/input/module")).default(), {
      package: "@gwenjs/input",
    }),
  }),
  setup() {},
});
// gwen.config.ts: modules: [platformer({ modules: { input: false } })]
```

The brought modules run before yours. The game wins over your module, which wins over the defaults. `false` removes the module for your module only.

## Plugin lifecycle

| Piece                                    | When                                   | Typical use                          |
| ---------------------------------------- | -------------------------------------- | ------------------------------------ |
| `setup(engine)`                          | Once, when the plugin is registered    | Register services and hook listeners |
| `engine.hooks.hook("engine:update", fn)` | Every frame, registered inside `setup` | Sync physics, update state machines  |
| `teardown()`                             | `engine.unuse` or `engine.stop`        | Free resources, cancel subscriptions |
| `requires`                               | Checked by `engine.use` before `setup` | Plugins and services it needs        |
| `onError(error, context)`                | A throw in `setup`, `teardown`, a hook | Handle it with `context.recover()`   |

## Accessing plugin services from actors

Register a service in `setup` with `engine.provide`. Actors read it with `useService`. A typed key augments `GwenProvides`:

```typescript
declare module "@gwenjs/schema" {
  interface GwenProvides {
    "my-plugin": { add(amount: number): void };
  }
}
```

```typescript
import { onUpdate, useService } from "@gwenjs/core/system";

const PlayerActor = defineActor(PlayerPrefab, () => {
  const score = useService("my-plugin");

  onUpdate(() => {
    score.add(1);
  });
});
```

## Observability

`useLogger`, `useErrorReporter` and `usePerfMark` come from `@gwenjs/kit`. They read the scope of the running plugin `setup`, so call them before its first `await`. Outside a scope they throw `CORE:OUTSIDE_ENGINE_CONTEXT`. `useErrorReporter().report(code, message, cause?)` throws a `GwenError` and logs nothing.

## Errors

A `setup` throw reaches the error bus as `CORE:PLUGIN_SETUP_ERROR`, then `engine.use` rejects with the original error. A `teardown` or hook throw is `CORE:PLUGIN_RUNTIME_ERROR`. A missing `requires` entry rejects with `CORE:PLUGIN_DEPENDENCY_MISSING`.

## See also

- `@gwenjs/core` — Engine, ECS, WASM bridge
- `@gwenjs/schema` — App configuration schema
- `@gwenjs/app` — Application runtime

## Public exports

### `.`

<!-- readme-exports:start . generated by node scripts/readme-exports.mjs --write from public-api.snap.json. Do not edit. -->

Values: `GWEN_CONTEXT_BOUNDARIES`, `GwenContextError`, `GwenContextErrorCodes`, `GwenModuleDefinitionError`, `KitErrorCodes`, `_engineSlot`, `_setCurrentScope`, `featureDisabled`, `getCurrentScope`, `tryUseEngine`, `uncheckedAt`, `useErrorReporter`, `useLogger`, `usePerfMark`

Types: `AutoImport`, `DeepPartial`, `EngineSlot`, `GwenContextBoundary`, `GwenContextErrorCode`, `VitePlugin`, `ViteUserConfig`

<!-- readme-exports:end -->

`tryUseEngine` returns the engine `useEngine()` returns, or `undefined` where `useEngine()` would throw `CORE:OUTSIDE_ENGINE_CONTEXT`, and never throws.

### `./plugin`

<!-- readme-exports:start ./plugin generated by node scripts/readme-exports.mjs --write from public-api.snap.json. Do not edit. -->

Values: `createEntityId`, `createExtensionRegistry`, `definePlugin`, `isExtensionApiCompatible`, `optionalService`, `satisfiesPluginContract`, `unpackEntityId`, `watchService`

Types: `ComponentType`, `EntityId`, `ExtensionRegistry`, `GwenDeclaredPlugin`, `GwenPlugin`, `GwenPluginDeclaration`, `GwenPluginDefinition`, `GwenPluginFactory`, `GwenPluginOptionsInput`, `GwenPluginProvidedKeys`, `GwenPluginSetupEngine`, `GwenProvides`, `GwenRuntimeHooks`, `PluginErrorContext`

<!-- readme-exports:end -->

`createExtensionRegistry({ name })` builds a per-engine list of extension contributions. `register` returns an idempotent disposer. `invokeEach` catches a throwing item, emits one error, disposes that item, and continues. `isExtensionApiCompatible(required, actual)` is true when `actual` is defined, the majors are equal, and `actual.minor >= required.minor`.

### `./module`

<!-- readme-exports:start ./module generated by node scripts/readme-exports.mjs --write from public-api.snap.json. Do not edit. -->

Values: `GwenModuleDefinitionError`, `defineGwenModule`, `isGwenModuleBare`, `isGwenModuleCall`, `moduleValueName`, `optionalModule`, `validateGwenModule`

Types: `AnyGwenModule`, `GwenAstArgument`, `GwenAstNode`, `GwenBaseConfig`, `GwenBroughtModules`, `GwenBuildHooks`, `GwenCallSite`, `GwenConstantCall`, `GwenConstantReport`, `GwenDefiner`, `GwenErrorCodeString`, `GwenImportBinding`, `GwenKit`, `GwenModule`, `GwenModuleBare`, `GwenModuleCall`, `GwenModuleDefinition`, `GwenModuleFactory`, `GwenOptionalSlot`, `GwenSlotOverrides`, `GwenSourceRange`, `GwenSourceTransform`, `GwenTransformContext`, `GwenTransformEdit`, `PluginDeclaration`

<!-- readme-exports:end -->

`defineGwenModule` and `validateGwenModule` throw `GwenModuleDefinitionError` (`KIT:MODULE_INVALID`, `fields` lists every invalid path).
