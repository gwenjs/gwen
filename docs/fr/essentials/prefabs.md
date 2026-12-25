---
title: Prefabs
description: Les prefabs définissent la disposition des composants d'une entité. Ce sont les blueprints de données sur lesquels les acteurs s'appuient.
---

# Prefabs

Un **prefab** définit la disposition des composants d'une entité — quels composants elle possède et leurs valeurs initiales. L'usage habituel est de le passer comme premier argument à `defineActor` : le prefab déclare la forme des données, l'acteur y ajoute des hooks de cycle de vie et une API publique.

::: info Auto-imports
Dans un projet GWEN, `definePrefab` et `usePrefab` sont auto-importés — aucune ligne `import` nécessaire.
:::

## Définir un prefab

Utilisez `definePrefab()` pour déclarer un modèle d'entité réutilisable :

**src/prefabs.ts**
```ts check
import { defineComponent, Types } from '@gwenjs/core'
import { definePrefab } from '@gwenjs/core/actor'

export const Position = defineComponent({ name: 'Position', schema: { x: Types.f32, y: Types.f32 } })
export const Velocity = defineComponent({ name: 'Velocity', schema: { vx: Types.f32, vy: Types.f32 } })
export const Health = defineComponent({ name: 'Health', schema: { current: Types.f32, max: Types.f32 } })

export const EnemyPrefab = definePrefab([
  { def: Position, defaults: { x: 0, y: 0 } },
  { def: Velocity, defaults: { vx: 0, vy: 0 } },
  { def: Health,   defaults: { current: 50, max: 50 } },
])
```

## Utiliser un prefab dans un acteur

Passez le prefab comme premier argument à `defineActor`. L'acteur obtient des hooks de cycle de vie, une API publique et un contrôle complet du spawn/despawn — c'est la façon standard de donner vie à un prefab :

**src/enemy.ts**
```ts check
import { defineActor } from '@gwenjs/core/actor'
import { onUpdate, useComponent } from '@gwenjs/core/system'
import { EnemyPrefab, Health } from './prefabs'

export const EnemyActor = defineActor(EnemyPrefab, () => {
  const health = useComponent(Health)

  onUpdate(() => {
    // mouvement, IA, etc.
  })

  return {
    takeDamage: (n: number) => { health.current -= n },
    getHp: () => health.current,
  }
})
```

Puis dans une scène, générez des instances via le handle de l'acteur. Cet acteur ne prend pas de props : `spawn()` ne prend qu'un emplacement :

**src/game-scene.ts**
```ts check
import { defineScene, onEnter, onExit } from '@gwenjs/core/scene'
import { useActor } from '@gwenjs/core/actor'
import { EnemyActor } from './enemy'

export const GameScene = defineScene('game', () => {
  const enemy = useActor(EnemyActor)

  onEnter(() => {
    enemy.spawn({ at: [400, 300] })
    enemy.spawn({ at: [600, 200] })
  })

  onExit(() => enemy.despawnAll())
})
```

L'emplacement est écrit dans le transform avant la factory. Un composant que vous nommez `Position` est votre propre donnée : `set.at` et un emplacement écrivent le transform, pas ce composant.

Voir [Acteurs](/fr/essentials/actors) pour l'API complète des acteurs.

## Composer des prefabs

Une entrée de prefab peut être un composant, un slot `{ def, defaults }` ou un autre prefab. Les entrées s'expansent dans l'ordre. Un seul slot par composant, à sa première place. Les defaults posés plus tard l'emportent. Chaque prefab ne s'expanse qu'une fois : une base listée à nouveau n'annule pas la surcharge d'un prefab dérivé :

```ts check
import { defineComponent, Types } from '@gwenjs/core'
import { definePrefab } from '@gwenjs/core/actor'

const Hp = defineComponent({ name: 'ComposeFrHp', schema: { hp: Types.f32 } })

const Base = definePrefab([{ def: Hp, defaults: { hp: 10 } }])
const Boss = definePrefab([Base, { def: Hp, defaults: { hp: 500 } }])

// Un seul slot pour `Hp`, avec `hp: 500` : `Base` s'expanse une fois, dans `Boss`.
export const BossPrefab = definePrefab([Boss, Base])
```

## Données de spawn avec `init`

Un prefab peut prendre des **props** au moment du spawn. Donnez à `definePrefab` un second argument avec une fonction `init(props, set)`. Elle tourne à chaque spawn d'un acteur de ce prefab, avant que l'entité existe. `set(Composant, patch)` écrit les champs que vous donnez. Les autres champs gardent leurs valeurs par défaut. La fabrique de l'acteur lit les valeurs écrites par `init` :

**src/spawned-enemy.ts**
```ts check
import { defineActor, definePrefab } from '@gwenjs/core/actor'
import { useComponent } from '@gwenjs/core/system'
import { Health, Position, Velocity } from './prefabs'

export type EnemyProps = { x: number; y: number; hp?: number }

export const SpawnedEnemyPrefab = definePrefab(
  [Position, Velocity, { def: Health, defaults: { current: 50, max: 50 } }],
  {
    init: (props: EnemyProps, set) => {
      set(Position, { x: props.x, y: props.y })
      if (props.hp !== undefined) set(Health, { current: props.hp, max: props.hp })
    },
  },
)

export const SpawnedEnemyActor = defineActor(SpawnedEnemyPrefab, (props) => {
  const health = useComponent(Health)
  return { getHp: () => health.current, startX: props.x }
})
```

Annotez les props d'`init` : `init: (p: { x: number }, set) => …`. L'annotation est le type que prend `spawn()`. `set` ne prend que les composants du prefab. Tout autre composant est une erreur de type. `init` est synchrone et n'écrit que par `set`.

Quand un prefab est bâti sur d'autres prefabs, l'`init` de chaque prefab de base tourne d'abord, dans l'ordre de la liste, et une base atteinte deux fois ne tourne qu'une seule fois. L'`init` du prefab lui-même tourne en dernier. Les props du prefab doivent inclure celles de ses bases. Sinon, `definePrefab` donne une erreur de type qui dit `init(props): props must include the base prefab props` :

**src/scout.ts**
```ts check
import { definePrefab } from '@gwenjs/core/actor'
import { Position, Velocity } from './prefabs'

const BasePrefab = definePrefab([Position], {
  init: (p: { x: number }, set) => set(Position, { x: p.x }),
})

export const ScoutPrefab = definePrefab([BasePrefab, Velocity], {
  init: (p: { x: number; vx: number }, set) => set(Velocity, { vx: p.vx }),
})

// `BasePrefab` est atteint deux fois (seul, et dans `ScoutPrefab`) : son `init` tourne une fois.
export const PairPrefab = definePrefab([ScoutPrefab, BasePrefab])
```

Un acteur peut prendre plus de props que son prefab. Étendez les props du prefab avec `&`. La fabrique reçoit les props du prefab plus vos champs, et `spawn()` prend le même type :

**src/boss.ts**
```ts check
import { defineActor } from '@gwenjs/core/actor'
import { onUpdate, useComponent } from '@gwenjs/core/system'
import { Health } from './prefabs'
import { SpawnedEnemyPrefab, type EnemyProps } from './spawned-enemy'

export const BossActor = defineActor(
  SpawnedEnemyPrefab,
  (props: EnemyProps & { onDeath: () => void }) => {
    const health = useComponent(Health)

    onUpdate(() => {
      if (health.current <= 0) props.onDeath()
    })

    return {}
  },
)
```

## Écrire une ligne en place avec `set.row`

`set.row(Component)` retourne la ligne de ce composant. La ligne est pré-remplie avec les valeurs par défaut. Écrivez ses champs en place. Un champ sans défaut n'a pas de valeur utile : écrivez-le. `set.row` se mélange avec `set` : les deux écrivent la même ligne. `set(Component, patch)` reste la forme habituelle. Utilisez `set.row` pour de nombreux spawns par frame.

**src/bolt.ts**
```ts check
import { definePrefab } from '@gwenjs/core/actor'
import { Position, Velocity } from './prefabs'

export const BoltPrefab = definePrefab(
  [
    { def: Position, defaults: { x: 0, y: 0 } },
    { def: Velocity, defaults: { vx: 0, vy: 0 } },
  ],
  {
    init: (p: { x: number; y: number; vx: number }, set) => {
      const position = set.row(Position)
      position.x = p.x
      position.y = p.y
      // `set` fonctionne toujours à côté de `set.row`.
      set(Velocity, { vx: p.vx })
    },
  },
)
```

Ne gardez jamais `set` ni une ligne après le retour d'`init`. Dans un build de développement, le contrôle est complet : après le retour d'`init`, un `set` gardé lève toujours [`CORE:PREFAB_INIT_ASYNC`](/fr/api/errors#core-prefab-init-async), aussi dans l'`init` d'un spawn suivant. En production, il peut encore écrire sans erreur dans l'`init` d'un spawn situé deux spawns ou plus après. Une ligne écrite en retard n'est pas détectée.

## Position de départ avec `set.at`

`set.at(x, y, rotation)` donne à un acteur sa position de départ. Le troisième nombre de `set.at` est un angle en radians, pas z. Il vaut `0` si vous ne le donnez pas. Pour la 3D, utilisez [`set.at3d`](#position-de-depart-en-3d-avec-set-at3d). Le transform 2D est écrit avant la fabrique, donc la fabrique et `onStart` le lisent avec `useTransform()` :

**src/turret.ts**
```ts check
import { defineActor, definePrefab, useTransform } from '@gwenjs/core/actor'
import { Health } from './prefabs'

export const TurretPrefab = definePrefab([Health], {
  init: (p: { x: number; y: number; angle?: number }, set) => set.at(p.x, p.y, p.angle),
})

export const TurretActor = defineActor(TurretPrefab, () => {
  const transform = useTransform()
  return { startX: transform.world.x }
})
```

Le dernier `set.at` l'emporte : celui de votre prefab remplace celui de ses prefabs de base. Sans `set.at`, l'acteur n'a pas de transform tant qu'il n'appelle pas `useTransform()`.

Un emplacement explicite l'emporte sur `set.at`.

`placeActor` et `children.add` écrivent la pose avant la factory de l'acteur. `placePrefab` exécute `init` avec `props` et écrit la pose après les lignes. Pour les trois, un `at` ou un `rotation` explicite l'emporte sur `set.at`, champ par champ. Sans eux, `set.at` reste.

Un emplacement est un objet avec `at`, `rotation`, `scale` et `parent`. `spawn()` et l'`acquire()` d'un pool en prennent un en dernier argument, et suivent la même règle. Le `spawn` d'un acteur écrit la pose avant la factory de l'acteur, et `usePrefab().spawn` après les lignes. À la réutilisation, `acquire` l'écrit avant `onReset`. Un pool d'acteurs applique `set.at` quand il crée une instance et quand il la réutilise.

### Position de départ en 3D avec `set.at3d`

`set.at3d(x, y, z, rotation?)` donne à un acteur sa pose de départ sur un moteur 3D. `rotation` est un quaternion unitaire `{ x, y, z, w }`. C'est l'identité si vous ne le donnez pas. Le transform 3D est écrit avant la fabrique, donc la fabrique le lit avec `useTransform3D()` :

**src/crate.ts**
```ts check
import { defineActor, definePrefab, useTransform3D } from '@gwenjs/core/actor'
import { Health } from './prefabs'

type Turn = { x: number; y: number; z: number; w: number }

export const CratePrefab = definePrefab([Health], {
  init: (p: { x: number; y: number; z: number; turn?: Turn }, set) =>
    set.at3d(p.x, p.y, p.z, p.turn),
})

export const CrateActor = defineActor(CratePrefab, () => {
  const transform = useTransform3D()
  return { startZ: transform.world.z }
})
```

Le troisième nombre de `set.at` est un angle, jamais z. Si `init` appelle `set.at` et `set.at3d`, le dernier appel l'emporte.

Un placement (`placeActor`, `placePrefab`, `useChildren().add`, `spawn`, `acquire`) règle le transform 3D d'un prefab `set.at3d`. `at` prend `[x, y, z]` ; avec `[x, y]`, `z` vaut 0, pas celui de `set.at3d`. `rotation` est un angle autour de z. `scale` et `parent` s'appliquent aussi. Chaque option donnée l'emporte sur `set.at3d`, champ par champ. Le parent doit avoir un transform 3D : `set.at` et `placeGroup` ne donnent qu'un transform 2D, donc un tel parent lève [`CORE:INVALID_PARENT`](/fr/api/errors#core-invalid-parent).

Un pool d'acteurs applique `set.at3d` quand il crée une instance et quand il la réutilise. À la réutilisation, l'échelle est le `scale` de l'emplacement, sinon 1.

Un acteur sans prefab n'a pas besoin de `set.at3d` : un `at` de trois nombres le place en 3D, voir [Générer à un emplacement](/fr/essentials/actors#generer-a-un-emplacement). Un `definePrefab([])` est un prefab : donnez-lui `set.at3d`. Un jeu 2D sur un moteur 3D donne deux nombres.

Sur un moteur physics2d, `set.at3d` lève [`CORE:SPAWN_POSE_3D_UNAVAILABLE`](/fr/api/errors#core-spawn-pose-3d-unavailable) et rien n'est créé.

## Surcharges de spawn

`usePrefab(...).spawn()` ne prend aucune surcharge de champ. `spawn(props, place?)` donne les props à l'`init` du prefab, comme le spawn d'un acteur, et `init` décide des champs qu'elles écrivent. Un prefab sans `init` ne prend que l'emplacement : `spawn(place?)`. Un `init` qui ne déclare aucune prop prend `spawn(undefined, place)` :

**src/spawn.ts**
```ts check
import { usePrefab } from '@gwenjs/core/actor'
import { EnemyPrefab } from './prefabs'
import { SpawnedEnemyPrefab } from './spawned-enemy'

export function spawnEnemies() {
  const enemy = usePrefab(SpawnedEnemyPrefab)

  // Position issue des props, Health reste à ses defaults
  enemy.spawn({ x: 200, y: 300 })

  // Donner plus de santé à cet ennemi
  enemy.spawn({ x: 100, y: 100, hp: 100 })

  // Sans `init` : tous les defaults du prefab, à un emplacement
  usePrefab(EnemyPrefab).spawn({ at: [400, 80] })
}
```

::: tip Defaults du composant vs defaults du prefab
`defineComponent` accepte un champ `defaults` pour des valeurs par défaut au niveau du composant. Les `defaults` du prefab les remplacent, et ce qu'`init` écrit remplace les deux. La chaîne de priorité est : `init` → defaults du prefab → defaults du composant.
:::

## Spawn direct avec `usePrefab`

Pour les entités qui sont des données pures — pas de cycle de vie, pas d'API publique, interrogées uniquement par des systèmes — vous pouvez utiliser `usePrefab()` directement pour obtenir un handle de spawn bas niveau :

**src/obstacle.ts**
```ts check
import { definePrefab, usePrefab } from '@gwenjs/core/actor'
import { Position } from './prefabs'

const ObstaclePrefab = definePrefab([Position], {
  init: (p: { x: number; y: number }, set) => set(Position, { x: p.x, y: p.y }),
})

export function placeObstacle() {
  // Dans une factory d'acteur ou de système :
  const obstacle = usePrefab(ObstaclePrefab)
  const id = obstacle.spawn({ x: 100, y: 200 })
  obstacle.despawn(id)
}
```

La portée qui a créé la poignée possède ce qu'elle génère : les entités sont détruites quand la scène, le système ou l'acteur se termine. Dans une scène, générez depuis `onEnter` : un spawn dans la factory de scène lève [`CORE:SCENE_SPAWN_IN_FACTORY`](/fr/api/errors#core-scene-spawn-in-factory). Une poignée créée hors de toute portée ne possède rien.

C'est un escape hatch pour des cas comme la géométrie statique d'une carte ou l'initialisation de données. **Pour tout ce qui a du rendu, du mouvement ou un cycle de vie, enveloppez-le dans un acteur.**

## Erreurs que vous pouvez rencontrer

| Erreur | Cause | Correctif |
|---|---|---|
| [`CORE:PREFAB_SET_UNKNOWN_COMPONENT`](/fr/api/errors#core-prefab-set-unknown-component) | `set(Component, patch)` ou `set.row(Component)` dans un `init` de prefab a reçu un composant que le prefab n'a pas. À la réutilisation d'un pool, `init` a écrit un composant que le slot n'a plus, car une vie précédente l'a retiré. | Ajoutez le composant à la liste du prefab, ou écrivez-le dans la fabrique de l'acteur. Dans un pool, ne retirez pas les composants du prefab d'un acteur du pool, ou écrivez ce composant dans `onReset` après l'avoir rajouté. |
| [`CORE:PREFAB_INIT_ASYNC`](/fr/api/errors#core-prefab-init-async) | Un `init` de prefab a rendu une promesse, ou son `set` a été appelé après le retour d'`init`. | Déplacez le travail asynchrone dans `onStart`, et écrivez le résultat avec `useComponent`. |
| [`CORE:SPAWN_POSE_3D_UNAVAILABLE`](/fr/api/errors#core-spawn-pose-3d-unavailable) | Un `init` de prefab a appelé `set.at3d(x, y, z)` sur un moteur `physics2d`, qui n'a pas de transform 3D. | Utilisez `set.at(x, y, rotation)` sur un moteur 2D. |

## Résumé de l'API

| Fonction | Description |
|---|---|
| `definePrefab(components)` | Déclarer une disposition de composants |
| `definePrefab(components, { init })` | La même chose, avec des props de spawn : `init` écrit les champs des composants avant que l'entité existe |
| `defineActor(prefab, factory)` | Envelopper un prefab avec cycle de vie et API publique — usage principal |
| `usePrefab(PrefabDef)` | Handle de spawn bas niveau (sans cycle de vie) |
| `handle.spawn(props, place?)` | Créer une entité avec les props d'`init`, à un emplacement, retourne l'ID d'entité |
| `handle.spawn(place?)` | La même chose, pour un prefab sans `init` |
| `handle.despawn(id)` | Supprimer une entité générée |

## Étapes suivantes

- **[Acteurs](/fr/essentials/actors)** — Ajoutez un cycle de vie, une logique de mise à jour et une API publique à votre prefab.
- **[Scènes](/fr/essentials/scenes)** — Enregistrez et contrôlez les acteurs depuis une scène.
- **[Systèmes](/fr/essentials/systems)** — Écrivez une logique par lot sur toutes les entités correspondant aux composants d'un prefab.
