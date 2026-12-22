---
title: Layouts
description: Couches d'UI persistantes qui survivent aux transitions de scènes — idéales pour les HUD, barres de menus et l'UI globale.
---

# Layouts

Un **layout** est une couche persistante qui vit au-dessus de toutes les scènes. Contrairement aux scènes (qui se chargent et se déchargent), un layout persiste lors des transitions de scènes. Utilisez les layouts pour les HUD, les barres de menu, les boîtes de dialogue de pause et toute UI qui devrait survivre lorsque vous changez de scènes.

::: info Auto-imports
Dans un projet GWEN, `defineLayout`, `useLayout`, `placeActor`, `placeGroup` et `placePrefab` sont auto-importés — aucune ligne `import` nécessaire.
:::

## Définir un layout

Utilisez `defineLayout()` pour déclarer une couche persistante. Dans la factory, placez des acteurs avec `placeActor()` en indiquant leur position initiale et leurs props :

```ts check
import { defineActor, definePrefab, defineLayout, placeActor } from '@gwenjs/core/actor'

const HUDActor = defineActor(definePrefab([]), () => ({ setScore: (_n: number) => {} }))
const MinimapActor = defineActor(definePrefab([]), () => {})

export const GameLayout = defineLayout(() => {
  const hud     = placeActor(HUDActor,     { at: [0, 0] })
  const minimap = placeActor(MinimapActor, { at: [700, 16] })
  return { hud, minimap }
})
```

L'objet retourné par la factory devient `layout.refs` — un record typé de valeurs `PlaceHandle`, une par acteur placé.

## PlaceHandle

`placeActor()` retourne un `PlaceHandle` avec un accès direct à l'entité placée :

| Propriété / Méthode | Description |
|---|---|
| `handle.api` | L'API publique de l'acteur (valeur de retour de la factory d'acteur). Dans une boucle de chunks ouverte, lue avant que la factory ne s'exécute, elle lève [`CORE:ACTOR_SPAWN_PENDING`](/fr/api/errors#core-actor-spawn-pending) : lisez-la après la boucle |
| `handle.entityId` | L'ID `bigint` de l'entité |
| `handle.moveTo([x, y])` | Fixer la position locale de l'entité. Sur un acteur `set.at3d`, `moveTo([x, y, z])` : `z` vaut 0 si vous ne le donnez pas |
| `handle.despawn()` | Despawner cette entité immédiatement |

```ts run
import assert from 'node:assert/strict'
import { defineActor, definePrefab, defineLayout, placeActor, useLayout } from '@gwenjs/core/actor'

let score = 0
const HUDActor = defineActor(definePrefab([]), () => ({
  setScore: (n: number) => {
    score = n
  },
}))
const MinimapActor = defineActor(definePrefab([]), () => {})

const GameLayout = defineLayout(() => {
  const hud = placeActor(HUDActor, { at: [0, 0] })
  const minimap = placeActor(MinimapActor, { at: [700, 16] })
  return { hud, minimap }
})

await engine.use(HUDActor.plugin)
await engine.use(MinimapActor.plugin)
const layout = await engine.run(() => useLayout(GameLayout, { lazy: true }))
await layout.load()

// Appeler une méthode sur l'acteur HUD
layout.refs.hud.api.setScore(100)
assert.equal(score, 100)

// Déplacer la minimap
layout.refs.minimap.moveTo([680, 16])

await layout.dispose()
```

## Options de placement

Tous les composables `place*` acceptent un second argument avec des options de placement :

| Option | Type | Description |
|---|---|---|
| `at` | `[x, y]` ou `[x, y, z]` | Position locale, en unités monde. Défaut : la position de `set.at`, sinon `[0, 0]`. Sur un acteur `set.at3d`, le défaut est la position de `set.at3d`, et `z` vaut 0 avec `[x, y]` |
| `rotation` | `number` | Rotation locale en radians. Défaut : la rotation de `set.at`, sinon `0` |
| `scale` | `number \| [sx, sy]` | Échelle uniforme ou par axe. Défaut `1` |
| `parent` | `PlaceHandle` | Handle parent — la position est relative au parent |
| `props` | `object` | Props transmises à l'acteur, ou à l'`init` du prefab, au moment du spawn |

Les positions sont des unités monde : en 2D, une unité monde vaut un pixel CSS à un zoom de caméra de 1. Voir [Unités](/fr/essentials/engine#units).

La pose est écrite avant la factory de l'acteur. Un `at` ou un `rotation` explicite l'emporte sur `set.at`, champ par champ. Sans eux, `set.at` reste. `placePrefab` exécute l'`init` du prefab avec `props`. Il n'a pas de factory : il écrit la pose après les lignes. Voir [Position de départ avec `set.at`](/fr/essentials/prefabs#position-de-depart-avec-set-at).

La factory lit cette pose. Ici `at` l'emporte sur `set.at`, et la rotation de `set.at` reste :

```ts run
import assert from 'node:assert/strict'
import { defineActor, defineLayout, definePrefab, placeActor, useLayout, useTransform } from '@gwenjs/core/actor'

let seen: number[] = []

const SignPrefab = definePrefab([], {
  init: (_, set) => set.at(10, 20, 0.5),
})
const SignActor = defineActor(SignPrefab, () => {
  const { x, y, rotation } = useTransform().world
  seen = [x, y, rotation]
})
const SignLayout = defineLayout(() => ({ sign: placeActor(SignActor, { at: [30, 40] }) }))

await engine.use(SignActor.plugin)
const layout = await engine.run(() => useLayout(SignLayout, { lazy: true }))
await layout.load()

// `at` l'emporte sur `set.at`. La rotation de `set.at` reste.
assert.deepEqual(seen, [30, 40, 0.5])

await layout.dispose()
```

```ts check
import {
  defineActor,
  definePrefab,
  defineLayout,
  placeActor,
  placeGroup,
} from '@gwenjs/core/actor'

const HUDActor = defineActor(definePrefab([]), (props: { initialScore: number }) => props)
const TimerActor = defineActor(definePrefab([]), () => {})

export const GameLayout = defineLayout(() => {
  const hud = placeActor(HUDActor, {
    at: [0, 0],
    props: { initialScore: 0 },
  })

  // Groupe d'ancrage — les enfants héritent de sa transform
  const topBar = placeGroup({ at: [0, 0] })
  const timer  = placeActor(TimerActor, { at: [400, 8], parent: topBar })

  return { hud, topBar, timer }
})
```

## Spawn progressif avec `chunkSize`

Par défaut, `load()` spawne toutes les entités placées en une seule passe. Un layout avec beaucoup d'entités peut ralentir cette frame. Passez `chunkSize` pour répartir le spawn sur plusieurs frames :

```ts run
import assert from "node:assert/strict";
import { defineLayout, placeGroup, useLayout } from "@gwenjs/core/actor";

const Tiles = defineLayout(() => ({
  a: placeGroup({ at: [0, 0] }),
  b: placeGroup({ at: [1, 0] }),
  c: placeGroup({ at: [2, 0] }),
  d: placeGroup({ at: [3, 0] }),
  e: placeGroup({ at: [4, 0] }),
}));

const alive = () => engine.getStats().entityCount;
const base = alive();
const layout = await engine.run(() => useLayout(Tiles, { lazy: true, chunkSize: 2 }));

let loaded = false;
const loading = layout.load().then(() => {
  loaded = true;
});
assert.equal(alive() - base, 0);
assert.deepEqual(layout.refs, {});

await engine.advance(1 / 60);
assert.equal(alive() - base, 2);
await engine.advance(1 / 60);
assert.equal(alive() - base, 4);
await Promise.resolve();
assert.equal(loaded, false);

await engine.advance(1 / 60);
assert.equal(alive() - base, 5);
await loading;
assert.equal(loaded, true);
assert.deepEqual(Object.keys(layout.refs), ["a", "b", "c", "d", "e"]);

await layout.dispose();
```

Cinq entités avec `chunkSize: 2` demandent trois frames : deux, puis deux, puis une. En général, un layout de `m` entités se charge en `ceil(m / chunkSize)` frames.

Fonctionnement :

- `chunkSize` doit être un entier strictement positif. Sinon `useLayout()` lève une `GwenError` de code `CORE:INVALID_CHUNK_SIZE`, et le message nomme la valeur.
- La factory s'exécute une seule fois, à l'appel de `load()`. Chaque appel à `placeActor`, `placePrefab` ou `placeGroup` enregistre seulement son spawn.
- Les spawns enregistrés s'exécutent dans l'ordre des appels, au plus `chunkSize` par frame, dans la phase `engine:before-update`. Le moteur doit avancer pour que le chargement se termine.
- Avec `chunkSize`, la pose est écrite quand l'entité spawne, avant sa factory.
- `load()` est résolu quand la dernière entité est vivante. Jusque-là, `layout.refs` vaut `{}` et `layout.active` vaut `false`.
- Un second `load()` pendant le chargement retourne la même promesse. Il ne spawne pas deux fois.
- Sans `chunkSize`, rien ne change : une seule passe, même ordre des entités.

### Les handles dans la factory

Pendant que la factory s'exécute, aucune entité n'existe encore. Lire `entityId`, `api`, `moveTo` ou `despawn` sur un handle à cet endroit lève une `GwenError` de code `CORE:LAYOUT_HANDLE_NOT_SPAWNED`.

Vous pouvez quand même passer un handle en `parent`. Le parent est lu au moment où l'enfant spawne, et les spawns suivent l'ordre des appels. Placez le parent en premier :

```ts check
import { defineLayout, placeGroup } from '@gwenjs/core/actor'

const GridLayout = defineLayout(() => {
  const grid = placeGroup({ at: [0, 0] })
  const tile = placeGroup({ at: [8, 8], parent: grid }) // grid spawne en premier
  return { grid, tile }
})
```

Si un `parent` est placé après son enfant, le spawn de l'enfant lève la même erreur et `load()` est rejeté. Voir [Quand un spawn échoue](#quand-un-spawn-echoue).

### Disposer ou arrêter pendant le chargement

`engine.stop()` pendant un chargement progressif fait la même chose que `dispose()` : `load()` ne reste jamais bloqué et `engine.stop()` n'est jamais rejeté à cause du layout. `dispose()` pendant un chargement progressif arrête les spawns restants et détruit les entités déjà vivantes. Cela vaut d'où que `dispose()` soit appelé : entre deux frames, depuis un autre hook `engine:before-update` de la même frame, ou depuis un spawn en cours (par exemple le setup d'un acteur). Dans ce dernier cas, l'entité en construction est détruite aussi. La promesse de `load()` en attente est résolue, `layout.refs` reste `{}` et `layout.active` reste `false`.

### Quand un spawn échoue

Si un appel `place*` ou la factory lève une erreur, le chargement s'arrête, toutes les entités créées par le layout sont détruites (y compris celle qui était à moitié construite au moment de l'erreur), et `load()` est rejeté avec cette erreur. Un acteur placé est despawné, pas seulement détruit : ses `onDestroy` et `onCleanup` s'exécutent. `dispose()` despawne les acteurs placés de la même façon. Si un nettoyage lève une erreur, les autres acteurs sont quand même despawnés, et `dispose()` est rejeté avec la première erreur une fois toutes les entités traitées. Cela vaut avec et sans `chunkSize`. Si la destruction échoue aussi, `load()` est quand même rejeté avec l'erreur d'origine. Après un chargement en échec, `layout.active` vaut `false`, `layout.refs` vaut `{}`, et un `load()` ultérieur relance la factory.

Avec `lazy: false`, personne n'attend `load()`. Un échec, progressif ou non, est émis sur le bus d'erreurs du moteur (`engine.errors`) avec le niveau `error`, le code `CORE:LAYOUT_LOAD_FAILED` et l'erreur d'origine dans `error`. Utilisez `lazy: true` et attendez `load()` si vous voulez la gérer vous-même.

Quand personne ne peut recevoir l'erreur d'un nettoyage, elle va aussi sur le bus d'erreurs, avec le code `CORE:LAYOUT_DISPOSE_FAILED`. Cela arrive quand le nettoyage s'exécute dans un hook de frame (un `dispose()` appelé depuis un spawn) ou dans `engine.stop()`. `engine.stop()` n'est jamais rejeté à cause d'un layout.

## Layouts et cycle de vie des scènes

La factory `defineScene` s'exécute à chaque entrée dans la scène. `useLayout` appelé dans la factory crée le handle et le capture dans une closure, mais ne charge pas encore le layout. `onEnter` et `onExit` sont là où vous chargez et disposez :

```ts check
import { defineLayout, useLayout } from '@gwenjs/core/actor'
import { defineScene, onEnter, onExit } from '@gwenjs/core/scene'

const GameLayout = defineLayout(() => ({}))

export const GameScene = defineScene('game', () => {
  // La factory s'exécute à chaque entrée — handle capturé, layout pas encore chargé
  const layout = useLayout(GameLayout, { lazy: true })

  // S'exécute à chaque activation de la scène
  onEnter(async () => await layout.load())

  // S'exécute à chaque désactivation de la scène
  onExit(async () => await layout.dispose())
})
```

Pour l'ordre de la factory, de `onEnter`, de `onExit` et des hooks de scène lors d'une navigation de la scène A vers la scène B, voir [Ordre du cycle de vie](/fr/essentials/scenes#ordre-du-cycle-de-vie).

::: warning Utilisez toujours `lazy: true` dans les factories de scène
Sans `{ lazy: true }`, `useLayout` dans une factory de scène lève [`CORE:SCENE_SPAWN_IN_FACTORY`](/fr/api/errors#core-scene-spawn-in-factory) : le chargement créerait des acteurs avant l'installation de la scène. Utilisez `lazy: true` et appelez `load()` dans `onEnter`. Le layout se charge et se décharge alors avec le cycle de vie de la scène.
:::

`load()` après la disposition de la scène qui a créé la poignée rejette avec [`CORE:ACTOR_SPAWN_AFTER_SCOPE_END`](/fr/api/errors#core-actor-spawn-after-scope-end) (`reason` `"disposed"`). Pendant qu'une scène `keepAlive` dort sous une autre, il rejette avec `reason` `"asleep"`. Rien n'est créé et `active` reste `false`.

API `LayoutHandle` :

| | |
|---|---|
| `layout.load()` | Activer — spawne tous les acteurs placés. Retourne `Promise<void>`, résolu quand toutes les entités sont vivantes |
| `layout.dispose()` | Désactiver — despawne tous les acteurs placés et détruit les entités qui ne sont pas des acteurs. Déclenche `entity:destroy` pour chacune, ce qui libère leurs corps physiques. Retourne `Promise<void>` |
| `layout.active` | `true` si le layout est chargé |
| `layout.refs` | Record typé de valeurs `PlaceHandle`. `{}` jusqu'à la résolution de `load()` |

## Exemple complet — HUD de jeu

Un acteur HUD qui met à jour le score et la santé, placé dans un layout qui persiste entre les scènes :

```ts check
// src/actors/hud.ts
import { defineComponent, Types } from '@gwenjs/core'
import { defineActor, definePrefab } from '@gwenjs/core/actor'
import { onUpdate, useComponent } from '@gwenjs/core/system'

declare function renderHUD(state: { score: number; health: number }): void

const HUDData = defineComponent({
  name: 'HUDData',
  schema: { score: Types.i32, health: Types.i32 },
  defaults: { score: 0, health: 100 },
})
const HUDPrefab = definePrefab([{ def: HUDData, defaults: { score: 0, health: 100 } }])

export const HUDActor = defineActor(HUDPrefab, () => {
  const data = useComponent(HUDData)

  onUpdate(() => {
    renderHUD({ score: data.score, health: data.health })
  })

  return {
    setScore:  (n: number) => { data.score  = n },
    setHealth: (n: number) => { data.health = n },
  }
})

// src/layouts/game-layout.ts
import { defineLayout, placeActor, useLayout } from '@gwenjs/core/actor'

export const GameLayout = defineLayout(() => {
  const hud = placeActor(HUDActor, { at: [0, 0] })
  return { hud }
})

// src/scenes/game-scene.ts
import { defineScene, onEnter, onExit } from '@gwenjs/core/scene'

export const GameScene = defineScene('game', () => {
  const layout = useLayout(GameLayout, { lazy: true })

  onEnter(async () => {
    await layout.load()

    // Mettre à jour le HUD une fois le layout chargé — via refs.api
    const newScore = 10
    layout.refs.hud.api.setScore(newScore)
  })
  onExit(async ()  => await layout.dispose())
})
```

## Layout vs Scène

| | Layout | Scène |
|---|---|---|
| **Persistance** | Survit aux transitions de scènes | Se charge/décharge par scène |
| **Systèmes** | — | S'exécutent pendant que la scène est active |
| **Acteurs** | Placés via `placeActor` | Enregistrés via `useActor` |
| **Cas d'usage** | HUD, barres de menu, UI globale | États du jeu, logique de niveau |

## Résumé de l'API

| | |
|---|---|
| `defineLayout(factory)` | Déclarer une couche d'UI persistante |
| `placeActor(def, options?)` | Placer un acteur — retourne `PlaceHandle<API>` |
| `placeGroup(options?)` | Créer une entité d'ancrage transform uniquement — retourne `PlaceHandle<void>` |
| `placePrefab(def, options?)` | Placer une entité prefab — retourne `PlaceHandle<void>` |
| `useLayout(def, options?)` | Obtenir le handle de contrôle du layout (`{ lazy }` pour différer le chargement, `{ chunkSize }` pour spawner progressivement) |
| `layout.load()` | Activer le layout (`Promise<void>`) |
| `layout.dispose()` | Désactiver le layout (`Promise<void>`) |
| `layout.active` | `true` si le layout est chargé |
| `layout.refs` | Record typé des handles placés |
| `handle.api` | API publique de l'acteur. Lève [`CORE:ACTOR_SPAWN_PENDING`](/fr/api/errors#core-actor-spawn-pending) quand elle est lue dans une boucle de chunks ouverte avant que la factory ne s'exécute |
| `handle.moveTo([x, y])` | Fixer la position locale de l'entité (`[x, y, z]` en 3D) |
| `handle.despawn()` | Despawner cette entité |

## Étapes suivantes

- **[Scènes](/fr/essentials/scenes)** — Comment les scènes fonctionnent avec les layouts.
- **[Acteurs](/fr/essentials/actors)** — Construire les acteurs d'UI placés dans votre layout.
- **[Prefabs](/fr/essentials/prefabs)** — Définir la disposition des composants pour vos acteurs.
