---
title: Hooks
description: Communiquez entre acteurs et systèmes avec des événements typés en utilisant useHook, emit et defineHooks.
---

# Hooks

Le système de hooks de GWEN vous permet à toute partie de votre jeu d'écouter et de déclencher des événements typés — sans références directes entre acteurs, systèmes et plugins. C'est le canal de communication principal pour le code de jeu découplé.

::: info Imports
Dans un projet GWEN, `defineHooks` est auto-importé. Seuls `useHook` et `emit` nécessitent un import explicite :
```ts
import { useHook, emit } from '@gwenjs/core'
```
:::

## Définir les événements en premier

`emit` et `useHook` n'acceptent que les noms déclarés sur `GwenRuntimeHooks`. Un nom non déclaré, y compris une faute de frappe, est une erreur de compilation. `defineHooks()` déclare le contrat. Placez vos déclarations de hooks dans `src/hooks.ts` ou répartissez-les dans des fichiers sous `src/hooks/` :

```ts
// src/hooks/game.ts
export const GameHooks = defineHooks({
  'enemy:die':  (): void => undefined,
  'enemy:hit':  (_damage: number): void => undefined,
  'score:add':  (_points: number): void => undefined,
  'player:die': (): void => undefined,
})
```

::: info Augmentation auto-générée
`gwenHooksPlugin` (inclus dans `@gwenjs/vite`) scanne `src/hooks.ts` et `src/hooks/*.ts` et génère automatiquement le bloc `declare module '@gwenjs/schema'` dans `.gwen/types/hooks.d.ts`. Vous n'écrivez jamais ce bloc à la main. Seule une constante exportée liée à `defineHooks` est typée : `export const X = defineHooks(...)`, ou `const X = defineHooks(...)` suivi de `export { X }`. Un export par défaut ne l'est pas.
:::

`defineHooks` retourne le même objet. Une clé qui n'est pas `namespace:action`, ou qui utilise un espace de noms réservé au cœur, lève `GwenHookNameError` (`CORE:HOOK_NAME_INVALID`) à l'exécution. Le plugin Vite écrit cette carte sur `GwenRuntimeHooks`. Ensuite, un mauvais nom ou un mauvais type d'argument est une erreur de compilation dans chaque acteur, système et plugin.

## Écouter des événements

Utilisez `useHook(name, fn)` à l'intérieur d'une fabrique de système, acteur ou scène pour vous abonner à un événement. L'abonnement est nettoyé automatiquement quand le contexte se termine.

```ts
import { useHook } from '@gwenjs/core'

export const ScoreSystem = defineSystem(() => {
  let score = 0

  useHook('enemy:die', () => {
    score += 100
    console.log('Score:', score)
  })
})
```

`useHook` retourne une fonction de désabonnement que vous pouvez appeler plus tôt si nécessaire :

```ts
const stop = useHook('player:died', () => { ... })
// Plus tard :
stop()
```

## Émettre des événements

Utilisez `emit(name, ...args)` pour déclencher un événement à partir de n'importe quel contexte moteur. Tous les handlers enregistrés s'exécutent de manière synchrone avant que `emit` ne retourne.

```ts
import { emit } from '@gwenjs/core'
import { Health } from './components'

export const EnemyActor = defineActor(EnemyPrefab, () => {
  const health = useComponent(Health)

  return {
    takeDamage: (n: number) => {
      health.current -= n
      emit('enemy:hit', n)
      if (health.current <= 0) emit('enemy:die')
    },
  }
})
```

Les événements émis ici — `enemy:hit` et `enemy:die` — doivent être déclarés dans `defineHooks` au préalable. Un nom non déclaré est une erreur de compilation. `emit` refuse aussi un espace de noms réservé au cœur, à la compilation et à l'exécution.

## Nettoyage automatique

Le nettoyage est automatique et dépend du contexte :

| Contexte | Quand le handler est supprimé |
|---|---|
| Dans `defineSystem` | Quand la scène se termine |
| Dans `defineActor` | Quand l'acteur est despawné |
| Dans `defineScene` | Quand la scène se termine |
| Acteur en dormance de pool | Le handler est silencieux (non supprimé) jusqu'à réactivation |
| Plugin `setup()` | Lors de `engine.unuse(name)` ou `engine.stop()` |

## Convention de nommage

Préfixez les noms d'événements avec un espace de noms :

```ts
'enemy:hit'       // ✅ avec espace de noms
'score:add'       // ✅ avec espace de noms
'hit'             // ❌ trop générique — peut entrer en collision
```

Les espaces de noms `engine`, `entity`, `scene`, `plugin`, `actor`, `prefab` et `service` sont réservés. `useHook` peut les écouter. `emit`, ainsi que `engine.hooks.callHook`, `callHookParallel` et `callHookWith` d'un plugin, ne peuvent pas les émettre. `viewport`, `camera`, `physics` et `physics3d` appartiennent aux paquets du framework : déclarez ces hooks dans le paquet, pas avec `defineHooks`.

## Événements intégrés

| Événement | Args | Quand |
|---|---|---|
| `engine:init` | — | Une fois, après la configuration de tous les plugins |
| `engine:start` | — | Une fois, au démarrage de la boucle de frame |
| `engine:stop` | — | Une fois, à l'arrêt du moteur |
| `engine:state-change` | `{ from, to, reason }` | Une fois par vraie transition du cycle de vie |
| `engine:tick` | `dt: number` | Chaque début de frame |
| `engine:afterTick` | `dt: number` | Après chaque pas de simulation |
| `engine:before-update` | `dt: number` | Avant la physique |
| `engine:update` | `dt: number` | Phase de mise à jour principale |
| `engine:after-update` | `dt: number` | Après la phase de mise à jour |
| `engine:render` | `alpha: number` | Une fois par frame d'affichage |
| `entity:spawn` | `id` | `createEntity` ou `bulkSpawnWithTransforms` a créé cet id |
| `entity:destroy` | `id: EntityId` | `destroyEntity` ou `layout.dispose()` a détruit cet id |
| `scene:enter` | `name, params?` | Scène activée |
| `scene:beforeLeave` | `name` | Avant la désactivation de la scène |
| `scene:leave` | `name` | Scène désactivée |
| `scene:transition:leave` | `{ from, to }` | Avant l'animation de sortie |
| `scene:transition:enter` | `{ from, to }` | Après l'animation d'entrée |
| `scene:preload` | `{ from, to, progress }` | Pendant le préchargement de la scène suivante. Les handlers tournent en parallèle |
| `scene:preload:progress` | `{ from, to, progress }` | `0` d'abord, puis l'agrégat ; `1` seulement quand chaque handler a réussi |
| `actor:enable` | `entityId` | Ré-acquisition d'un acteur du pool |
| `actor:disable` | `entityId` | Relâchement d'un acteur du pool |
| `engine:error` | `EngineErrorPayload` | Erreur de frame non gérée |

## Résumé de l'API

| | |
|---|---|
| `defineHooks(map)` | Déclarer un contrat d'événement typé |
| `InferHooks<T>` | Mapper le résultat de `defineHooks` à la forme `GwenRuntimeHooks` |
| `useHook(name, fn)` | S'abonner à un événement ; retourne une fonction de désabonnement |
| `emit(name, ...args)` | Déclencher un événement de manière synchrone |

## Étapes suivantes

- **[Systèmes](/fr/essentials/systems)** — Utiliser `useHook` dans un contexte système.
- **[Acteurs](/fr/essentials/actors)** — Utiliser `useHook` et `emit` dans les acteurs.
- **[Hooks avancés](/fr/advanced/hooks)** — Approfondissement : internes des hooks, priorités, hooks asynchrones.
