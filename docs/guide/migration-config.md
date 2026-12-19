---
title: "Migration: config is data"
description: "What changes in gwen.config.ts: plugins and logger providers are declarations, screen.sizeProvider is removed."
---

# Migration: config holds data only

`gwen.config.ts` no longer reaches the browser. The entry imports what the config declares and inlines one JSON object for the keys the browser reads. A runtime value in the config fails with `APP:CONFIG_INVALID`.

Every key must be JSON, except `vite` and `hooks`, which only run at build time.

## Plugins

`plugins` holds declarations `{ src, export?, options? }`, the same shape as `kit.addPlugin`. The entry imports each one and installs it after `gwen:viewports` and `gwen:screen`, before the plugins of the modules.

```ts removed
// Before
import { Physics2DPlugin } from "@gwenjs/physics2d";
export default defineConfig({ plugins: [Physics2DPlugin({ gravity: { y: -9.81 } })] });
```

```ts check
// After
import { defineConfig } from "@gwenjs/app";

export default defineConfig({
  plugins: [
    { src: "@gwenjs/physics2d", export: "Physics2DPlugin", options: { gravity: { y: -9.81 } } },
  ],
});
```

An instance or a function in `plugins` fails `APP:CONFIG_INVALID`: declare the package and its export. A malformed declaration fails `APP:PLUGIN_NOT_DECLARATIVE`.

## Logger providers

`logger.providers` holds declarations too. `createEngine` receives the instances they build.

```ts removed
// Before
export default defineConfig({ logger: { providers: [consoleLogProvider()] } });
```

```ts check
// After
import { defineConfig } from "@gwenjs/app";

export default defineConfig({
  logger: { providers: [{ src: "@gwenjs/core", export: "consoleLogProvider" }] },
});
```

## Screen size

`screen.sizeProvider` is removed. Provide the `screenSizeProvider` service from a runtime plugin and declare that plugin in `plugins`.

```ts removed
// Before
export default defineConfig({ screen: { sizeProvider: StaticSizeProvider({ width: 1920, height: 1080 }) } });
```

```ts check
// After: a plugin that provides the service, declared in plugins
import { definePlugin } from "@gwenjs/kit/plugin";

export default definePlugin({ provides: ["screenSizeProvider"] }, () => ({
  name: "static-screen-size",
  setup(engine) {
    engine.provide("screenSizeProvider", {
      getSize: () => ({ width: 1920, height: 1080 }),
      subscribe: () => () => {},
    });
  },
}));
```

## Errors

| Code | Cause |
| --- | --- |
| `APP:CONFIG_INVALID` | A runtime value in a key the browser reads, for example `plugins.0` or `screen.sizeProvider`. |
| `APP:PLUGIN_NOT_DECLARATIVE` | A declaration without `src`, or with both `options` and `optionsFrom`. |
| `APP:CONFIG_LOAD_FAILED` | The config imports `#gwen/…`: declare plugins by package and export. |
