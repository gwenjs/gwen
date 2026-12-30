---
title: Writing a Kit
description: Build a small kit of coins, check it, and install it in a game that plays.
---

# Writing a Kit

A kit is a superset of plugins, with its own composables and helpers. It lets everyone use what they want, how they want. This page builds `coins-kit`, whose names take the prefix `coins:`.

## The kit {#kit}

The manifest says it is a kit (`gwen.type`) and gives its prefix (`hookNamespace`). A coin is a physics sensor, so `@gwenjs/physics2d` is a required peer. The root, `src/index.ts`, holds a plugin, its composables and the rule of a coin: it draws nothing, so it works with any renderer. A ready actor has its own entry, `src/coin.ts`, which draws with `#gwen/visual`: the kit names no renderer, and `src/visual.d.ts` gives the types. `src/module.ts` brings physics2d, and a renderer in an optional slot. The slot name `renderer` is public: renaming it breaks games. With a `tsconfig.json`, `pnpm run build` writes `dist`.

::: code-group
<<< @/../packages/integration/tests/fixtures/first-kit/kit/package.json [package.json]
<<< @/../packages/integration/tests/fixtures/first-kit/kit/src/index.ts [src/index.ts]
<<< @/../packages/integration/tests/fixtures/first-kit/kit/src/coin.ts [src/coin.ts]
<<< @/../packages/integration/tests/fixtures/first-kit/kit/src/visual.d.ts [src/visual.d.ts]
<<< @/../packages/integration/tests/fixtures/first-kit/kit/src/module.ts [src/module.ts]
:::

## The game config {#config}

In a Vite project with the `gwen()` plugin, one line brings the kit, physics2d and `@gwenjs/renderer-html`. A game without `@gwenjs/renderer-html` writes `coins({ modules: { renderer: false } })`. `coins-kit/coin` then needs another module that [implements `visual`](/kit/custom-module#contract-entries): with none, do not import it, and call `useCoinPickup()` from your own actor. The `visual` entry of `@gwenjs/renderer-html` is not released yet.

<<< @/../packages/integration/tests/fixtures/first-kit/game/gwen.config.ts

## A scene that plays {#scene}

The hero walks right and takes one coin: the count of the kit goes from 0 to 1, and the other coin stays.

::: code-group
<<< @/../packages/integration/tests/fixtures/first-kit/game/src/scenes/level.ts [src/scenes/level.ts]
<<< @/../packages/integration/tests/fixtures/first-kit/game/src/actors/Hero.ts [src/actors/Hero.ts]
:::

## Check the kit {#check}

Add `@gwenjs/plugin-conformance` to `devDependencies`, at an exact version. Build, then run `pnpm exec gwen-conformance check --profile kit`. It reports `0 findings` once the kit also has `public-api.snap.json` (the public names, written by the same command with `--write`), a `README.md` that names each of them, and its `LICENSE`. A kit repository adds more, such as a test file and a CI job: see [Plugin conformance](/kit/plugin-conformance).

## Install it {#install}

GWEN v1 packages are not on npm yet. `pnpm pack` makes the tarball of the kit. The game installs it with tarballs of the GWEN packages, packed from the GWEN repository with a `1.x` version (the repository still says `0.x`), and points `pnpm.overrides` to them. It lists the kit and the peers the kit needs. With `strict-peer-dependencies=true` and `auto-install-peers=false`, a game that leaves physics2d out does not install: `missing peer @gwenjs/physics2d`. Strict mode also reports `@emnapi/core` and `@emnapi/runtime`, peers deep under `@gwenjs/vite`: put `@emnapi/*` in `pnpm.peerDependencyRules.ignoreMissing`.

<<< @/../packages/integration/tests/fixtures/first-kit/game/package.json
