---
title: Hooks et événements
description: S'abonner aux événements du cycle de vie du moteur et aux événements de jeu avec nettoyage automatique.
---

# Hooks et événements

Les hooks sont un moyen de réagir à des moments spécifiques dans la vie de votre jeu — quand le moteur démarre, quand un événement de jeu personnalisé se déclenche. N'importe quelle partie de votre code peut s'abonner à ces moments sans couplage étroit, et les abonnements se nettoient automatiquement quand votre acteur ou système se termine.

## Pourquoi les hooks ?

Les systèmes traitent les données chaque frame. Mais parfois, vous devez réagir à un *moment spécifique* plutôt que de vérifier une condition à chaque tick. Le joueur a-t-il perdu ? Un plugin s'est-il enregistré ?

Les hooks découplent ces réactions. Au lieu de coder en dur « quand le jeu démarre, faire X », vous déclarez « je veux écouter engine:start et faire X » — et si l'écouteur est supprimé, l'abonnement disparaît automatiquement. Pas de nettoyage manuel. Pas de références qui traînent.

## useHook()

L'API principale est `useHook()`. Appelez-la à l'intérieur d'un contexte moteur actif pour vous abonner à un événement :

```typescript
import { useHook } from '@gwenjs/core'
import { defineSystem } from '@gwenjs/core/system'

export const LoggingSystem = defineSystem(() => {
  useHook('engine:start', () => {
    console.log('Game started!')
  })
})
```

Le handler reçoit des arguments correspondant à la signature de l'événement. Pour `engine:tick`, le delta time.

### Nettoyage automatique

Quand vous appelez `useHook()` à l'intérieur d'un contexte de cycle de vie — une factory d'acteur, un système ou une configuration de plugin — l'abonnement est automatiquement supprimé quand le contexte se termine. Pas d'appels de désabonnement nécessaires.

Dans un **acteur** :

```typescript
import { defineActor } from '@gwenjs/core/actor'
import { useHook } from '@gwenjs/core'
import { PlayerPrefab } from '../prefabs'

export const PlayerActor = defineActor(PlayerPrefab, () => {
  useHook('engine:tick', (dt) => {
    console.log('Frame:', dt)
  })

  // Automatically cleaned up when this actor is despawned
  return {}
})
```
::: info useHook dans un acteur poolé
`useHook()` à l'intérieur d'un acteur gère la dormance du pool automatiquement — le handler est silencieux pendant que l'acteur est dormant et reprend quand il est réactivé. Aucune API supplémentaire n'est nécessaire.
:::

Dans un **système** :

```typescript
import { defineSystem } from '@gwenjs/core/system'
import { useHook } from '@gwenjs/core'

export const TrackingSystem = defineSystem(() => {
  // Automatically cleaned up when the engine stops
})
```

Dans une **configuration de plugin** :

```typescript
import { useHook } from '@gwenjs/core'

export const MyPlugin = {
  name: 'audio',
  setup() {
    useHook('engine:start', () => {
      console.log('Plugin setup complete')
    })
    // Retiré par engine.unuse('audio') ou engine.stop()
  },
}
```

Ou depuis `engine.run()` :

```typescript
engine.run(() => {
  useHook('engine:tick', (dt) => {
    console.log('Running...')
  })
})
```

### Désabonnement manuel

`useHook()` retourne une fonction de désabonnement. Appelez-la pour supprimer l'écouteur plus tôt, avant la fin du contexte :

```typescript
const unsubscribe = useHook('engine:tick', (dt) => {
  if (someCondition) {
    console.log('Stopping listener')
    unsubscribe() // Remove now, don't wait for context cleanup
  }
})
```

## Référence des hooks d'exécution

Ce sont les événements du cycle de vie du moteur auxquels vous pouvez vous abonner. Tous se déclenchent automatiquement ; vous écoutez simplement.

`scene:enter`, `scene:leave`, `scene:stack` et `scene:error` notifient : le runtime appelle chaque écouteur et ne l'attend pas. Un écouteur qui lève une erreur ou rejette va sur le bus d'erreurs (`CORE:PLUGIN_RUNTIME_ERROR`, `context.hook` est le nom du hook) et la navigation continue. Les gates sont attendues : `scene:preload`, `scene:beforeLeave`, `scene:transition:leave` et `scene:transition:enter`. L'événement de `scene:preload` dit dans `kind` ce que sera la scène : `scene`, `modal` ou `passthrough` ([valeurs](../api/core.md#onpreload-cb)).

| Événement | Signature | Se déclenche quand |
|---|---|---|
| `engine:init` | `() => void` | La configuration du moteur se termine, avant le début de la boucle RAF |
| `engine:start` | `() => void` | `engine.start()` appelé ; la boucle RAF commence |
| `engine:stop` | `() => void` | `engine.stop()` appelé ; le nettoyage commence |
| `engine:tick` | `(dt: number) => void` | Chaque frame commence (dt en secondes) |
| `engine:afterTick` | `(dt: number) => void` | Après chaque pas de simulation. Après le rendu quand `physicsHz` vaut 0. Avant le rendu d'affichage en mode fixe. |
| `engine:error` | `(payload: EngineErrorPayload) => void` | La boucle de frames capture une erreur non gérée |
| `entity:spawn` | `(id: EntityId) => void` | `createEntity` ou `bulkSpawnWithTransforms` a créé cet id |
| `entity:destroy` | `(id: EntityId) => void` | `destroyEntity` ou `layout.dispose()` a supprimé cet id |
| `actor:enable` | `(entityId: bigint) => void` | Un acteur du pool est acquis à nouveau. La première acquisition ne le déclenche pas |
| `actor:disable` | `(entityId: bigint) => void` | Un acteur du pool est relâché |
| `plugin:registered` | `(pluginName: string) => void` | La configuration du plugin se termine et s'enregistre |
| `service:provided` | `(event: ServiceChangeEvent) => void` | Une valeur de service est enregistrée. `reason` vaut `install`, `overwrite` ou `hot-replace` (un remplacement du serveur de dev). Pas pour `wasm:bridge`, `logger`, `errors`, `memory`, `transform:2d`, `transform:3d` |
| `service:removed` | `(event: ServiceChangeEvent) => void` | Une valeur de service est retirée ou remplacée. `reason` vaut `unuse`, `stop`, `overwrite` ou `hot-replace` (un remplacement du serveur de dev). `value` est l'ancienne |
| `plugin:error` | `(payload: PluginErrorEvent) => void` | Le hook de cycle de vie du plugin lance et n'est pas récupéré |

## onCleanup()

`useHook()` utilise `onCleanup()` sous le capot. `onCleanup()` est la primitive sous-jacente pour toute logique de nettoyage — pas seulement les hooks.

Utilisez `onCleanup()` pour enregistrer un callback de nettoyage qui se déclenche quand le contexte de cycle de vie actuel se termine. Dans une factory `defineScene`, ce contexte est une entrée de la scène : le callback s'exécute à chaque sortie et à `engine.stop()`. `onExit` s'exécute d'abord, puis les cleanups, avant le teardown de tout plugin, donc les services des plugins sont encore vivants.

Dans une factory d'acteur, ce contexte est l'acteur. Les callbacks s'exécutent une fois quand il prend fin, après ses callbacks `onDestroy`, pendant que les services répondent encore : à `despawn`, à `engine.unuse()` de son plugin, et à `engine.stop()`, qui termine chaque acteur vivant avant `engine:stop`. Un cleanup qui lève n'arrête aucun autre. À `stop()`, chaque despawn signale sa première erreur de cleanup sur `engine.errors` et journalise les suivantes, celles des enfants comprises. `unuse()` signale une seule erreur pour tout le plugin et journalise les autres. Un acteur qu'un autre acteur détient par un handle `useActor()` est à part : quand son détenteur prend fin, à `stop()` ou à `unuse()`, il signale sa propre première erreur de cleanup, avec le hook `scope:dispose` et sans cible. Voir [`onDestroy`](/fr/api/core#ondestroy-cb) pour les acteurs créés entre-temps.

```typescript
import { onCleanup } from '@gwenjs/core'
import { defineActor } from '@gwenjs/core/actor'
import { PlayerPrefab } from '../prefabs'

export const PlayerActor = defineActor(PlayerPrefab, () => {
  const timer = setInterval(() => {
    console.log('Tick')
  }, 1000)

  onCleanup(() => {
    clearInterval(timer) // Called when actor despawns
  })

  return {}
})
```

Écrivez des composables réutilisables en combinant `onCleanup()` avec d'autres APIs :

```typescript
import { onCleanup } from '@gwenjs/core'

// Custom auto-cleanup composable
function useWindowResize(fn: (e: UIEvent) => void) {
  window.addEventListener('resize', fn)
  onCleanup(() => window.removeEventListener('resize', fn))
}

// Works in any lifecycle context
import { defineActor } from '@gwenjs/core/actor'

const MyActor = defineActor(MyPrefab, () => {
  useWindowResize((e) => {
    console.log('Window resized to', e)
  })

  // Auto-removed when the actor despawns
  return {}
})
```

## Événements de jeu personnalisés

Déclarez les événements de votre jeu en un seul endroit. Définissez-les avec `defineHooks()`, augmentez `GwenRuntimeHooks` via la fusion de déclaration TypeScript, et profitez de la sécurité de type complète partout où vous émettez ou écoutez.

### Définition des événements

Créez un fichier partagé avec vos types d'événements personnalisés :

```typescript
// src/hooks.ts
import { defineHooks } from '@gwenjs/core'
import type { InferHooks } from '@gwenjs/core'

export const GameHooks = defineHooks({
  'enemy:hit': (damage: number) => {},
  'enemy:die': (entityId: bigint) => {},
  'player:score': (points: number) => {},
})

// Augment GwenRuntimeHooks for type safety across the project
declare module '@gwenjs/schema' {
  interface GwenRuntimeHooks extends InferHooks<typeof GameHooks> {}
}
```

`defineHooks()` retourne le même objet. Une clé qui n'est pas `namespace:action`, ou qui utilise `engine`, `entity`, `scene`, `plugin`, `actor`, `prefab` ou `service`, lève `GwenHookNameError` (`CORE:HOOK_NAME_INVALID`). `viewport`, `camera`, `physics` et `physics3d` sont une erreur de compilation sur `defineHooks` et ne lèvent pas. Associez-le à `InferHooks` pour plier vos événements personnalisés dans `GwenRuntimeHooks`. `emit` ne peut pas déclencher un espace de noms réservé. Écoutez avec `useHook`.

### Émission d'événements

Appelez `emit()` depuis à l'intérieur d'un acteur ou d'un système pour déclencher un événement :

```typescript
import { emit } from '@gwenjs/core'
import { defineActor } from '@gwenjs/core/actor'
import { EnemyPrefab } from '../prefabs'

export const EnemyActor = defineActor(EnemyPrefab, (props: { hp: number }) => {
  let hp = props.hp

  return {
    takeDamage: (damage: number) => {
      hp -= damage
      emit('enemy:hit', damage)
      if (hp <= 0) {
        emit('enemy:die', BigInt(Date.now()))
      }
    },
  }
})
```

### Écoute des événements

Écoutez depuis un acteur avec `useHook()` :

```typescript
import { useHook } from '@gwenjs/core'
import { HUDPrefab } from '../prefabs'

export const HUDActor = defineActor(HUDPrefab, () => {
  let hits = 0

  useHook('enemy:hit', (damage) => {
    hits++
    console.log(`Hit for ${damage} (total: ${hits})`)
  })

  useHook('enemy:die', (id) => {
    console.log('Enemy eliminated')
  })

  // Automatically cleaned up when the actor despawns
  return {}
})
```

Écoutez depuis un système avec `useHook()` :

```typescript
import { defineSystem } from '@gwenjs/core/system'
import { useHook } from '@gwenjs/core'

export const ScoreSystem = defineSystem(() => {
  let score = 0

  useHook('enemy:die', () => {
    score += 100
    console.log('Score:', score)
  })

  useHook('enemy:hit', (damage) => {
    score += damage
  })

  // Automatically cleaned up when the engine stops
})
```

::: tip Convention de nommage
Préfixez les noms d'événements avec un espace de noms pour éviter les collisions avec les hooks moteur intégrés :

- ✅ `'enemy:hit'`, `'player:die'`, `'ui:open'`
- ❌ `'hit'`, `'die'`, `'open'`

Les hooks intégrés utilisent les préfixes `engine:` et `entity:`, donc tout le reste est sûr, mais l'espace de noms rend l'intention claire.
:::

## Hooks de build

Les hooks de build se déclenchent lors du démarrage du build/serveur de développement dans les environnements Node.js. Ils sont utilisés par les modules pour s'intégrer à la configuration Vite ou effectuer une configuration avant le chargement du jeu.

**Les hooks de build sont uniquement Node.js** — ils ne se déclenchent pas dans le navigateur.

| Événement | Se déclenche quand |
|---|---|
| `build:before` | Avant l'exécution de toute configuration de module |
| `build:done` | Tous les modules ont été configurés ; le build est complet |
| `module:before` | La configuration d'un module unique est sur le point de s'exécuter |
| `module:done` | La configuration d'un module unique se termine |
| `vite:extendConfig` | Un module étend la configuration de Vite |

Utilisez-les dans `gwen.config.ts` :

```typescript
// gwen.config.ts
import { defineConfig } from '@gwenjs/app'

export default defineConfig({
  hooks: {
    'build:before': () => {
      console.log('Build starting')
    },
    'build:done': () => {
      console.log('Build complete')
    },
  }
})
```

Ou s'abonnez depuis la configuration `setup()` d'un module :

```typescript
import { defineGwenModule } from '@gwenjs/kit/module'

export default defineGwenModule({
  meta: { name: 'my-module' },
  setup(_opts, gwen) {
    gwen.hook('build:done', () => {
      console.log('Module initialized')
    })
  }
})
```

## Résumé de l'API

| Symbole | Description |
|---|---|
| `useHook(event, handler)` | S'abonner à un événement moteur ou personnalisé (nettoyage automatique à la fin du contexte ; silencieux pendant la dormance pool) |
| `onCleanup(fn)` | Enregistrer un callback de nettoyage dans le contexte de cycle de vie actif |
| `defineHooks(map)` | Déclarer un contrat d'événements typé (retourne le même objet à l'exécution) |
| `InferHooks<T>` | Aide de type pour extraire les signatures d'événements d'une carte retournée par `defineHooks()` |
| `emit(event, ...args)` | Déclencher un événement depuis à l'intérieur d'un acteur ou d'un système |
| `GwenRuntimeHooks` | L'interface de tous les événements du cycle de vie du moteur (augmentée par les plugins et les événements personnalisés via la fusion de déclaration) |
