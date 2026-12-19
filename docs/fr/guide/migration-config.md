---
title: "Migration : config en données"
description: "Ce qui change dans gwen.config.ts : plugins et fournisseurs de logs sont des déclarations, screen.sizeProvider est supprimé."
---

# Migration : la config ne contient que des données

`gwen.config.ts` n'atteint plus le navigateur. L'entrée importe ce que la config déclare et inline un seul objet JSON pour les clés que le navigateur lit. Une valeur d'exécution dans la config échoue avec `APP:CONFIG_INVALID`.

Chaque clé doit être du JSON, sauf `vite` et `hooks`, qui ne s'exécutent qu'au build.

## Plugins

`plugins` contient des déclarations `{ src, export?, options? }`, la même forme que `kit.addPlugin`. L'entrée importe chacune et l'installe après `gwen:viewports` et `gwen:screen`, avant les plugins des modules.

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

Une instance ou une fonction dans `plugins` échoue avec `APP:CONFIG_INVALID` : déclarez le paquet et son export. Une déclaration mal formée échoue avec `APP:PLUGIN_NOT_DECLARATIVE`.

## Fournisseurs de logs

`logger.providers` contient aussi des déclarations. `createEngine` reçoit les instances qu'elles construisent.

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

## Taille de l'écran

`screen.sizeProvider` est supprimé. Fournissez le service `screenSizeProvider` depuis un plugin runtime et déclarez ce plugin dans `plugins`.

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

## Erreurs

| Code | Cause |
| --- | --- |
| `APP:CONFIG_INVALID` | Une valeur d'exécution dans une clé que le navigateur lit, par exemple `plugins.0` ou `screen.sizeProvider`. |
| `APP:PLUGIN_NOT_DECLARATIVE` | Une déclaration sans `src`, ou avec `options` et `optionsFrom` ensemble. |
| `APP:CONFIG_LOAD_FAILED` | La config importe `#gwen/…` : déclarez les plugins par paquet et export. |
