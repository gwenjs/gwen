---
title: Créer un renderer personnalisé
description: Comment créer un plugin renderer GWEN qui s'enregistre sur le layerManager déclaré, expose des composables et passe la suite de conformité.
---

# Créer un renderer personnalisé

Ce guide explique comment construire un plugin renderer complet pour GWEN — de la création du package jusqu'à l'exposition de composables et la validation de la conformité.

## Qu'est-ce qu'un plugin renderer ?

Un plugin renderer connecte une technologie graphique (Canvas, WebGL, Three.js, un moteur 2D personnalisé…) à l'engine GWEN. Il :

- Implémente `RendererService` depuis `@gwenjs/schema` (réexporté par `@gwenjs/renderer-core`)
- Utilise `defineRendererService` depuis `@gwenjs/renderer-core`
- S'enregistre via `engine.provide('renderer:<nom>', service)`
- Gère un ou plusieurs layers DOM nommés (chacun un `<canvas>` ou un `<div>`)
- Expose des composables (`useMonRenderer()`) que le code de jeu appelle dans `defineActor`

L'engine GWEN ne sait rien du rendu — tout ce qui est visuel est un plugin.

## Prérequis

- Lire `internals-docs/renderer-system.md` pour le contexte architectural
- `@gwenjs/renderer-core` doit être installé (il fournit le contrat)

## Étape 1 — Créer le package

Utiliser le CLI GWEN pour générer la structure du package :

```bash
pnpm dlx @gwenjs/cli scaffold package renderer-mytech
```

Cela génère la structure complète :

```
renderer-mytech/
├── package.json
├── tsconfig.json
├── vite.config.ts
└── src/
    ├── index.ts
    ├── types.ts
    ├── plugin.ts
    ├── composables.ts
    ├── augment.ts
    └── module.ts
```

Puis ajouter `@gwenjs/renderer-core` comme dépendance :

```bash
cd renderer-mytech
pnpm add @gwenjs/renderer-core
```

## Étape 2 — Implémenter le service renderer

Utiliser `defineRendererService` pour définir le service. Il gère automatiquement la version du contrat, le cache des éléments, `UnknownLayerError` et le câblage des stats.

Créer `src/mytech-renderer-service.ts` :

```ts
import { defineRendererService } from '@gwenjs/renderer-core'
import type { LayerDef } from '@gwenjs/schema'
import { MyTechEngine } from 'mytech'

export interface MyTechRendererOptions {
  layers: Record<string, LayerDef>
}

let engine: MyTechEngine | null = null

export const MyTechRenderer = defineRendererService<MyTechRendererOptions>((opts) => ({
  name: 'renderer:mytech',
  layers: opts.layers,

  // Appelé une fois par layer déclaré — résultat mis en cache automatiquement
  createElement() {
    return document.createElement('canvas')
  },

  mount({ getLayer }) {
    const el = getLayer('game')
    if (!(el instanceof HTMLCanvasElement)) {
      throw new TypeError('layer "game" is not a canvas')
    }
    const canvas = el
    engine = new MyTechEngine({ canvas })
  },

  unmount() {
    engine?.dispose()
    engine = null
  },

  resize(width, height) {
    engine?.setSize(width, height)
  },

  // Appelé chaque frame via service.flush() — stats sont des no-ops si désactivées
  flush({ reportFrameTime }) {
    const t = performance.now()
    engine?.render()
    reportFrameTime(performance.now() - t)
  },
}))
```

`RendererService.resize` est `(width, height, dpr)`. `defineRendererService` type encore la définition comme `(width, height)` et ne transmet pas `dpr`.

## Comment l'hôte de rendu monte un renderer

`defineRendererService` crée deux surfaces d'API distinctes :

| `RendererServiceDef` (ce que vous écrivez) | `RendererService` (ce que LayerManager appelle) |
|---|---|
| `createElement(layerName): HTMLElement` | `getLayerElement(layerName): HTMLElement` |
| `mount(ctx: RendererMountContext): void` | `mount(container: HTMLElement): void` |

L'hôte de rendu monte chaque renderer une seule fois, dans cet ordre :

1. **Pour chaque layer déclaré** — LayerManager appelle `service.getLayerElement(layerName)`, ce qui déclenche votre `createElement(layerName)` au premier appel et met le résultat en cache.
2. **Insertion dans le DOM** — LayerManager insère chaque élément dans le conteneur dans l'ordre défini par `order`.
3. **Appel de mount** — LayerManager appelle `service.mount(container)`. En interne, `defineRendererService` traduit cela en `def.mount({ container, getLayer })`. `getLayer(name)` renvoie le même élément que `getLayerElement(name)` : il appelle votre `createElement(name)` au premier usage et met le résultat en cache, et il lève `UnknownLayerError` pour un layer que `layers` ne déclare pas.
4. **Votre `mount({ getLayer })` s'exécute** — à ce stade, tous les éléments sont déjà dans le DOM et ont leurs dimensions finales.

::: tip Tester le service directement
Lors de tests en dehors de LayerManager, appelez `service.mount(container)` avec un `HTMLElement` — pas `{ getLayer }`. Le contexte `getLayer` est construit en interne par `defineRendererService`.

```ts
const service = MyTechRenderer({ layers: { main: { order: 0 } } })
const container = document.createElement('div')
document.body.appendChild(container)
service.mount(container) // ✅ API publique correcte
```
:::

### Exposer des méthodes renderer-spécifiques pour les composables

Certains renderers ont besoin d'exposer des méthodes d'infrastructure (ex. `allocateHandle`) que les composables appellent via `useService`. Utiliser le champ `extension` — il est fusionné dans le service retourné et typé via le second generic, sans `Object.assign` et sans réimplémenter le boilerplate.

```ts
import { defineRendererService, UnknownLayerError } from '@gwenjs/renderer-core'
import type { LayerDef } from '@gwenjs/schema'

export interface MyTechRendererOptions {
  layers: Record<string, LayerDef>
}

export interface MyTechHandle {
  setPosition(x: number, y: number): void
  destroy(): void
}

// Le type d'extension est reflété sur ReturnType<typeof MyTechRenderer>
export const MyTechRenderer = defineRendererService<
  MyTechRendererOptions,
  { allocateHandle(layerName: string, key: string): MyTechHandle }
>((opts) => {
  // État scopé à cette instance — les méthodes d'extension ferment dessus
  const layerObjects = new Map<string, MyTechLayer>()
  for (const [name, def] of Object.entries(opts.layers)) {
    layerObjects.set(name, new MyTechLayer(name, def))
  }

  return {
    name: 'renderer:mytech',
    layers: opts.layers,
    createElement(name) {
      const layer = layerObjects.get(name)
      if (!layer) throw new UnknownLayerError(name, 'renderer:mytech')
      return layer.element
    },
    mount: () => {},
    unmount: () => { layerObjects.forEach((l) => l.destroy()) },
    resize: () => {},

    extension: {
      allocateHandle(layerName, key) {
        const layer = layerObjects.get(layerName)
        if (!layer) throw new UnknownLayerError(layerName, 'renderer:mytech')
        return layer.allocate(key)
      },
    },
  }
})

// Déclarer ce service sur GwenProvides, puis appeler useService avec cette clé.
export type MyTechRendererService = ReturnType<typeof MyTechRenderer>
```

Dans le composable :

```ts
import { getCurrentScope } from '@gwenjs/kit'
import { useService } from '@gwenjs/core/system'
import type { MyTechHandle, MyTechRendererService } from './mytech-renderer-service.js'

declare module '@gwenjs/schema' {
  interface GwenProvides {
    'renderer:mytech': MyTechRendererService
  }
}

export function useMyTechObject(layerName: string, key: string): MyTechHandle {
  const service = useService('renderer:mytech')
  const handle = service.allocateHandle(layerName, key)
  getCurrentScope()?.onCleanup(() => handle.destroy())
  return handle
}
```

## Étape 3 — Créer le GwenPlugin

Créer `src/mytech-plugin.ts` :

```ts
import { definePlugin } from '@gwenjs/kit/plugin'
import type { LayerDef } from '@gwenjs/schema'
import { MyTechRenderer } from './mytech-renderer-service.js'

declare module '@gwenjs/schema' {
  interface GwenProvides {
    'renderer:mytech': ReturnType<typeof MyTechRenderer>
  }
}

export interface MyTechRendererPluginOptions {
  layers: Record<string, LayerDef>
}

const myTechDefaults: MyTechRendererPluginOptions = { layers: {} }

export const MyTechRendererPlugin = definePlugin(
  { provides: ['renderer:mytech'], options: { defaults: myTechDefaults } },
  (opts) => {
    const service = MyTechRenderer({ layers: opts.layers })

    return {
      name: 'renderer:mytech',
      requires: { services: ['layerManager'] },
      setup(engine) {
        engine.provide('renderer:mytech', service)

        // RenderHostPlugin (gwen:viewports) fournit layerManager et gère le reste.
        engine.inject('layerManager').register(service)

        engine.hooks.hook('engine:render', () => {
          service.flush()
        })
      },
    }
  },
)
```

Le plugin n'a qu'à enregistrer son service. Il ne lie jamais de racine, n'appelle jamais `mount()`
et ne démonte jamais rien. `RenderHostPlugin` (installé par le bootstrap sous le nom `gwen:viewports`) s'en charge :

- Il lie la racine : son option `container`, ou `document.body`. Sans conteneur et sans
  `document`, rien n'est monté.
- Il monte chaque renderer enregistré une seule fois, y compris un renderer dont le plugin est installé après le démarrage.
  Un renderer enregistré après le premier montage est monté aussitôt et reçoit le dernier `resize`.
- Un renderer dont `mount()` lève une erreur ne fait pas échouer `engine.start()`. L'hôte le signale sur
  `engine.errors` (niveau `error`, source `@gwenjs/renderer-core`), le désenregistre et monte les
  autres. Le code est celui du `GwenError` levé, sinon
  [`RENDERER:MOUNT_FAILED`](../api/errors#renderer-mount-failed).
- Il envoie `resize(width, height, dpr)` depuis le fournisseur de taille d'écran (`ScreenPlugin`).
- Il appelle `renderViews(views, engine.frame.alpha)` pour chaque surface, une fois par `engine:render`.
- Il active les stats du renderer quand `__GWEN_DEV__ && engine.debug`. Un renderer qui les veut
  implémente `setStatsCollector`.
- À `engine.stop()` il démonte chaque renderer et retire ses nœuds DOM, y compris ceux d'un
  plugin qui n'a pas de `teardown`.

Dans un test, installez l'hôte vous-même, puis votre plugin :

```ts
import { RenderHostPlugin } from '@gwenjs/renderer-core'

await engine.use(RenderHostPlugin({ container }))
await engine.use(MyTechRendererPlugin({ layers }))
```

## Étape 4 — Exposer des composables

Les composables sont l'API publique pour le code de jeu. Chaque composable :
- Récupère le service via `useService`
- Crée la ressource sur le service
- Enregistre `onDestroy` automatiquement — le game dev n'a pas à s'en occuper
- Cache l'apparence avec son propriétaire, par `useOwnerVisibility`

Créer `src/composables/use-mytech-object.ts` :

```ts
import { onDestroy } from '@gwenjs/core/actor'
import { useService } from '@gwenjs/core/system'
import { useOwnerVisibility } from '@gwenjs/renderer-core'

export interface MyTechObjectHandle {
  setPosition(x: number, y: number): void
  setVisible(v: boolean): void
  destroy(): void
}

/**
 * Ajoute un objet MyTech renderable à l'actor courant.
 * Nettoyé automatiquement à la destruction de l'actor.
 *
 * Doit être appelé dans `defineActor()`.
 */
export function useMyTechObject(): MyTechObjectHandle {
  const service = useService('renderer:mytech')
  const obj = service.createObject()

  let destroyed = false
  const destroy = () => {
    if (destroyed) return
    destroyed = true
    obj.destroy()
  }
  onDestroy(destroy)

  // Pas montré tant que son propriétaire dort, attend dans son pool ou est en pause.
  let ownerShown = true
  let wanted = true
  const apply = () => {
    if (!destroyed) obj.setVisible(ownerShown && wanted)
  }
  useOwnerVisibility('useMyTechObject', (shown) => {
    ownerShown = shown
    apply()
  })

  return {
    setPosition: (x, y) => obj.setPosition(x, y),
    setVisible:  (v) => {
      wanted = v
      apply()
    },
    destroy,
  }
}
```

## Étape 5 — Exporter un GwenModule

Créer `src/module.ts` :

```ts
import { defineGwenModule } from '@gwenjs/kit/module'
import type { MyTechRendererPluginOptions } from './mytech-plugin.js'

export default defineGwenModule<MyTechRendererPluginOptions>({
  meta: {
    name: '@gwenjs/renderer-mytech',
    configKey: 'rendererMytech',
  },
  defaults: {
    layers: { main: { order: 0 } },
  },
  setup(options, gwen) {
    gwen.addPlugin({ src: "@gwenjs/renderer-mytech", export: "MyTechRendererPlugin", options })
    gwen.addAutoImports([
      { name: 'useMyTechObject', from: '@gwenjs/renderer-mytech' },
    ])
  },
})
```

## Étape 6 — Ajouter le test de conformité

```ts
// tests/conformance.test.ts
import { runConformanceTests } from '@gwenjs/renderer-core/testing'
import { MyTechRenderer } from '../src/mytech-renderer-service.js'

describe('@gwenjs/renderer-mytech conformité', () => {
  it('satisfait le contrat RendererService', () => {
    const service = MyTechRenderer({ layers: { main: { order: 0 } } })
    expect(() => runConformanceTests(service)).not.toThrow()
  })
})
```

## Étape 7 — Enregistrer dans `gwen.config.ts`

```ts
import { defineConfig } from '@gwenjs/app'
import rendererMytech from '@gwenjs/renderer-mytech/module'

export default defineConfig({
  modules: [
    rendererMytech({
      layers: {
        background: { order: 0  },
        game:       { order: 10 },
      },
    }),
  ],
})
```

## Intégration avec les caméras et les viewports

Les managers partagés sont des services du framework fournis par `gwen:viewports`
(`viewportManager`, `cameraManager`, `layerManager`) et `gwen:screen` (`screenService`).
Déclarez-les dans `requires.services` ou `requires.optional`.
Lisez-les avec `engine.inject(key)`, ou `engine.tryInject(key)` pour une clé de `requires.optional`.
Rien ne crée un service à la demande : `RenderHostPlugin` et `ScreenPlugin` les fournissent.

### `ViewportManager` — régions d'écran nommées

Un viewport est une région normalisée `[0–1]` de la surface de sortie. Le code de jeu
appelle `useViewportManager()` pour déclarer des viewports ; votre renderer les lit pour
positionner et dimensionner ses render targets.

```ts
// Dans GwenPlugin.setup(engine) :
const viewports = engine.inject('viewportManager')

// Les viewports déclarés existent déjà. Les lire, puis s'abonner.
for (const [id, viewport] of viewports.getAll()) {
  // viewport.region : { x, y, width, height } — tout normalisé [0–1]
  myRenderer.addRenderTarget(id, viewport.region)
}

engine.hooks.hook('viewport:add', ({ id, region }) => {
  myRenderer.addRenderTarget(id, region)
})
engine.hooks.hook('viewport:resize', ({ id, region }) => {
  myRenderer.resizeRenderTarget(id, region)
})
engine.hooks.hook('viewport:remove', ({ id }) => {
  myRenderer.removeRenderTarget(id)
})
```

`ViewportManager` émet `viewport:add`, `viewport:resize` et `viewport:remove`.
Les viewports déclarés sont déjà enregistrés quand `setup` s'exécute : lire `getAll()` d'abord, puis s'abonner.

### `CameraManager` — état caméra par viewport

Après l'exécution de `CameraSystem` à chaque frame, `CameraManager` contient le
`CameraState` gagnant pour chaque viewport. Lisez-le dans votre flush pour appliquer
les transformations.

```ts
import type { CameraState } from '@gwenjs/schema'

// Dans GwenPlugin.setup(engine) :
const cameras = engine.inject('cameraManager')

// Dans votre callback flush / onRender :
flush({ reportFrameTime }) {
  const t = performance.now()
  for (const [viewportId, target] of myRenderer.targets) {
    const cam = cameras.get(viewportId)
    if (cam) {
      const { x, y, z } = cam.worldTransform.position
      const { rotX, rotY, rotZ } = cam.worldTransform.rotation
      myRenderer.setCamera(viewportId, x, y, z, rotX, rotY, rotZ, cam.projection)
    }
    myRenderer.render(viewportId)
  }
  reportFrameTime(performance.now() - t)
}
```

Champs de `CameraState` :

| Champ | Type | Description |
|---|---|---|
| `entityId` | `EntityId` | L'entité caméra |
| `viewportId` | `string` | Viewport cible |
| `worldTransform` | `WorldTransform` | `{ position: Vec3, rotation: Vec3, scale: Vec3 }` |
| `projection` | `CameraProjection` | `{ type: 'orthographic' \| 'perspective', zoom, fov, near, far }` |

### `LayerDef.scope`

Le champ `scope` sur `LayerDef` permet de déclarer si un layer doit être répliqué
par viewport ou partagé globalement.

```ts
layers: {
  // Un canvas de jeu par viewport (comportement par défaut)
  game: { order: 10, scope: 'viewport' },
  // Layer HUD unique partagé entre tous les viewports
  hud:  { order: 90, scope: 'global' },
}
```

`scope: 'viewport'` (valeur par défaut) signale que le layer est censé se mapper
1:1 avec une région de viewport. `scope: 'global'` signale un overlay plein écran.
`LayerManager` n'impose pas de disposition — le plugin renderer est responsable d'utiliser
ces métadonnées pour positionner ses éléments.

### Renderer surface et HUD

Un renderer à surface unique (`kind: "surface"`) déclare un seul layer monde et possède
un canvas. Créez ce canvas dans `mount()` et retirez-le dans `unmount()`. `LayerManager`
ne le lit qu'après `mount()`.

Donnez à chaque layer HUD un `order` strictement supérieur à celui de la surface.
Un `order` égal échoue à l'enregistrement avec `RENDERER:LAYER_ORDER_CONFLICT`. Les layers
HUD en espace écran gardent `pointer-events: none`. Le layer monde de la surface ne le fait pas.

`LayerManager` appelle `renderViews` une fois par `engine:render` après le `mount()` de cette surface, avec le tampon rempli
par `writeCameraViews`. L'alpha vaut `engine.frame.alpha` de cette frame d'affichage.
N'appelez pas `renderViews` vous-même et ne lisez pas les stores caméra directement.
À `engine.stop()`, l'hôte de rendu appelle `LayerManager.dispose()` : il retire le hook `engine:render`,
démonte chaque renderer et retire ses nœuds DOM.
`runSurfaceConformance(service, { dpr? })` depuis `@gwenjs/renderer-core/testing` vérifie
cette forme sur le service seul. `runSurfacePluginConformance({ plugin, serviceKey })` vérifie
le plugin entier sur l'hôte de rendu réel : montage au démarrage et après une installation
tardive, un rendu par `engine:render`, redimensionnement, nettoyage à `engine.stop()` et deux
moteurs dans une même page.

## Membres requis vs optionnels

| Membre RendererService | Requis | Notes |
|---|---|---|
| `name` | ✅ | Doit correspondre à la clé `GwenProvides` |
| `contractVersion` | ✅ | Géré automatiquement par `defineRendererService` |
| `layers` | ✅ | Au moins une entrée |
| `mount()` | ✅ | Appelé quand le DOM est prêt |
| `unmount()` | ✅ | Doit libérer toutes les ressources |
| `resize()` | ✅ | Appelé lors du redimensionnement du viewport |
| `getLayerElement()` | ✅ | Géré automatiquement par `defineRendererService` |
| `setStatsCollector()` | Optionnel | Géré automatiquement par `defineRendererService` |

## Checklist avant publication

- [ ] `runConformanceTests()` passe en CI
- [ ] `pnpm typecheck` passe
- [ ] Augmentation `GwenProvides` déclarée dans `index.d.ts`
- [ ] `onDestroy` / `unmount()` libère toutes les ressources (listeners, buffers GPU, nœuds DOM)
- [ ] `flush()` implémenté avec `reportFrameTime` si le renderer émet des draw calls
- [ ] README contient le snippet `gwen.config.ts`
