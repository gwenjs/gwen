---
title: Publish a Kit
description: Compile a kit with gwenLibrary(), check it, and ship it to a game.
---

# Publish a Kit

A game build never works on `node_modules`: a published package ships its code compiled. This page publishes `@publish-kit/drops`, a kit in one source file. What [Writing a Kit](/kit/writing-a-kit) says of a kit still holds.

## The config {#config}

`gwenLibrary()` is the only plugin. It needs `build.lib`, one entry for each subpath. The kit profile asks for a `./module` subpath, so there are two:

<<< @/../packages/integration/tests/fixtures/publish-kit/kit/vite.config.ts

Never publish a package with `gwen()` nor `gwenVitePlugin()`. They are the plugins of a game: they write `true` or `false` for `__GWEN_DEV__`, so the package would lose its dev checks, or keep them, in every game.

For what `gwenLibrary()` compiles, see [`gwenLibrary()`](/api/vite#gwen-library).

## The source {#source}

Write your imports: there is no auto-import. Write `/* @__PURE__ */` before each `define*` call of the top level: the kit profile refuses a `define*` call that a bundle keeps. For a dev check, read `__GWEN_DEV__` and do nothing more: do not declare it, `gwenLibrary()` writes the `typeof` guard.

::: code-group
<<< @/../packages/integration/tests/fixtures/publish-kit/kit/src/index.ts [src/index.ts]
<<< @/../packages/integration/tests/fixtures/publish-kit/kit/src/module.ts [src/module.ts]
:::

## The types {#types}

`tsc` writes the types beside the compiled files. `vite build` empties `dist`, so it runs first.

<<< @/../packages/integration/tests/fixtures/publish-kit/kit/tsconfig.json

The types can name `@gwenjs/schema` when your source does not: those of an exported component do. List it in `peerDependencies`, and use one of its types in your source: else the check reports an unused peer.

## The manifest {#manifest}

- `peerDependencies`: each GWEN package the kit imports, which the game brings. `devDependencies`: the tools of the build, with each `@gwenjs/*` at an exact version.
- `files`: what the tarball holds. `sideEffects: false`: a bundler may drop what is not imported. `exports`: each entry, with its `types` and its `import`.

<<< @/../packages/integration/tests/fixtures/publish-kit/kit/package.json

## Check it {#check}

Build, then run `pnpm exec gwen-conformance check --profile kit`, as in [Writing a Kit](/kit/writing-a-kit#check). It refuses a package built without `gwenLibrary()` (`CONFORMANCE:NOT_COMPILED`). Then `pnpm pack` makes the tarball: read its files before you publish it.

## What the game gets {#game}

The game lists the module of the kit:

<<< @/../packages/integration/tests/fixtures/publish-kit/game/gwen.config.ts

- Its actors and systems have the names of their variables, in the inspector too.
- An actor brings the actors it needs.
- An `await` in `onEnter` keeps the engine: `useActor()` works after it.
- The dev checks of the kit speak in a dev run, and are not in its production build.
- What it does not import is not in its bundle.
- The types of the kit: a wrong use does not compile.

## The warning in a game {#not-compiled}

A game build and `gwen dev` warn once for each installed package that is not compiled (`VITE:PACKAGE_NOT_COMPILED`). The game still builds. But it can lose a name in messages, the actors an actor needs, and a composable after `await`.

- **You make a game.** Update the package. If the warning stays, tell its author and send this page.
- **You make a kit.** Build it with `gwenLibrary()` ([the config](#config)), [check it](#check), then publish a new version.

Neither the `@gwenjs/*` packages nor a package linked from outside `node_modules` is checked.

## Versions {#versions}

The names that the compiled code imports from GWEN are the version of the build: there is no stamp. A kit built today imports only names that keep their shape until the next major. A new shape takes a new name.
