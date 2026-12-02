---
title: '@gwenjs/renderer-three'
description: Official plugin that draws the scene with three.js on a WebGL canvas. It lives in its own repository.
---

# `@gwenjs/renderer-three`

`@gwenjs/renderer-three` is an official plugin. It adds one WebGL canvas to the render host and draws what the active cameras see through three.js at each frame. `useThree()` binds an actor to a three.js object that follows the actor pose: `transform:3d` by default, `transform:2d` or a callback. When the engine stops, the plugin removes the canvas and frees the scene.

The plugin lives in its own repository, [gwenjs/renderer-three](https://github.com/gwenjs/renderer-three). Its guide, API reference and error codes are on its own site: [gwenjs.github.io/renderer-three](https://gwenjs.github.io/renderer-three/). Start with [Getting started](https://gwenjs.github.io/renderer-three/getting-started), then read [Poses](https://gwenjs.github.io/renderer-three/guide/poses), [Lifecycle](https://gwenjs.github.io/renderer-three/guide/lifecycle) and the [API reference](https://gwenjs.github.io/renderer-three/api/).

## Install

```bash
gwen add @gwenjs/renderer-three
```

The command installs `@gwenjs/renderer-three` and lists it in `modules` of `gwen.config.ts`. The options go under `rendererThree`: see the plugin guide.

```bash
pnpm add @gwenjs/renderer-three
```

## Peer dependencies

`@gwenjs/core`, `@gwenjs/kit` and `@gwenjs/schema` are peer dependencies. Install them at the versions your project already uses. `three` ships with the plugin and is re-exported by `@gwenjs/renderer-three/three`: import three.js from there, so the game and the plugin share one copy.

## What it needs

The plugin needs the render host (`layerManager`), the `transform:2d` and `transform:3d` services, and a camera plugin that writes a state for a viewport. See [Viewports](../rendering/viewports.md).

## Errors

Every error of the plugin has a code that starts with `RENDERER_THREE:`. The codes are documented on the plugin site: [gwenjs.github.io/renderer-three/api/errors](https://gwenjs.github.io/renderer-three/api/errors).

- [RENDERER_THREE:WEBGL_UNAVAILABLE](https://gwenjs.github.io/renderer-three/api/errors#renderer-three-webgl-unavailable)
- [RENDERER_THREE:NOT_MOUNTED](https://gwenjs.github.io/renderer-three/api/errors#renderer-three-not-mounted)
- [RENDERER_THREE:OBJECT_ALREADY_ATTACHED](https://gwenjs.github.io/renderer-three/api/errors#renderer-three-object-already-attached)

This site lists the prefix in [Errors](./errors.md#namespaces).
