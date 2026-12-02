---
title: Extending a Plugin
description: How a plugin offers extension points, how another plugin extends it, and what the engine checks when it installs the extension.
---

# Extending a Plugin

A plugin can be built on top of another plugin. The plugin that is built on is the base. The plugin that builds on it is the extension. This page shows the base side, the extension side, a complete example that runs on a real engine, and the errors you can get.

The rule that official plugins follow is rule 7 of [CONTRIBUTING.md](https://github.com/gwenjs/gwen/blob/v1-alpha/CONTRIBUTING.md). An official plugin is never an extension of a plugin of another package: it uses `requires.services` and `requires.optional` instead. See [Composing Plugins](/kit/composing).

## The base {#base}

A base is a plugin package that exports `./extension`. That entry is its extension surface. Nothing else of the base is an extension point. The package declares:

```json
{
  "exports": {
    ".": { "types": "./dist/index.d.ts", "import": "./dist/index.js" },
    "./module": { "types": "./dist/module.d.ts", "import": "./dist/module.js" },
    "./extension": { "types": "./dist/extension.d.ts", "import": "./dist/extension.js" }
  },
  "gwen": { "type": "plugin", "hookNamespace": "score" }
}
```

`hookNamespace` is required for a base. Keep `./extension` free of imports from `./internal`, and make its declaration file reach the augmentation, so that a program that imports only `./extension` sees the registry entry, the service key and the hooks.

| Extension point | The base declares | An extension uses it |
|---|---|---|
| Version | `extensionApi: { major, minor }` on `definePlugin`, exported as a constant | a literal in `requires.plugins` |
| Plugin name | a `GwenPluginRegistry` entry with `extensionApi` | the `name` of the requirement |
| Service | `provides: ['<ns>:extension']`, a type that extends `GwenExtensionService` | `engine.inject('<ns>:extension')` |
| Hooks | `defineHooks` in `./extension` and a `GwenRuntimeHooks` augmentation | `engine.hooks.hook` in `setup` |
| Registries | `createExtensionRegistry` per engine, exposed on the service | `register(owner, item)` and `onCleanup` |
| Types and components | `export type` and `defineComponent` values from `./extension` | `import type`, queries |

Options are not an extension point. An extension has its own options and never augments the options of the base.

The extension API is the version of that surface, not the version of the package. Raise `major` on any incompatible change of `./extension`, and `minor` on an additive one. Raise the package version the same way. [Writing a Custom Plugin](/kit/custom-plugin) shows `definePlugin` with `extensionApi` and `createExtensionRegistry`.

## The extension {#extension}

An extension is a package of its own. It lists the base in `gwen.extends`, declares it as a peer with a semver range, and pins the tested version in `devDependencies`:

```json
{
  "peerDependencies": { "score": "^1.0.0" },
  "devDependencies": { "score": "1.0.0" },
  "gwen": { "type": "plugin", "hookNamespace": "score-bonus", "extends": ["score"] }
}
```

The base never goes in `dependencies`. The extension imports only `score/extension`: never the root, `./module`, `./internal`, `./testing`, `dist/` or `src/`. It emits only hooks of its own namespace and provides only its own service keys.

In `requires.plugins` it names the base with an object entry. Write the numbers as literals, not as an imported constant. The base is a peer, so an imported constant would always match the installed base. A literal is baked into the build of the extension, and that is what the engine compares. The registry entry of the base types the literal `major`.

An extension can be a base too, under the same rules.

## A complete example {#example}

The block defines a base `score` and an extension `score-bonus`, then installs them on the real engine. It checks the absent base, the compatible install, an extension built for a newer minor, the refusal to remove the base, and the removal of the extension.

```ts run
import assert from "node:assert/strict";
import { onCleanup } from "@gwenjs/core";
import { createExtensionRegistry, definePlugin } from "@gwenjs/kit/plugin";
import type { ExtensionRegistry } from "@gwenjs/kit/plugin";
import type { GwenExtensionService } from "@gwenjs/schema";

interface ScoreRule {
  readonly id: string;
  readonly points: number;
}

interface ScoreExtension extends GwenExtensionService {
  readonly rules: ExtensionRegistry<ScoreRule>;
  total(): number;
}

declare module "@gwenjs/schema" {
  interface GwenProvides {
    "score:extension": ScoreExtension;
  }
  interface GwenPluginRegistry {
    score: { readonly extensionApi: { readonly major: 1; readonly minor: 0 } };
  }
}

const SCORE_EXTENSION_API = { major: 1, minor: 0 } as const;

const Score = definePlugin(
  { provides: ["score:extension"], extensionApi: SCORE_EXTENSION_API },
  () => ({
    name: "score",
    setup(engine) {
      const rules = createExtensionRegistry<ScoreRule>({ name: "score.rules" });
      engine.provide("score:extension", {
        extensionApi: SCORE_EXTENSION_API,
        get registrations() {
          return rules.size;
        },
        rules,
        total() {
          let sum = 0;
          rules.forEach((rule) => {
            sum += rule.points;
          });
          return sum;
        },
      });
    },
  }),
);

const ScoreBonus = definePlugin(() => ({
  name: "score-bonus",
  requires: { plugins: [{ name: "score", extensionApi: { major: 1, minor: 0 } }] },
  setup(engine) {
    const score = engine.inject("score:extension");
    onCleanup(score.rules.register("score-bonus", { id: "bonus", points: 10 }));
  },
}));

await assert.rejects(engine.use(ScoreBonus()), { code: "CORE:PLUGIN_DEPENDENCY_MISSING" });

await engine.use(Score());
await engine.use(ScoreBonus());
const score = engine.inject("score:extension");
assert.equal(score.total(), 10);
assert.equal(score.registrations, 1);

await assert.rejects(engine.unuse("score"), { code: "CORE:PLUGIN_IN_USE", dependents: ["score-bonus"] });

const ScoreNewer = definePlugin(() => ({
  name: "score-newer",
  requires: { plugins: [{ name: "score", extensionApi: { major: 1, minor: 1 } }] },
  setup() {},
}));
await assert.rejects(engine.use(ScoreNewer()), { code: "CORE:PLUGIN_EXTENSION_API_MISMATCH" });

await engine.unuse("score-bonus");
assert.equal(score.registrations, 0);
await engine.unuse("score");
```

`engine.use` checks the requirements before `setup` runs. A rejected install leaves nothing behind: no `setup`, no hook, no service, nothing on `engine.errors`.

## What the engine checks {#checks}

1. A base that is not installed rejects [`CORE:PLUGIN_DEPENDENCY_MISSING`](/api/errors#core-plugin-dependency-missing) with `{ kind: "plugin", name }` in `missing`.
2. An object entry is compatible when the base declares an `extensionApi` with the same `major` and a `minor` greater than or equal to the one required. Otherwise `engine.use` rejects [`CORE:PLUGIN_EXTENSION_API_MISMATCH`](/api/errors#core-plugin-extension-api-mismatch). `mismatches` lists each base with the required and the actual version, and `actual` is `null` when the base declares none. A string entry checks no version.
3. `engine.unuse(base)` while an extension is installed rejects [`CORE:PLUGIN_IN_USE`](/api/errors#core-plugin-in-use) with the extensions in `dependents`. Removing the extension leaves the base running.
4. `engine.stop()` tears an extension down before its base, so an extension of an extension goes first.

At build time, the build reads the data of `kit.addPlugin` and loads no plugin code. The declaration of the base carries a `name` equal to the plugin name. The declaration of the extension carries `requires.plugins`, equal to those of the plugin. With both, a module that lists an extension before its base fails with [`APP:PLUGIN_REQUIREMENT_ORDER`](/api/errors#app-plugin-requirement-order), and one that lists it without its base fails with [`APP:PLUGIN_REQUIREMENT_MISSING`](/api/errors#app-plugin-requirement-missing). Without them the build checks nothing: an extension declaration with no `requires.plugins` gets no error, and a base declaration with no `name` satisfies nothing. The build does not check the extension API: `engine.use` does. See [Requirements of a declaration](/kit/custom-module#requirements-of-a-declaration) in [Writing a Custom Module](/kit/custom-module).

In development, swapping a base reinstalls the extensions that name it. See "Hot reload in dev" in [Writing a Custom Plugin](/kit/custom-plugin).

## Check an extension {#conformance}

`gwen-conformance` accepts a correct extension. It reports a deep import, an internal import, an import of the root of the base in `src`, a base missing from `peerDependencies` or without a range, and an official plugin that lists a base in `gwen.extends`. The runtime rows install the base first and prove the removal. See [Extensions](/kit/plugin-conformance#extensions).

## A real extension {#real}

`@gwenjs/renderer-html` is a base. Its guide [Extending renderer-html](https://gwenjs.github.io/renderer-html/guide/extending) lists its extension points and shows `gwen-html-fx`, an extension that a test of that repository compiles and runs.
