---
title: '@gwenjs/assets'
description: Official plugin that loads typed assets during the scene preload. It lives in its own repository.
---

# `@gwenjs/assets`

`@gwenjs/assets` is an official plugin. It loads the images, audio files and JSON files that a scene declares during the scene preload, caches them per engine, and gives the scene typed handles that are ready when `onEnter` runs. A failed load rejects the transition with `CORE:SCENE_PRELOAD_FAILED`, and the `ASSETS:` error is its `cause`.

The plugin lives in its own repository, [gwenjs/assets](https://github.com/gwenjs/assets). Its API reference, guide and error codes are on its own site: [gwenjs.github.io/assets](https://gwenjs.github.io/assets/).

## Install

```bash
gwen add @gwenjs/assets
```

The command installs `@gwenjs/assets` and lists it in `modules` of `gwen.config.ts`. The build then adds the plugin to the bundle. A project that does not list it ships no asset code.

```bash
pnpm add @gwenjs/assets
```

## Peer dependencies

`@gwenjs/core`, `@gwenjs/kit`, `@gwenjs/renderer-core` and `@gwenjs/schema` are peer dependencies. Install them at the versions your project already uses.

## Errors

Every error of the plugin has a code that starts with `ASSETS:`. The codes are documented on the plugin site: [gwenjs.github.io/assets/api/errors](https://gwenjs.github.io/assets/api/errors). This site lists the prefix in [Errors](./errors.md#namespaces).
