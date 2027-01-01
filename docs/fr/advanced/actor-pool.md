---
title: Pool d'acteurs
description: Réutiliser les instances d'acteurs au lieu de les détruire pour réduire la pression GC et les coûts d'allocation.
---

# Pool d'acteurs

Dans la plupart des jeux, certains acteurs sont créés et détruits très fréquemment : ennemis,
projectiles, particules, effets de coup. Allouer une nouvelle entité ECS à chaque spawn génère
une pression GC et des ralentissements de frame imprévisibles. **Le pool d'acteurs** résout ce
problème en réutilisant un ensemble fixe d'entités au lieu de les détruire et recréer.

## Le problème

Chaque appel à `spawn()` alloue une `ActorInstance` en mémoire, ajoute des composants à l'ECS
et exécute la factory function. Quand `despawn()` est appelé, l'entité est détruite et tout son
état est libéré. Pour les acteurs à haute fréquence, ce cycle constant alloc/libération gaspille
du CPU et sollicite le ramasse-miettes.

```ts check
import { useActor, type ActorDefinition } from '@gwenjs/core/actor'
import { defineSystem, onUpdate } from '@gwenjs/core/system'

declare const BulletActor: ActorDefinition<{ speed: number }, void>
declare const shooting: boolean

// ❌ Chaque tir alloue une nouvelle entité — pression GC constante
export const ShootingSystem = defineSystem('ShootingSystem', () => {
  const bullets = useActor(BulletActor)

  onUpdate(() => {
    if (shooting) {
      const id = bullets.spawn({ speed: 800 })
      // bullets.despawn(id) plus tard — retour à la case départ à chaque frame
    }
  })
})
```

## La solution : `defineActorPool`

Un pool maintient un nombre fixe d'entités en vie. Quand on en "despawn" une, elle devient
**dormante** au lieu d'être détruite. Le prochain appel à `acquire()` réutilise un slot dormant.
Après préchauffage, cette réutilisation garde l'entité. Ce qu'une réutilisation alloue par acteur dépend de votre code : voir [Données de spawn sans déchet](#donnees-de-spawn-sans-dechet). Un acteur réutilisé ne se rend jamais depuis sa pose précédente : la réutilisation aligne l'historique de son propre nœud de transform sur la pose que `onReset` fixe. `onReset` lit la nouvelle pose : celle de `set.at`, sous l'emplacement de cet `acquire()`. L'échelle locale 2D revient à 1, ou à celle de l'emplacement : une échelle posée dans la factory doit être posée de nouveau dans `onReset`.
`useQuery` ignore les entités dormantes du pool.
`useActor()` ne voit que les acteurs en cours d'utilisation : son `count()`, son `get()`, son `getAll()`, `for...of` et ses méthodes publiques ignorent un acteur dormant.
`isEntityDormant(engine, id)` de `@gwenjs/core` indique si une entité est dormante. Elle passe
à `true` à la fin de la frame du `release()`. Un acteur de pool a besoin d'au moins un
composant pour que le pool le marque dormant. Un build dev journalise
[`CORE:ACTOR_POOL_NO_COMPONENT`](/fr/api/errors#core-actor-pool-no-component) une fois par pool,
quand ce pool relâche un acteur sans composant.

```ts check
// pools/BulletPool.ts
import { defineActorPool, type ActorDefinition } from '@gwenjs/core/actor'

declare const BulletActor: ActorDefinition<{ speed: number }, void> // actors/BulletActor.ts

export const BulletPool = defineActorPool(BulletActor, { size: 200 })
```

## Intégration avec les scènes

Appelez `useActorPool()` dans une factory `defineScene`. Il installe le pool dans la scène,
enregistre le nettoyage à la sortie, et **retourne le pool** pour que vous puissiez le passer
aux systèmes qui en ont besoin. Un acteur demande le sien.

```ts check
import type { GwenPlugin } from '@gwenjs/core'
import { defineScene, onEnter, useSystem } from '@gwenjs/core/scene'
import { useActor, useActorPool, type ActorDefinition, type ActorPool, type ActorPoolDefinition } from '@gwenjs/core/actor'

type BulletProps = { speed: number }
declare const BulletPool: ActorPoolDefinition<BulletProps, void> // pools/BulletPool.ts
declare const ShootingSystem: (pool: ActorPool<BulletProps, void>) => GwenPlugin
declare const PlayerActor: ActorDefinition<void, void> // actors/PlayerActor.ts

export const GameScene = defineScene('game', () => {
  const player = useActor(PlayerActor)
  const bulletPool = useActorPool(BulletPool)

  useSystem(ShootingSystem(bulletPool))

  onEnter(() => {
    player.spawnOnce()
    // bulletPool.acquire() est prêt ici — tous les plugins sont installés
  })
  // bulletPool.destroyAll() est appelé automatiquement à la sortie de la scène,
  // sauf si le pool est défini avec scope: 'global'
})
```

::: tip La définition n'est pas le pool
`defineActorPool()` retourne une définition avec un `plugin` et un `actorName`. Elle n'a pas
de `acquire()`. `useActorPool()` est le seul moyen d'obtenir le handle qui acquiert et libère —
passez ce handle aux systèmes. Un acteur demande le sien.

Dans une factory de scène, `useActorPool()` installe aussi le pool. Sans `scope`, les acteurs du
pool finissent avec le niveau quitté, même si le niveau suivant demande le même pool. Avec
`scope: 'global'` ou un `CustomScope`, ils survivent aux changements de scène. Voir
[Propriétaires](#proprietaires-et-acquire-apres-la-fin-du-scope). Dans tout autre contexte moteur (`engine.run()`, le `setup()` d'un plugin, un système),
il retourne seulement le handle et n'enregistre rien. Hors d'un moteur, il lève
`CORE:OUTSIDE_ENGINE_CONTEXT`.

Chaque moteur qui installe la définition obtient son propre runtime de pool : ses propres slots,
compteurs et hooks. Un release dans un moteur ne touche jamais un autre, et `useActorPool()`
retourne le handle du moteur courant. Appeler `acquire()` sur la définition sans moteur courant
ne marche que si un seul moteur l'a installée. Avec deux moteurs, il lève
`CORE:OUTSIDE_ENGINE_CONTEXT` ; avec aucun, il lève `CORE:ACTOR_PLUGIN_NOT_READY` : utilisez le
handle que `useActorPool()` a retourné.
:::

## Passer le pool aux systèmes

Les systèmes qui ont besoin de spawner ou relâcher des acteurs poolés reçoivent le pool via
injection de dépendances — le pattern standard des paramètres `defineSystem` :

```ts check
// systems/ShootingSystem.ts
import { defineSystem, onUpdate } from '@gwenjs/core/system'
import type { ActorPool } from '@gwenjs/core/actor'

type BulletProps = { speed: number }
declare const triggerPressed: boolean
declare const player: { x: number; y: number }

export const ShootingSystem = defineSystem(
  'ShootingSystem',
  (bulletPool: ActorPool<BulletProps, void>) => {
    onUpdate(() => {
      if (triggerPressed) {
        try {
          bulletPool.acquire({ speed: 800 }, { at: [player.x, player.y] })
        } catch {
          // Pool épuisé — tir ignoré
        }
      }
    })
  },
)
```

```ts check
// GameScene.ts
import type { GwenPlugin } from '@gwenjs/core'
import { useActorPool, type ActorPool, type ActorPoolDefinition } from '@gwenjs/core/actor'
import { defineScene, useSystem } from '@gwenjs/core/scene'

type BulletProps = { speed: number }
declare const BulletPool: ActorPoolDefinition<BulletProps, void>
declare const ShootingSystem: (pool: ActorPool<BulletProps, void>) => GwenPlugin

export const GameScene = defineScene('game', () => {
  const bulletPool = useActorPool(BulletPool)
  useSystem(ShootingSystem(bulletPool))  // pool injecté en argument
})
```

## Acquérir depuis un acteur

Un acteur qui acquiert appelle `useActorPool(BulletPool)` dans sa factory. Gardez aussi l'appel dans la scène : c'est lui qui installe le pool, celui de l'acteur n'installe rien. La scène et l'acteur possèdent alors le pool ensemble, donc les balles restent quand l'acteur se termine.

```ts check
import { useHook } from '@gwenjs/core'
import { defineActor, definePrefab, useActor, useActorPool, type ActorPoolDefinition } from '@gwenjs/core/actor'
import { defineScene, onEnter } from '@gwenjs/core/scene'

declare module '@gwenjs/schema' {
  interface GwenRuntimeHooks {
    'player:shoot': (x: number, y: number) => void
  }
}

type BulletProps = { speed: number }
declare const BulletPool: ActorPoolDefinition<BulletProps, void> // pools/BulletPool.ts

export const ShooterActor = defineActor(definePrefab([]), () => {
  const bullets = useActorPool(BulletPool)
  useHook('player:shoot', (x, y) => {
    try {
      bullets.acquire({ speed: 800 }, { at: [x, y] })
    } catch {
      // Pool épuisé — tir ignoré
    }
  })
})

export const GameScene = defineScene('game', () => {
  useActorPool(BulletPool) // installe le pool
  const shooter = useActor(ShooterActor)

  onEnter(() => void shooter.spawnOnce())
})
```

## Cycle de vie d'un acteur dans un pool

Ajoutez `onRelease` et `onReset` à côté de vos hooks lifecycle existants :

```ts check
import { defineComponent, Types } from '@gwenjs/core'
import { defineActor, definePrefab, onDestroy, onRelease, onReset, onStart, useEntityId } from '@gwenjs/core/actor'
import { onUpdate } from '@gwenjs/core/system'

const Velocity = defineComponent({ name: 'BulletVelocity', schema: { vx: Types.f32, vy: Types.f32 } })
declare const sounds: { stop(id: bigint): void }

// `init` s'exécute à chaque acquire : il écrit les données de ce tir. L'emplacement donne la pose.
const BulletPrefab = definePrefab([{ def: Velocity, defaults: { vx: 0, vy: 0 } }], {
  init: (p: { speed: number; direction: number }, set) => {
    set(Velocity, { vx: p.speed * Math.cos(p.direction), vy: p.speed * Math.sin(p.direction) })
  },
})

export const BulletActor = defineActor(BulletPrefab, () => {
  const id = useEntityId()
  let age = 0

  onStart(() => {
    // Appelé une fois au premier spawn
  })

  onUpdate((dt) => {
    age += dt
  })

  onRelease(() => {
    // Appelé quand retourné au pool — nettoyer l'état externe
    sounds.stop(id)
  })

  onReset(() => {
    // Appelé à chaque réutilisation, après l'écriture des lignes et de la pose.
    // La factory ne se relance pas : remettez ses variables à zéro ici.
    age = 0
  })

  onDestroy(() => {
    // Appelé uniquement lors de pool.destroyAll() ou à l'arrêt du moteur
  })
})
```

| Hook | Quand il est appelé |
|---|---|
| `onStart` | Premier spawn uniquement |
| `onRelease` | Chaque libération : `pool.release(id)` ou `useSelf().release()` |
| `onReset` | Chaque `pool.acquire(props)` sur un slot réutilisé |
| `onDestroy` | `pool.destroyAll()`, arrêt du moteur, `destroyEntity(id)` ou `despawn(id)` |

`onEnable` s'exécute à chaque réutilisation et `onDisable` à chaque libération. `scope.pause()` et `scope.resume()` n'appellent ni l'un ni l'autre : voir [Hooks du cycle de vie du pool](/fr/essentials/actors#hooks-du-cycle-de-vie-du-pool). Celui créé dans le `enter` d'un état de `useStates()` finit avec cet état.

Une réutilisation suit quatre règles. Les lignes, la pose et l'échelle 2D sont alors celles d'un spawn neuf avec les mêmes props et le même emplacement :

1. `init` s'exécute de nouveau.
2. Les lignes du prefab que le slot porte encore sont réinitialisées : défauts des composants, défauts du prefab, puis `init`.
3. `onReset` voit la nouvelle pose : celle de `set.at`, sous l'emplacement.
4. L'échelle locale 2D vaut 1, ou celle de l'emplacement.

Deux exceptions :

- Un champ sans défaut, sur un composant que `init` n'écrit pas, garde sa dernière valeur.
- Un composant du prefab retiré pendant la vie précédente reste absent.

Sans `set.at`, sans `set.at3d` et sans `at` ni `rotation` dans l'emplacement, les nœuds 2D et 3D du slot reviennent à l'origine, sans rotation. L'échelle 3D reste. Une pose posée par la factory ne revient pas : utilisez `set.at` ou `onReset`. Le nœud 3D revient aussi à l'origine avec un `at` ou une `rotation`, sauf si `set.at3d`, ou un `at` de trois nombres sur un acteur sans prefab, le place.

Un acteur sans prefab fait exception pour l'échelle 3D. Dès que son slot a reçu un `at` de trois nombres, une vie suivante avec deux nombres, ou aucun, remet son nœud 3D en 0,0,0, sans rotation, à l'échelle 1.

La pose vient de l'emplacement, les autres données d'`init`. Gardez `onReset` pour ce que ni l'un ni l'autre ne fait.

Si `init` écrit un composant retiré, `acquire()` lève [`CORE:PREFAB_SET_UNKNOWN_COMPONENT`](/fr/api/errors#core-prefab-set-unknown-component) avant toute écriture : aucun callback ne s'exécute, `stats()` ne change pas et le slot reste disponible. Le slot est gardé : le prochain `acquire()` dont `init` écrit ce composant lève de nouveau. Dans un pool, ne retirez pas les composants du prefab d'un acteur du pool, ou écrivez ce composant dans `onReset` après l'avoir rajouté.

Si un callback `onReset` ou `onEnable` lève une erreur pendant `acquire()`, `onDisable` puis `onRelease` s'exécutent pour défaire ce que l'acquire avait commencé, le slot retourne au pool dormant et disponible, et `acquire()` relance l'erreur d'origine. `stats()` ne change pas et `pool:acquire` ne se déclenche pas.

Si un callback `onDisable` ou `onRelease` lève une erreur pendant un release appliqué en fin de frame, les autres callbacks s'exécutent quand même, le slot retourne au pool dormant et disponible, et `pool:release` se déclenche. L'erreur est émise sur le bus d'erreurs du moteur (`CORE:PLUGIN_RUNTIME_ERROR`, source `pool:<name>`) et le pool continue de libérer à la frame suivante.

Si un enfant lève une erreur pendant le release de son parent, les autres enfants sont quand même relâchés ou détruits, le slot du parent retourne au pool dormant et disponible, et l'erreur suit la même règle qu'une erreur de callback.

Si un release ou un despawn lève une erreur pendant `destroyAll()`, tous les autres slots sont quand même détruits, les compteurs du pool sont remis à zéro, et `destroyAll()` relance la première erreur. Quand le pool appelle lui-même `destroyAll()` (`engine:stop`, sortie de scène), l'erreur est émise sur le bus d'erreurs du moteur.

Un acteur actif d'un pool détruit ailleurs (`destroyEntity`, un `despawn`, un scope détruit) exécute `onDestroy` et libère son slot : `stats().active` baisse et aucun callback de release ne s'exécute. Quand un callback du pool termine son propre acteur, les callbacks suivants ne s'exécutent pas. Depuis `onReset` ou `onEnable`, `acquire()` retourne alors l'id mort, ne compte rien et ne déclenche pas `pool:acquire`. Un acteur neuf qui se termine pendant son démarrage fait de même : `acquire()` retourne l'id mort, comme depuis `onReset`.

## Données de spawn sans déchet

Donnez à un acteur de pool ses données de spawn avec l'`init` de son prefab. `init` s'exécute à chaque `acquire()`, pour un acteur neuf ou réutilisé. Avec [`set.row`](/fr/essentials/prefabs#ecrire-une-ligne-en-place-avec-set-row), `init` écrit la ligne en place et ne construit aucun objet de patch. Donnez sa pose avec un [emplacement](#acquerir-a-un-emplacement). Gardez un seul objet de props et un seul emplacement, et changez leurs champs avant chaque `acquire()`. Lisez les données dans les composants, pas dans `props` : l'objet change au tir suivant.

```ts check
import { defineComponent, Types } from '@gwenjs/core'
import { defineActor, defineActorPool, definePrefab, type ActorPool } from '@gwenjs/core/actor'

const Shot = defineComponent({ name: 'PoolShotData', schema: { speed: Types.f32, damage: Types.f32 } })

type ShotProps = { speed: number; damage: number }

const ShotPrefab = definePrefab([Shot], {
  init: (p: ShotProps, set) => {
    const row = set.row(Shot)
    row.speed = p.speed
    row.damage = p.damage
  },
})

export const ShotPool = defineActorPool(defineActor(ShotPrefab, () => {}), { size: 200 })

// Un seul objet de props et un seul emplacement, réutilisés à chaque tir.
const shot = { speed: 800, damage: 1 }
const at: [number, number] = [0, 0]
const place = { at }

export function fire(pool: ActorPool<ShotProps, void>, x: number, y: number, damage: number) {
  shot.damage = damage
  place.at[0] = x
  place.at[1] = y
  return pool.acquire(shot, place)
}
```

Le contrôle d'allocation mesure un acteur sans callback, avec des champs numériques et un objet de props réutilisé. Avec `set.row`, un acteur réutilisé n'ajoute aucun octet. Un littéral de patch dans `init` (`set(Position, { x: p.x })`) alloue pour chaque acteur. La frame du moteur alloue encore une petite quantité fixe, avec ou sans pool. Le contrôle mesure `set.row` et l'emplacement séparément. Le contrôle mesure les deux lignes d'`init`, `set.row` et le patch, sur un build de production. Un build de développement alloue pour chaque `init`.

## Se relâcher soi-même depuis l'acteur

`useSelf()` donne à un acteur son propre handle. `self.release()` rend l'acteur à son pool, par exemple quand il sort de l'écran : il n'a pas besoin du pool dans ses props.

La libération compte à la fin de la frame, demandée depuis la factory, `onStart`, `onReset`, `onEnable`, `onUpdate` ou une boucle de chunks. D'ici là l'acteur reste actif. Sans pool, `release()` termine l'acteur tout de suite, comme `destroyEntity(self.id)` : ses enfants partent et `onDestroy` s'exécute une fois. Un acteur en pause peut aussi se relâcher lui-même, et sa vie suivante n'est pas en pause.

```ts check
import { defineComponent, Types } from '@gwenjs/core'
import { defineActor, defineActorPool, definePrefab, useActorPool, useSelf, useTransform } from '@gwenjs/core/actor'
import { defineScene, onEnter } from '@gwenjs/core/scene'
import { onUpdate } from '@gwenjs/core/system'

// Un composant, pour que le pool puisse rendre dormante une balle relâchée.
const Bullet = defineComponent({ name: 'PoolSelfRelease', schema: { damage: Types.f32 } })

export const BulletActor = defineActor(definePrefab([Bullet]), () => {
  const self = useSelf()
  const transform = useTransform()

  onUpdate(() => {
    if (transform.world.y < 0) self.release()
  })
})

export const BulletPool = defineActorPool(BulletActor, { size: 200 })

export const GameScene = defineScene('game', () => {
  const pool = useActorPool(BulletPool)

  onEnter(() => {
    pool.acquire({ at: [0, 100] })
  })
})
```

Un second appel dans la même vie ne change rien. Un appel une fois la vie finie ne fait rien, et un build de développement avertit. Un enfant d'un pool qui se libère quitte son parent : son prochain propriétaire n'est pas relâché avec ce parent.

La factory s'exécute une fois par slot, donc le handle est le même dans chaque vie. Un appel qu'un ancien code (un `setTimeout`) fait une fois le slot réveillé ne se distingue pas d'un appel de la nouvelle vie : utilisez `useTimer`, que la libération annule. Un timer créé dans la factory ne sert que la première vie.

## Acquérir à un emplacement

`acquire()` prend les arguments de `spawn()` : `acquire(props, place?)`, ou `acquire(place?)` sans `init` ni paramètre de factory. Voir [Générer à un emplacement](/fr/essentials/actors#generer-a-un-emplacement). Gardez un seul objet d'emplacement et changez `place.at[0]` avant chaque `acquire()` :

```ts run
import assert from 'node:assert/strict'
import { defineComponent, Types } from '@gwenjs/core'
import { defineActor, defineActorPool, definePrefab, useActor, useActorPool, useTransform } from '@gwenjs/core/actor'

const Damage = defineComponent({ name: 'PoolPlaceDamage', schema: { value: Types.f32 } })
const BulletActor = defineActor(definePrefab([Damage]), (_props: { speed: number }) => {
  const transform = useTransform()
  return { x: () => transform.world.x }
})
const BulletPool = defineActorPool(BulletActor, { size: 8 })

await engine.use(BulletActor.plugin)
await engine.use(BulletPool.plugin)
const pool = engine.run(() => useActorPool(BulletPool))

const shot = { speed: 800 }
const at: [number, number] = [0, 0]
const place = { at }

for (const x of [10, 20, 30]) {
  place.at[0] = x
  pool.acquire(shot, place)
}

const xs = engine.run(() => useActor(BulletActor).getAll().map((bullet) => bullet.x()))
assert.deepEqual(xs, [10, 20, 30])
```

L'emplacement est lu pendant l'appel : vous pouvez changer l'objet ensuite.

Le `scale` et le `parent` d'un emplacement durent une vie. La réutilisation suivante remet l'échelle à 1 et détache ce parent, sauf si son propre emplacement en donne un.

Au premier `acquire()` d'un slot, un `setParent` dans la factory l'emporte sur `place.parent`. À la réutilisation, `place.parent` le remplace. Après une vie avec un parent d'emplacement, une réutilisation sans parent donne une racine : la factory ne se relance pas. Utilisez l'un ou l'autre.

Enveloppez l'appel, comme dans `places.map((place) => pool.acquire(place))`. Sur un pool `acquire(place?)`, `places.map(pool.acquire)` compile et ignore chaque emplacement. Sur les autres pools, c'est une erreur de type.

Le contrôle d'allocation mesure un objet d'emplacement réutilisé qui ne porte que `at`, en nombres entiers, en 2D, sur un prefab sans `init` et un acteur sans callback. Dans ce cas, un acteur réutilisé n'ajoute aucun octet.

## Intégration physique

Un corps créé par un composable physique (`useDynamicBody`, `useKinematicBody`,
`useStaticBody`) suit le pool tout seul. Une libération sort le corps de la simulation. Une
acquisition le remet après `onReset`, à la pose du transform de l'acteur. N'écrivez aucun code
physique. Les corps 2D de `useDynamicBody`, `useKinematicBody` et `useStaticBody` ne sont pas retirés à une libération : ils restent gelés
jusqu'à l'acquisition suivante.
Une acquisition 3D garde ce corps : ses joints, son contrôleur de personnage et les colliders ajoutés par le service (comme le font les composables de collider) restent. Une acquisition 2D construit un nouveau corps : ce que le service avait ajouté à l'ancien disparaît.

Un corps démarre à l'emplacement de l'`acquire()`, au repos. Trois exceptions :

- `initialPosition` du corps remplace la position et la rotation de l'emplacement.
- `initialRotation` du corps remplace la rotation de l'emplacement.
- Un corps dynamique 3D démarre avec ses options de vitesse initiale, quand il en a.

```ts check
import { defineActor, defineActorPool, definePrefab, type ActorPool } from '@gwenjs/core/actor'
import { useBoxCollider, useDynamicBody } from '@gwenjs/physics2d'

const EnemyActor = defineActor(definePrefab([]), () => {
  useDynamicBody()
  useBoxCollider({ w: 50, h: 50 })
})

export const EnemyPool = defineActorPool(EnemyActor, { size: 50 })

export function spawnEnemy(pool: ActorPool<void, void>, x: number, y: number) {
  return pool.acquire({ at: [x, y] }) // le corps démarre ici, au repos
}
```

## Statistiques et monitoring

```ts check
import type { ActorPool } from '@gwenjs/core/actor'

declare const bulletPool: ActorPool<{ speed: number }, void>

bulletPool.stats()
// {
//   size: 200,        — capacité maximale
//   active: 47,       — slots actuellement acquis
//   available: 153,   — slots dormants prêts à la réutilisation
//   peakActive: 91,   — pic historique (utile pour dimensionner le pool)
//   acquireCount: 842 — acquisitions terminées depuis la création du pool
// }
```

`peakActive` est la métrique la plus utile pour calibrer `size` : jouez une session complète,
puis réglez `size` sur `peakActive + 20%` de marge de sécurité.

## Typer un paramètre pool

Deux niveaux de précision selon le besoin :

```ts check
import type { ActorPool } from '@gwenjs/core/actor'

type BulletProps = { speed: number }

// Pool quelconque — quand les props concrètes n'ont pas d'importance
function logStats(pool: Pick<ActorPool<unknown, unknown>, 'stats'>) {
  console.log(pool.stats())
}

// Pool typé — quand tu appelles acquire() avec des props spécifiques
function spawnBullet(pool: ActorPool<BulletProps, void>) {
  pool.acquire({ speed: 800 }, { at: [0, 0] })
}
```

`BulletPool` est une définition, pas un pool : `typeof BulletPool` n'a pas de `acquire()`.
Typez un paramètre pool avec `ActorPool<Props, PublicAPI>` et passez-lui la valeur de
`useActorPool(BulletPool)`.

## Hooks observables

Réagissez aux événements du pool depuis l'extérieur :

```ts check
import type { ActorPool } from '@gwenjs/core/actor'

declare const bulletPool: ActorPool<{ speed: number }, void>
declare const spawnRateController: { reduce(): void }
declare const analytics: { track(event: string): void }

bulletPool.hooks.hook('pool:warn',     ({ ratio }) => console.warn('pool sous pression', ratio))
bulletPool.hooks.hook('pool:critical', ({ active, size }) => spawnRateController.reduce())
bulletPool.hooks.hook('pool:acquire',  ({ id }) => analytics.track('bullet-spawn'))
bulletPool.hooks.hook('pool:release',  ({ id }) => analytics.track('bullet-release'))
```

| Hook | Se déclenche quand |
|---|---|
| `pool:acquire` | Juste avant qu'un slot soit retourné à l'appelant. Un premier acquire dans une boucle de chunks ouverte le déclenche à la fin de la boucle, après la factory, et jamais pour un acteur dont la factory lève une erreur, ni pour une réutilisation dont `onReset` ou `onEnable` lève une erreur |
| `pool:release` | Après qu'un slot soit mis en état dormant |
| `pool:warn` | Les slots actifs dépassent `warnThreshold` (défaut 80%) |
| `pool:critical` | Les slots actifs dépassent `criticalThreshold` (défaut 95%) |
| `pool:exhausted` | Tous les slots sont actifs — juste avant le throw |

`stats().acquireCount` compte les acquires terminés et est décrémenté pour un acquire différé qui échoue, tandis que `peakActive` et les hooks de pression (`pool:warn`, `pool:critical`) comptent le slot réservé.

## Épuisement du pool

Quand `acquire()` est appelé et tous les slots sont actifs, une `PoolExhaustedError` est levée.
Le logger du moteur émet aussi un message de niveau `error`. Gérez-le avec un `try/catch` :

```ts check
import { PoolExhaustedError, type ActorPool } from '@gwenjs/core/actor'

declare const bulletPool: ActorPool<{ speed: number }, void>
declare const player: { x: number; y: number }

try {
  bulletPool.acquire({ speed: 800 }, { at: [player.x, player.y] })
} catch (e) {
  if (e instanceof PoolExhaustedError) {
    // Pool plein — ignorer ce spawn ou le mettre en file d'attente
  }
}
```

::: tip Dimensionner le pool
Si l'épuisement se produit régulièrement, augmentez `size`. Si `peakActive` dans `stats()` est
bien inférieur à `size`, réduisez-le. Des événements `pool:warn` fréquents non résolus suggèrent
qu'un appel `release()` est manquant quelque part.
:::

## Allocation paresseuse

Les entités sont allouées à la demande — les `size` premiers appels à `acquire()` créent chacun
une nouvelle entité. Les appels suivants réutilisent des slots dormants. Cela signifie :

- Les N premiers spawns ont un coût d'allocation complet (factory + création d'entité ECS).

Si votre jeu spawne un grand nombre d'acteurs d'un coup au début d'un niveau, envisagez un
préchauffage manuel dans `onEnter` :

```ts check
import type { GwenEngine } from '@gwenjs/core'
import { useActorPool, type ActorPoolDefinition } from '@gwenjs/core/actor'
import { defineScene, onEnter } from '@gwenjs/core/scene'

declare const engine: GwenEngine
declare const BulletPool: ActorPoolDefinition<{ speed: number }, void>

export const GameScene = defineScene('game', () => {
  const bulletPool = useActorPool(BulletPool)

  onEnter(async () => {
    // Pré-remplir le pool avant le gameplay pour éviter les ralentissements
    const ids = Array.from({ length: 50 }, () => bulletPool.acquire({ speed: 800 }))
    for (const id of ids) bulletPool.release(id)
    await engine.advance(1 / 60) // vider la file de releases
  })
})
```

## Scope du cycle de vie

| Scope | Comportement |
|---|---|
| `useActorPool(definition)` dans une scène, sans `scope` | La scène possède le pool. `destroyAll()` quand un propriétaire part et qu'aucun autre ne le garde |
| `scope: 'global'` | Survit aux changements de scène. `destroyAll()` à `engine:stop` |
| `scope: CustomScope` | `onMount` à l'installation, `onUnmount` à l'arrêt. Survit aux changements de scène |
| Aucun (défaut), demandé dans un système, un acteur ou le setup d'un plugin | Le scope demandeur possède le pool. `destroyAll()` quand un propriétaire est détruit et qu'aucun autre ne le garde |
| Aucun (défaut), demandé sans scope | Gestion manuelle de `destroyAll()`. Jamais refusé |

### Propriétaires et `acquire()` après la fin du scope

Un pool sans `scope` appartient à chaque scope qui l'a demandé avec `useActorPool()` : une scène, une zone, un système ou un acteur. Une scène conservée et une scène empilée qui partagent un pool le possèdent toutes deux : la sortie de la scène empilée ne détruit pas les acteurs de la scène conservée. Un acteur du pool n'en est jamais propriétaire.

Un propriétaire ne garde le pool en vie que tant que sa scène est en jeu. Une scène construite et pas encore entrée, ou qui se termine, ne garde rien en vie, pas plus que ce qu'elle possède : ses systèmes, ses zones et ses acteurs. Un plugin, une scène conservée endormie et un acteur créé après un `await` n'ont pas de scène qui se termine : ils gardent le pool en vie. Les acteurs d'un niveau finissent donc quand vous le quittez, même si le niveau suivant demande le même pool.

Un acteur peut survivre à son niveau, par exemple s'il vient d'un pool `scope: 'global'`. Il reste propriétaire des pools qu'il a demandés. Quand un autre propriétaire de ce genre se termine, le pool n'est pas touché. Quand vous quittez un niveau qui a demandé le pool, ses acteurs finissent quand même.

Vous choisissez avec `scope` :

- Sans `scope` : les acteurs finissent avec le niveau quitté.
- `scope: 'global'` : ils survivent aux changements de scène. Pour les terminer lors d'un changement précis, appelez `destroyAll()` dans `onExit`.
- Un `CustomScope` : vos `onMount` et `onUnmount` décident.

Acquérez dans `onEnter`, pas dans `onPreload`. Pendant `onPreload`, le niveau précédent joue encore : un acteur acquis alors, dans un pool sans `scope`, finit avec ce niveau.

Une scène conservée qui partage le pool le garde en vie : les acteurs d'un niveau empilé sur elle restent après ce niveau. Utilisez un pool par niveau, ou appelez `release()` sur les acteurs du niveau dans son `onExit`.

`acquire()` lève [`CORE:ACTOR_SPAWN_AFTER_SCOPE_END`](/fr/api/errors#core-actor-spawn-after-scope-end) seulement quand aucun propriétaire n'est vivant. `reason` vaut `"disposed"` quand tous les propriétaires ont été détruits (le message nomme le dernier), et `"asleep"` tant que tous les propriétaires sont des scènes conservées sous une autre scène. Un propriétaire éveillé suffit pour acquérir. Rien n'est créé quand il lève. Un pool avec `scope: 'global'`, un scope personnalisé, ou jamais demandé sous un scope n'est jamais refusé.

En dev, une sauvegarde qui redéfinit un pool le remplace et détruit les acteurs de l'ancien, même avec `scope: 'global'` ; une scène que vous avez quittée reçoit le nouveau pool à sa prochaine visite. Un pool qu'un code non sauvegardé utilise encore reste en place.

## Référence API

| Export | Depuis |
|---|---|
| `defineActorPool(actor, options)` | `@gwenjs/core/actor` |
| `useActorPool(definition)` → `ActorPool` | `@gwenjs/core/actor` |
| `onRelease(fn)` | `@gwenjs/core/actor` |
| `onReset(fn)` | `@gwenjs/core/actor` |
| `PoolExhaustedError` | `@gwenjs/core/actor` |
| `ActorPool<Props, PublicAPI>` | `@gwenjs/core/actor` |
| `ActorPoolDefinition<Props, PublicAPI>` | `@gwenjs/core/actor` |
| `PoolOptions` | `@gwenjs/core/actor` |
| `PoolStats` | `@gwenjs/core/actor` |
| `PoolHooks` | `@gwenjs/core/actor` |

## Enregistrement manuel du plugin

::: info Automatique avec Gwen
Dans un projet Gwen standard, l'installation des plugins est gérée automatiquement —
`useActorPool()` les enregistre dans `ctx.systems` et le bootstrap Vite appelle `engine.use()`
sur chacun. Vous n'écrivez rien de tout cela vous-même.
:::

Si vous utilisez le moteur directement (setup personnalisé, tests, ou hors d'un projet Gwen
standard), enregistrez le plugin du pool manuellement **après** le plugin de l'acteur :

```ts run
import { defineActor, defineActorPool, definePrefab, useActorPool } from '@gwenjs/core/actor'

const BulletActor = defineActor(definePrefab([]), () => {})
const BulletPool = defineActorPool(BulletActor, { size: 200 })

// main.ts — seulement nécessaire hors d'un projet Gwen standard
await engine.use(BulletActor.plugin)  // l'acteur en premier
await engine.use(BulletPool.plugin)   // puis le pool
const bulletPool = engine.run(() => useActorPool(BulletPool))
```

`BulletPool.plugin` requiert le plugin de l'acteur. L'installer d'abord est obligatoire : sans lui,
`engine.use()` rejette `CORE:PLUGIN_DEPENDENCY_MISSING`. Appeler `acquire()` ou `release()` avant
`engine.use(BulletPool.plugin)` lève `CORE:ACTOR_PLUGIN_NOT_READY`.
Tant que le plugin du pool est installé, `engine.unuse(BulletActor.plugin.name)` rejette
`CORE:PLUGIN_IN_USE`. Désinstallez d'abord le pool.

## Prochaines étapes

- **[Détection de leaks d'acteurs](/fr/advanced/actor-leak-detection)** — Détecter les acteurs qui ne sont jamais despawnés ou relâchés.
- **[Acteurs](/fr/essentials/actors)** — Cycle de vie des acteurs : spawn, despawn et API publique.
- **[Hooks et événements](/fr/advanced/hooks)** — Le système de hooks du moteur utilisé par les événements du pool.
