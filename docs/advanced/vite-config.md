---
title: Extending Vite
description: How to extend GWEN's Vite configuration without a vite.config.ts file.
---

# Extending Vite

GWEN manages your Vite configuration internally via `@gwenjs/vite`. You don't need a `vite.config.ts` file. Instead, extend Vite through `gwen.config.ts`.

## Global CSS

Use the `globalCss` field to inject CSS files into every page. Paths are **relative to the project root** (where `gwen.config.ts` lives):

```typescript
// gwen.config.ts
import { defineConfig } from '@gwenjs/app'

export default defineConfig({
  globalCss: ['./src/styles/reset.css', './src/styles/global.css'],
})
```

These files are injected as static `import` statements in the virtual entry module, so Vite processes them through its normal CSS pipeline (including PostCSS, CSS Modules, etc.).

## The optimizer {#optimizer}

The `optimizer` key of `gwen.config.ts` says what the build and the dev server hoist. It is on by default.

```ts check
// gwen.config.ts
import { defineConfig } from '@gwenjs/app'

export default defineConfig({
  optimizer: false,
})
```

| Value | What `vite build` and `vite dev` do |
|---|---|
| not set, `true`, `{}` | Hoist the array of `useQuery([A, B])` to a module constant (`_gwen_q`). Read each `chunk.get(Def)` of a chunk row loop once, before the loop (`_gwen_c`). |
| `{ debug: true }` | The same, and log each chunk row loop left as written. See [Skipped loops](/advanced/build-pipeline#skipped-loops). |
| `false` | Hoist nothing: the code of the game holds no `_gwen_q` and no `_gwen_c`. |

With `optimizer: false`, `// @gwen-no-optimize` has nothing left to keep as written. It still silences the [`VITE:HOT_PATH_LOOKUP`](/api/errors#vite-hot-path-lookup) warning. The other units of the [build pipeline](/advanced/build-pipeline), such as the names and the async context, run with every value.

The option `gwen({ optimizer })` of a `vite.config.ts` wins over this key, whole: the two are never merged. With no option, the key applies. With neither, the optimizer is on.

A saved change acts after the restart of the dev server. The browser does not get the key. A wrong value fails `APP:CONFIG_INVALID`.

## The Vite root {#vite-root}

`vite.root` names the folder of the page. A relative value is read from the current folder, as Vite reads it. It changes:

- where Vite reads `index.html` and `public`, and where a build writes `dist`;
- an address that starts with `/`: it starts from this folder.

It does not change the folder of the game, the one of `gwen.config.ts`. GWEN reads there `src/`, the local plugins and modules, `globalCss`, a relative `src` of a plugin and `dist/gwen-manifest.json`, and writes `.gwen` there. A game that kept its scenes in `web/src/scenes` moves them to `src/scenes`.

When `vite.root` is a folder of the game, such as `web`, the dev server also watches `gwen.config.ts`, `src` and the local plugins and modules folders. A plugins or modules folder out of `src` must be there when the server starts. The dev server serves the folder of the game beside Vite's default. A `server.fs.allow` you write stays as written: add the folder of the game to it. A Vite root out of the folder of the game is not supported.

## Vite plugins

Put a Vite plugin in `vite.plugins`. It runs in `gwen build` and in `gwen dev`, as if written after `gwen()` in a `vite.config.ts`. A change of `gwen.config.ts` restarts the dev server with the new plugins.

```ts check
// gwen.config.ts
import { defineConfig } from '@gwenjs/app'

export default defineConfig({
  vite: {
    plugins: [
      {
        name: 'game-title',
        transformIndexHtml: (html: string) => html.replace('%TITLE%', 'My game'),
      },
    ],
  },
})
```

The list takes what Vite takes: a plugin, `false`, a nested list and a promise.

### Order

1. The plugins of GWEN.
2. The plugins of the modules: those of `addVitePlugin()`, then those of `extendViteConfig()`.
3. The plugins of the game, in `vite.plugins`.

Vite then sorts the whole list by `enforce`: `'pre'`, then no value, then `'post'`. So a game plugin with `enforce: 'pre'` runs before a module plugin without `enforce`. `apply: 'serve'` and `apply: 'build'` keep a plugin to one command.

A module `setup` can run several times in one command, and each run makes new plugins. Only the plugins of the last run are used. Make no side effect in `setup`: put it in a hook of the plugin.

Vite reads its plugin list before it gives its `root`. GWEN reads that list from the current folder. With a `vite.config.ts` run from another folder, name the game folder: `gwen({ root })` (see [`@gwenjs/vite`](/api/vite#gwen-options)). Without it, a plugin of the game or of a module that Vite would run is left out: the build and the dev server fail with `VITE:PROJECT_ROOT_MISMATCH`, and `vite preview` warns.

## From a Module

If you're authoring a [GWEN module](/kit/custom-module), use `gwen.extendViteConfig()` and `gwen.addVitePlugin()`:

```typescript
import { defineGwenModule } from '@gwenjs/kit/module'

export default defineGwenModule({
  meta: { name: '@my-scope/gwen-assets' },
  setup(options, gwen) {
    gwen.extendViteConfig(config => ({
      resolve: {
        alias: { '~assets': './src/assets' },
      },
    }))

    gwen.addVitePlugin(myVitePlugin())
  },
})
```

Plugins added via `gwen.addVitePlugin()` are inserted **before** the user's `vite.plugins` array (see [Order](#order)).
