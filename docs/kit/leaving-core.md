---
title: Moving a Plugin Off the Core
description: How a plugin stops importing the code of @gwenjs/core, and what stays allowed in its tests.
---

# Moving a Plugin Off the Core

A plugin that imports `@gwenjs/core` is tied to the code of the engine. This page shows how a plugin moves its imports to `@gwenjs/schema` and to the `#gwen/<x>` engine entries, and what its tests keep.

## Why {#why}

A plugin needs the engine in two ways: the names of its contracts (types, error classes, entity ids) and the functions it calls at run time (`useEngine`, `defineSystem`, `onCleanup`). The contracts live in `@gwenjs/schema`, a package with no engine code. The functions come from engine entries: ids of the form `#gwen/<x>` that the build resolves to a core module.

The core removes no name for this move. Every name a plugin still imports stays exported by `@gwenjs/core`, from the same subpath, until that plugin has moved. Move the imports at your own pace, one file at a time.

## Replacements {#replacements}

There are three replacements. Pick the first that fits.

1. **A type or an error class that `@gwenjs/schema` exports** comes from `@gwenjs/schema`. This covers `EntityId`, `createEntityId`, `unpackEntityId`, `CoreErrorCodes`, `Types`, `GwenPlugin`, `GwenPluginNotFoundError` and `IGwenLogger`. A type imported as `GwenLogger` becomes `IGwenLogger`.
2. **A function, or a type that only core exports**, comes from the entry of its subpath. The table gives the six entries.
3. **A test keeps `@gwenjs/core/testing` and `@gwenjs/core/node`.** Every other core import of a test moves to an entry or to the schema. See [Tests](#tests).

| Entry | Resolves to |
|-------|-------------|
| `#gwen/core` | `@gwenjs/core` |
| `#gwen/bridge` | `@gwenjs/core/bridge` |
| `#gwen/system` | `@gwenjs/core/system` |
| `#gwen/actor` | `@gwenjs/core/actor` |
| `#gwen/scene` | `@gwenjs/core/scene` |
| `#gwen/tween` | `@gwenjs/core/tween` |

An import keeps its name and changes its specifier:

```ts check
import type { EntityId, IGwenLogger } from "@gwenjs/schema";
import { CoreErrorCodes, unpackEntityId } from "@gwenjs/schema";
import { onCleanup, useEngine } from "#gwen/core";
import type { GwenEngine } from "#gwen/core";
import { defineSystem } from "#gwen/system";

export const parts = [CoreErrorCodes, unpackEntityId, onCleanup, useEngine, defineSystem];
export type Parts = { id: EntityId; engine: GwenEngine; log: IGwenLogger };
```

An id that is not in the table is not an entry. `#gwen/internal` does not resolve, and the docs check fails on a snippet that imports it.

The GWEN build plugin resolves the entries in an app. A build of the plugin library has no GWEN plugin, so it rejects `#gwen/system` and names the id. Give that build the alias list that `@gwenjs/vite` exports: `engineEntryAliases()` returns one `resolve.alias` row per entry, and the built file then imports `@gwenjs/core/system`.

## Editor types {#editor-types}

The editor needs the module declarations of the six entries. `@gwenjs/vite/virtual` holds them, next to the `virtual:gwen/*` ones. List it in the `types` of `tsconfig.json`:

```json
{
  "compilerOptions": {
    "types": ["@gwenjs/vite/virtual"]
  }
}
```

Each entry then exports what its core module exports, with the same types.

## Manifest {#manifest}

The manifest of the plugin says three things about the core:

- `@gwenjs/core` stays a peer, on `CORE_RANGE` (`^1.0.0-alpha.0`).
- `@gwenjs/core` is also a `devDependencies` entry, pinned to an exact version.
- `@gwenjs/core` is not in `dependencies`, and the manifest has no `imports` field. The `#gwen/<x>` ids are not Node package imports: the GWEN build plugin or the alias list resolves them.

```json
{
  "peerDependencies": {
    "@gwenjs/core": "^1.0.0-alpha.0"
  },
  "devDependencies": {
    "@gwenjs/core": "1.0.0-integration.20261201082923.gd69acf0"
  }
}
```

## Conformance {#conformance}

Run the static checks of the plugin repository:

```sh
pnpm exec gwen-conformance check
```

The `imports` check reads `#gwen/<x>` as an import of its target. The core peer is still in use when `src` imports only entries and the schema: no `PEER_UNUSED`, no `IMPORT_UNDECLARED`. [Plugin Conformance](/kit/plugin-conformance#imports) lists the entries a `src` file may import.

## Tests {#tests}

A test file may import `@gwenjs/core/testing` and `@gwenjs/core/node`. They are the two test-only entries of the core, and they stay as they are:

```ts check
import { createEngine } from "@gwenjs/core/node";
import { createRealEngine } from "@gwenjs/core/testing";

export const openers = [createEngine, createRealEngine];
```

A plugin package that sits in `node_modules` and imports `#gwen/system` in its built file needs more than the alias list. Vitest hands such a package to Node, and Node rejects the id with `Package import specifier "#gwen/system" is not defined`. List the package in `server.deps.inline`, so Vite loads it and the aliases apply:

```ts check
// vitest.config.ts
import { defineConfig } from "vitest/config";
import { engineEntryAliases } from "@gwenjs/vite";

export default defineConfig({
  resolve: { alias: engineEntryAliases() },
  test: { server: { deps: { inline: ["@gwenjs/renderer-core"] } } },
});
```

Add each dependency whose built file imports an engine entry. `@gwenjs/renderer-core` is one.
