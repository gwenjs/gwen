---
title: "@gwenjs/app"
description: "Référence API pour @gwenjs/app."
---

# @gwenjs/app

`pnpm add @gwenjs/app`

Configuration d'app haut niveau et système de modules pour les projets GWEN. S'intègre avec le système de build et l'écosystème des plugins.

## Configuration

### defineConfig(input)

**Signature:**
```ts check
import type { GwenUserConfig } from '@gwenjs/app'

declare function defineConfig(input: GwenUserConfig): GwenUserConfig
```

**Description.** Définit la configuration GWEN de haut niveau. Utilisé dans votre fichier de configuration d'app (typiquement `gwen.config.ts`).

**Paramètres:**
| Paramètre | Type | Description |
|---|---|---|
| input | `GwenUserConfig` | Objet de configuration |

**Retourne:** `GwenUserConfig` — configuration validée.

**Exemple:**
```ts check
import { defineConfig } from '@gwenjs/app'
import physics2d from '@gwenjs/physics2d/module'

export default defineConfig({
  modules: [physics2d()],
  engine: {
    maxEntities: 10_000,
    variant: 'physics2d',
  },
})
```

## Options de configuration

### GwenUserConfig

**Propriétés:**

| Propriété | Type | Défaut | Description |
|---|---|---|---|
| `mainScene` | `GwenSceneName` | premier fichier de scène | Nom de la scène initiale (doit correspondre au premier argument d'un appel `defineScene()`). Par défaut le framework choisit le premier fichier de scène alphabétiquement — définissez explicitement quand votre scène initiale n'est pas la première. |
| `modules` | `GwenModuleEntry[]` | `[]` | Modules à activer. Chaque entrée est un module importé depuis `<paquet>/module` et appelé avec ses options (ex. `physics2d({ pixelsPerMeter: 50 })`). |
| `contracts` | `{ visual?: string, hud?: string }` | — | Le module derrière chaque entrée de contrat `#gwen/<entry>`, par son `meta.name`. Nécessaire quand deux modules implémentent la même entrée et que quelque chose l'importe : sans choix, cet import échoue avec `APP:CONFIG_INVALID`. Lu par le build seul : le navigateur ne la reçoit pas. Voir [Entrées de contrat](/fr/kit/custom-module#contract-entries). |
| `engine.maxEntities` | `number` | `10_000` | Nombre maximum d'entités simultanées. Entier de `1` à `2_000_000`. Voir [Dimensionnement](/fr/essentials/engine#dimensionnement). |
| `engine.targetFPS` | `number` | `0`, ou `60` avec `loop: 'external'` | Limite d'images par seconde, dans la boucle variable et la boucle fixe. `0` = pas de limite. |
| `engine.variant` | `'light' \| 'physics2d' \| 'physics3d'` | le build du noyau que les modules déclarent, sinon `'light'` | Variante WASM à charger. Un module déclare son build du noyau dans `meta.coreBuild.id` ; `GwenApp.setupModules` règle ce champ sur ce build. Écrit explicitement, il doit correspondre au build du noyau déclaré. |
| `engine.loop` | `'internal' \| 'external'` | `'internal'` | Qui gère la boucle de jeu (`requestAnimationFrame`). |
| `engine.maxDeltaSeconds` | `number` | `0.1` | Clamp maximum du delta time par frame (secondes). |
| `engine.physicsHz` | `number` | `60`, ou `0` avec `loop: 'external'` | Fréquence de simulation fixe en Hz. Si non nul, chaque frame d'affichage exécute au plus `maxCatchupSteps` pas et un `engine:render(alpha)`. `advance(dt)` partage l'accumulateur. |
| `engine.maxCatchupSteps` | `number` | `Math.max(2, Math.ceil(physicsHz / 15))` (`4` à 60 Hz), ou `2` avec `loop: 'external'` | Nombre maximum de pas fixes par frame d'affichage. Les pas entiers au-delà du plafond sont abandonnés. |
| `engine.debug` | `boolean` | `false` | Quand `logger.minLevel` est omis, `true` abaisse le niveau minimum du logger du moteur à `debug` (logs d'initialisation des plugins inclus). Un `logger.minLevel` fixé l'emporte. Les vérifications sentinelles par frame, le timing de phase et l'avertissement d'isolation ne tournent que si `__GWEN_DEV__` est aussi vrai (`true` avec `vite` et `vite build --mode development`, `false` avec `vite build`). |
| `logger.providers` | `PluginDeclaration[]` | fournisseur console | Déclarations `{ src, export?, options? }` des fournisseurs du logger du moteur. `createEngine` reçoit les instances qu'elles construisent. `[]` ne livre rien. |
| `logger.minLevel` | `'debug' \| 'info' \| 'warn' \| 'error'` | `debug` quand `engine.debug` est vrai et que ceci est omis, sinon `warn` | Niveau minimum livré aux fournisseurs. Quand il est fixé, il l'emporte sur `engine.debug`. |
| `globalCss` | `string[]` | `[]` | Fichiers CSS injectés dans chaque page, relatifs à la racine du projet (ex. `'./src/styles/global.css'`). |
| `optimizer` | `boolean \| { debug?: boolean }` | `true` | Ce que le build remonte. `false` ne remonte aucun tableau de `useQuery` et aucune colonne de chunk. `{ debug: true }` journalise aussi chaque boucle ignorée. L'option `optimizer` de `gwen()` l'emporte en entier sur elle. Voir [L'optimiseur](/fr/advanced/vite-config#optimizer). |
| `viewports` | `Record<string, ViewportRegion>` | — | Déclarations statiques de viewports (régions normalisées 0–1). Si absent, un viewport `'main'` plein écran est créé automatiquement. |
| `hooks` | `Partial<GwenBuildHooks>` | — | Abonnements aux hooks de build. |
| `plugins` | `PluginDeclaration[]` | — | Plugins runtime à enregistrer directement, sans module wrapper, sous forme de déclarations `{ src, export?, options? }`. Une instance ou une fonction échoue avec `APP:CONFIG_INVALID`. |

**Exemple:**
```ts check
import { defineConfig } from '@gwenjs/app'
import physics2d from '@gwenjs/physics2d/module'
import type {} from '@gwenjs/renderer-core/module'

export default defineConfig({
  modules: [physics2d({ pixelsPerMeter: 50 })],
  engine: {
    maxEntities: 5_000,
    variant: 'physics2d',
    debug: true,
  },
  logger: {
    providers: [{ src: '@gwenjs/core', export: 'consoleLogProvider' }],
  },
  globalCss: ['./src/styles/reset.css'],
  viewports: {
    main: { x: 0, y: 0, width: 1, height: 1 },
  },
})
```

### ResolvedGwenConfig

**Signature:**
```ts check
import type { GwenModuleEntry, GwenUserConfig } from '@gwenjs/app'
import type { GwenEngineConfig, GwenLogLevel } from '@gwenjs/schema'

type GwenLoggerConfig = NonNullable<GwenUserConfig['logger']>

type ResolvedGwenConfig = GwenUserConfig & {
  engine: GwenEngineConfig
  modules: string[]
  logger: GwenLoggerConfig & { minLevel: GwenLogLevel }
}
```

**Description.** Configuration entièrement résolue, avec les défauts du moteur remplis. `engine.variant` est la valeur explicite, ou la variante dérivée de `modules`. Un module la lit sur `kit.options`, un objet gelé en profondeur pour tout l'appel `setupModules`, sauf `plugins` (les éléments), `vite` et `hooks`, qui gardent leur identité, et les fonctions et les instances de classe ne sont jamais copiées.

`resolveGwenConfig` charge `gwen.config.ts`. Les objets simples fusionnent en profondeur. Un tableau de la couche haute remplace le tableau de la couche basse. `undefined` laisse la valeur basse. `null` est une valeur. Une fonction ou une instance de classe est gardée par référence. Une clé propre `__proto__` ne change pas le prototype.

Le chargement a deux phases. `resolveGwenConfig` rejette un champ de `engine`, un `engine` ou un `logger` qui n'est pas un objet, et une entrée de module en tuple. `GwenApp.setupModules` rejette une clé top-level inconnue, un `configKey` réservé ou dupliqué, deux modules qui déclarent des builds du noyau différents, un `engine.variant` explicite qui diffère du build du noyau déclaré (tous `APP:CONFIG_CONFLICT`), un problème de `validate`, une section de module qui n'est pas un objet, et une valeur qui n'est pas sérialisable en JSON, y compris un cycle ou `undefined` dans un tableau. Il rejette aussi, avec `APP:CONFIG_INVALID`, un `contracts` mal formé et un `implements` mal formé. Deux modules qui implémentent une même entrée de contrat sans choix dans `contracts` passent les deux phases : c'est un import de l'entrée qui le signale, avec le même code, au build, dans le serveur de développement et sous Vitest. Chaque phase lève sa propre `GwenAppConfigError`. Une config avec un problème de moteur et une clé inconnue lève deux fois. Une entrée de module est un module importé depuis `<paquet>/module`, appelé avec ses options. Une section top-level au `configKey` d'un module appelé est refusée. Un module listé plus d'une fois, ou un module intégré aussi listé dans `modules`, s'exécute une fois. Une section de module doit être un objet ; `false`, `null`, les tableaux et les primitives sont rejetés. Il n'y a pas de bloc `debug` top-level. `engine.loop` vaut `"internal"` ou `"external"`.

c12 ne lit pas `.env`, les fichiers rc, `package.json`, ni les couches `$development` / `$test`. `NODE_ENV` n'en sélectionne pas.

### GwenBuildHooks

**Signature:**
```ts check
import type { ViteUserConfig } from '@gwenjs/kit'

interface GwenBuildHooks {
  'build:before': () => void
  'build:done':   () => void
  'module:before': (mod: { meta: { name: string } }) => void
  'module:done':   (mod: { meta: { name: string } }) => void
  'vite:extendConfig': (config: ViteUserConfig) => void
}
```

**Description.** Hooks de build disponibles dans `gwen.config.ts` via le champ `hooks`, ou dans un module via `gwen.hook()`.

| Événement | Se déclenche quand |
|---|---|
| `build:before` | Avant qu'un `setup()` de module ne s'exécute |
| `build:done` | Après que tous les modules ont été configurés |
| `module:before` | Avant le `setup()` de chaque module individuel |
| `module:done` | Après le `setup()` de chaque module individuel |
| `vite:extendConfig` | Quand un module appelle `gwen.extendViteConfig()` |

**Exemple:**
```ts check
import { defineConfig } from '@gwenjs/app'

export default defineConfig({
  hooks: {
    'build:done': () => {
      console.log('Tous les modules chargés')
    },
  },
})
```

## `prepare`

`GwenApp.prepare(rootDir, options)` écrit `.gwen/types/` (`packages/app/src/app.ts:269`). `options.sceneNames` est la liste écrite dans `.gwen/types/scenes.d.ts` (`packages/app/src/app.ts:271`). Une liste omise écrit un registre vide (`packages/app/src/app.ts:285`). Un fichier inchangé garde son mtime (`packages/app/src/scenes-dts.ts:15`).

Il écrit `.gwen/types/contracts.d.ts`, les types des entrées de contrat : `#gwen/visual`, `#gwen/hud`, et chaque autre entrée qu'un module du projet implémente. `visual` et `hud` y sont aussi sans module. Chaque type est le membre de `GwenContractEntries`, que `@gwenjs/app` exporte : changer de module ne change pas les types d'un jeu.

## `generateScenesDts`

`generateScenesDts(names)` renvoie le source de `scenes.d.ts` (`packages/app/src/scenes-dts.ts:25`). Les noms sont triés (`packages/app/src/scenes-dts.ts:26`). Une liste vide émet `interface GwenSceneRegistry {}` (`packages/app/src/scenes-dts.ts:28`).

## `writeScenesDts`

`writeScenesDts(projectRoot, names)` écrit `<projectRoot>/.gwen/types/scenes.d.ts` seulement quand le texte a changé (`packages/app/src/scenes-dts.ts:42`).

## Migration

Le build du noyau vient des modules, pas des noms de paquets. Chaque module déclare son build dans `meta.coreBuild.id`. Après `GwenApp.setupModules`, `GwenApp.coreBuild` contient le `build` choisi et les `declarations` dans l'ordre de chargement, et `config.engine.variant` vaut `build`.

- Un projet qui charge deux modules qui déclarent des builds du noyau différents est refusé avec `APP:CONFIG_CONFLICT` sur `engine.variant`, avant l'exécution de tout `setup`. Correctif : chargez des modules d'un seul build du noyau, ou retirez le module qui déclare l'autre.
- `resolveGwenConfig` seul ne déduit plus `engine.variant` depuis `modules`. Il renvoie la valeur écrite, ou `light`. Correctif : lisez `engine.variant` après `GwenApp.setupModules`, ou lisez `GwenApp.coreBuild`.
- Un `engine.variant` explicite qui diffère du build du noyau déclaré reste refusé avec `APP:CONFIG_CONFLICT`. Il est maintenant vérifié dans `GwenApp.setupModules`.

`RenderHostPlugin` et `ScreenPlugin` ne sont plus des exports de `@gwenjs/app`, et `GwenApp.plugins` vaut maintenant `[]`. Les modules par défaut de l'app déclarent les deux plugins : après `GwenApp.setupModules`, `GwenApp.bootstrapDeclarations` contient `gwen:viewports` et `gwen:screen`, et l'entrée générée les installe depuis `@gwenjs/renderer-core` avant `gwenConfig.plugins`, avec les clés `viewports` et `screen` de `gwen.config.ts`.

- Le code qui importe `RenderHostPlugin` ou `ScreenPlugin` depuis `@gwenjs/app` ne compile plus. Correctif : importez-les depuis `@gwenjs/renderer-core`, leur paquet d'origine.
- Le code qui lit les deux instances dans `GwenApp.plugins` n'en trouve plus. Correctif : lisez `GwenApp.bootstrapDeclarations`, qui contient des déclarations, pas des instances.
- Les clés `viewports` et `screen` de `defineConfig` sont typées par `@gwenjs/renderer-core/module`, plus par `GwenUserConfig`. `gwen prepare` écrit `.gwen/types/default-modules.d.ts`, qui importe ce module par type : un projet préparé garde les deux clés typées. Correctif : lancez `gwen prepare` ; un projet qui n'utilise pas `.gwen/tsconfig.json` ajoute `import type {} from "@gwenjs/renderer-core/module"` dans un fichier `.d.ts` de son programme.
