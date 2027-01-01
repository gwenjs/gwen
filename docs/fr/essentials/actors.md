---
title: Acteurs
description: Objets de jeu composables et basés sur des instances, avec leur propre entité et cycle de vie.
---

# Acteurs

Un **acteur** est un objet de jeu composable basé sur des instances. Chaque instance possède une seule entité ECS et exécute ses propres crochets de cycle de vie. Les acteurs sont définis avec `defineActor()` et déclarés dans les scènes via `useActor()`.

::: info Auto-imports
Dans un projet GWEN, les composables sont disponibles sans aucune ligne `import` — le framework génère les déclarations de types globaux au moment du build. Vous écrivez `defineActor(...)`, `onStart(...)`, `useTransform()` directement, sans import.

Deux groupes nécessitent un import explicite :
```ts check
import { useHook, emit } from '@gwenjs/core'            // système d'événements
import { onRelease, onReset } from '@gwenjs/core/actor' // hooks de pool uniquement
```
:::

## Setup vs Runtime

Comme les scènes, les acteurs suivent un pattern **déclarer-puis-utiliser**. Le corps de la factory est la *phase de setup* — elle s'exécute une fois par spawn, de manière synchrone. Une factory ou un `onStart` qui lève ne laisse rien derrière lui : l'entité est détruite, `onDestroy` puis `onCleanup` s'exécutent pour ce que la factory a enregistré, les enfants qu'elle a ajoutés sont despawnés (ou rendus à leur pool s'ils sont poolés), et `spawn()` lève l'erreur d'origine. Dans une boucle de chunks ouverte, la factory et son `onStart` s'exécutent à la fermeture de la boucle la plus externe, quand l'entité existe : `spawn()` retourne l'id d'abord, et la nouvelle instance n'a pas d'api d'ici là. `get()` retourne `undefined` quand cette instance est la première. Chaque lecteur dont le type promet l'api lève [`CORE:ACTOR_SPAWN_PENDING`](/fr/api/errors#core-actor-spawn-pending) : l'`api` d'un handle `placeActor` ou `useChildren().add`, une méthode appelée via `useActor`, `getAll()`, l'itérateur et `useActorQuery`. Lisez l'api après la boucle. Pendant que la boucle la plus externe exécute les factories différées, `getAll()`, l'itérateur et `useActorQuery` sautent une instance dont la factory n'a pas encore retourné, comme sur le chemin synchrone : une factory ou un `onStart` ne liste jamais sa propre instance ni un frère plus récent de la même boucle. La position d'un `place*` ou d'un `useChildren().add` est appliquée une fois l'entité créée. Une factory ou un `onStart` qui lève là ne lève pas depuis `spawn()`, donc un `try`/`catch` autour de `spawn()` ne l'attrape pas : l'acteur est despawné et l'erreur est levée depuis le `for...of` à la fermeture de la boucle la plus externe. Plusieurs échecs deviennent une seule `AggregateError` avec le message `Several deferred ops failed`. Les callbacks de frame (`onUpdate`, etc.) sont la *phase d'exécution* — ils s'exécutent à chaque frame tant que l'acteur est vivant.

Un acteur peut se terminer pendant son démarrage : par `despawn` ou `destroyEntity` sur son id, appelé par lui-même, par un gestionnaire d'événement de jeu ou par le gestionnaire `entity:spawn` d'une autre entité. Dans la factory, c'est une demande : `destroyEntity` retourne `true`, la factory va jusqu'au bout avec l'entité vivante, puis l'acteur se termine comme par `despawn`, et aucun `onFactoryEnd`, `onStart` ni callback de frame ne s'exécute. Dans `onFactoryEnd` ou `onStart`, l'acteur se termine aussitôt et les callbacks suivants ne s'exécutent pas. `spawn()` retourne alors l'id d'une entité morte. Un cleanup qui lève à ce moment lève comme la factory.

```ts check
import { emit } from '@gwenjs/core'
import { defineActor, useTransform } from '@gwenjs/core/actor'
import { onUpdate } from '@gwenjs/core/system'

declare module '@gwenjs/schema' {
  interface GwenRuntimeHooks {
    'enemy:die': () => void
    'enemy:hit': (damage: number) => void
  }
}

export const EnemyActor = defineActor(() => {

  // ── Phase de setup (une fois par spawn) ───────────────────────────
  const transform = useTransform()           // capturer le handle de transform
  let health = 50

  // ── Phase d'exécution (chaque frame) ──────────────────────────────
  onUpdate((dt) => {
    if (health <= 0) emit('enemy:die')
  })
  return { takeDamage: (amount: number) => { health -= amount } }
})
```

Les handles de composables (`useComponent`, `useTransform`, etc.) doivent toujours être capturés dans la phase de setup et utilisés en closure dans les callbacks.

## Les bases

`defineActor(factory)` prend une factory qui configure les crochets de cycle de vie. Chaque spawn reçoit sa propre entité :

```ts check
import { defineActor } from '@gwenjs/core/actor'

export const SparkActor = defineActor(() => ({ bright: true }))
```

`defineActor(prefab, factory)` prend aussi un préfabriqué (disposition des composants). Un préfabriqué sert quand des entités partagent une disposition de composants, quand des requêtes doivent les trouver par composant, ou quand son `init` écrit les props du spawn avant que l'entité existe. `useComponent` en a besoin aussi :

```ts check
import { defineComponent, Types } from '@gwenjs/core'
import { defineActor, definePrefab, onDestroy, onStart } from '@gwenjs/core/actor'

const Health = defineComponent({
  name: 'Health',
  schema: { current: Types.i32, max: Types.i32 },
})
const EnemyPrefab = definePrefab([{ def: Health, defaults: { current: 50, max: 50 } }])

export const EnemyActor = defineActor(EnemyPrefab, () => {
  onStart(() => {
    console.log('spawned')
  })

  onDestroy(() => {
    console.log('destroyed')
  })
})
```

## Déclarer dans une scène

Déclarez l'acteur dans une scène en utilisant `useActor()` — cela l'enregistre et retourne un handle :

```ts check
import { defineComponent, Types } from '@gwenjs/core'
import { defineActor, definePrefab, useActor } from '@gwenjs/core/actor'
import { defineScene, onEnter, onExit } from '@gwenjs/core/scene'

const Health = defineComponent({
  name: 'Health',
  schema: { current: Types.i32, max: Types.i32 },
})
const EnemyPrefab = definePrefab([{ def: Health, defaults: { current: 50, max: 50 } }])
const EnemyActor = defineActor(EnemyPrefab, (props: { hp: number }) => {
  console.log(props.hp)
})

export const GameScene = defineScene('game', () => {
  const enemy = useActor(EnemyActor)

  onEnter(() => { enemy.spawn({ hp: 100 }) })
  onExit(() => enemy.despawnAll()) // explicite — recommandé
})
```

Une fabrique de scène ne doit pas appeler `spawn()` ni `spawnOnce()` d'une poignée `useActor()` : elle lève `CORE:SCENE_SPAWN_IN_FACTORY`. Faites le spawn dans `onEnter`. La même règle refuse `acquire()` d'un pool, `load()` d'un layout et un `useLayout()` qui charge aussitôt : créez acteurs et layouts dans `onEnter`.

Une poignée refuse aussi de créer quand sa portée est finie. Un minuteur ou une promesse qui appelle `spawn()` ou `spawnOnce()` après le départ de la scène lève [`CORE:ACTOR_SPAWN_AFTER_SCOPE_END`](/fr/api/errors#core-actor-spawn-after-scope-end) avec `reason` `"disposed"`, et rien n'est créé. Pendant qu'une scène `keepAlive` dort sous une autre, le même appel lève avec `reason` `"asleep"`. `usePrefab().spawn()`, `useChildren().add()` et `load()` d'un layout suivent la règle. Une nouvelle entrée de la scène crée une nouvelle poignée qui fonctionne. Arrêtez les minuteurs dans `onExit`.

::: info Cleanup automatique à la sortie de scène
Un handle `useActor()` créé dans la factory d'une scène enregistre un filet de sécurité. Dans `onExit`, ses instances sont vivantes, avant et après un `await` : `onExit(() => save(hero.hp))` lit le héros. Quand une navigation quitte la scène, il despawn les instances que ce handle a créées et qui sont encore vivantes, y compris celles créées dans `onExit`, après le dernier `onExit` et avant le retrait des systèmes de la scène. À `engine.stop()`, elles prennent fin avec les cleanups de la scène. Un pool sans `scope` demandé avec `useActorPool()` suit le même ordre. Les instances créées par un autre handle, ou créées sans handle, ne sont pas touchées. Un handle créé dans un système ou dans le setup d'un plugin libère ses instances quand son propre scope est détruit, pas à la sortie de scène. Vous n'avez pas besoin d'un `onExit` explicite pour l'exactitude.

Cependant, si des instances sont encore vivantes après `onExit` quand une navigation quitte la scène, GWEN émet un avertissement dev (nécessite `engine.debug: true` dans `gwen.config.ts`) :

```
[auto-cleanup] 2 instance(s) of "EnemyActor" were not despawned before scene exit
— cleaned up automatically. Add onExit(() => actor.despawnAll()) to silence this warning.
```

Ajoutez l'appel explicite `onExit(() => actor.despawnAll())` pour faire taire l'avertissement et rendre l'intention de cleanup visible dans le code.
:::

## API de l'ActorHandle

`useActor()` retourne un `ActorHandle` combiné avec l'API publique de l'acteur :

| Méthode | Description |
|---|---|
| `spawn(props?, place?)` | Créer une instance, retourne l'ID d'entité (`bigint`). Sans props : `spawn(place?)`, voir [Générer à un emplacement](#generer-a-un-emplacement) |
| `spawnOnce(props?)` | Générer seulement s'aucune instance vivante n'existe |
| `despawn(id)` | Supprimer une instance spécifique |
| `despawnAll()` | Supprimer toutes les instances vivantes |
| `count()` | Nombre d'instances éveillées |
| `get()` | API publique de la première instance éveillée (`undefined` si aucune) |
| `getAll()` | API publique de toutes les instances éveillées |

Un acteur endormi est ignoré : `count()`, `get()`, `getAll()`, `for...of` et les méthodes publiques de la poignée ne le voient pas. Un acteur est endormi quand son pool l'a relâché (de la fin de la frame de son `release()` jusqu'à `acquire()`), ou quand son propre scope a été mis en pause (`scope.pause()`, jusqu'à `scope.resume()`). Pour reprendre un acteur que vous avez mis en pause, gardez l'API que sa factory a retournée et appelez dessus votre méthode de reprise : la poignée ne trouve plus l'acteur. Une scène couverte ou endormie n'endort pas ses acteurs dans ce sens : on les trouve toujours.

`engine.destroyEntity(id)` sur l'entité d'un acteur fait ce que fait `despawn(id)`, et retourne `true`.

## Trouver l'acteur d'une entité

Un contact donne un ID d'entité. `useActorLookup` redonne son acteur :

```ts check
import { defineActor, definePrefab, useActorLookup } from "@gwenjs/core/actor";
import { onContact } from "@gwenjs/physics2d";

const Enemy = defineActor(definePrefab([]), () => ({ hit: (damage: number) => damage }));
export const Bullet = defineActor(definePrefab([]), () => {
  const enemies = useActorLookup(Enemy);
  onContact((other) => enemies.get(other)?.hit(1));
});
```

`get(id)` vaut `undefined`, et `has(id)` vaut `false`, pour un acteur détruit, un acteur endormi (son pool l'a relâché, ou son scope a été mis en pause), un acteur en attente (sa factory attend une boucle de chunks), un acteur d'une autre définition et une entité qui n'est pas un acteur. Voir [`useActorLookup`](/fr/api/core#useactorlookup-def).

## Les traits

Le héros d'un paquet blesse l'ennemi d'un autre : il ne connaît pas sa définition. Un trait dit ce qu'un acteur sait faire. `defineTrait` le déclare, `useTrait` le donne dans une factory, et `useTraitOf` le demande par ID d'entité :

```ts check
import { defineActor, definePrefab, defineTrait, useTrait, useTraitOf } from "@gwenjs/core/actor";
import { onContact } from "@gwenjs/physics2d";

// La seule valeur que le héros et les ennemis partagent.
export const Damageable = defineTrait<{ hit(damage: number): void }>("damageable");

export const Slime = defineActor(definePrefab([]), () => {
  let hp = 3;
  useTrait(Damageable, { hit: (damage) => void (hp -= damage) });
});

export const Hero = defineActor(definePrefab([]), () => {
  const damageable = useTraitOf(Damageable);
  onContact((other) => damageable(other)?.hit(1));
});
```

`damageable(id)` est l'objet donné à `useTrait`, ou `undefined` pour un acteur sans le trait, une entité qui n'est pas un acteur, un acteur détruit, un acteur endormi (son pool l'a relâché, ou son scope a été mis en pause) et un acteur en attente. Deux traits de même nom sont deux traits. Un acteur peut en avoir plusieurs. Donner deux fois le même trait garde le dernier.

Utilisez `useActorLookup` quand vous connaissez la définition, et un trait quand vous ne la connaissez pas.

Un trait demande d'abord un contact. Quand les groupes de collision de deux paquets ne se rencontrent pas, liez-les avec `linkGroups` : voir [Groupes de collision](/fr/physics/physics2d-composables#groupes-de-collision).

## Props

Passez des données typées lors de la génération. Les props de `spawn()` arrivent d'abord à l'`init` du prefab. Un acteur prend le type des props de son prefab, et peut l'étendre avec `&`. Voir [Données de spawn avec `init`](/fr/essentials/prefabs#donnees-de-spawn-avec-init).

```ts run
import assert from 'node:assert/strict'
import { defineComponent, Types } from '@gwenjs/core'
import { defineActor, definePrefab, onStart, useActor, useTransform } from '@gwenjs/core/actor'
import { useComponent } from '@gwenjs/core/system'

const Health = defineComponent({ name: 'PropsHealth', schema: { current: Types.i32 } })
const order: string[] = []
const read: number[] = []

type EnemyProps = { hp: number }

const EnemyPrefab = definePrefab([Health], {
  init: (p: EnemyProps, set) => {
    order.push('init')
    set(Health, { current: p.hp })
  },
})

const EnemyActor = defineActor(EnemyPrefab, (props: EnemyProps & { speed: number }) => {
  order.push('factory')
  const health = useComponent(Health)
  const { x, y } = useTransform().world
  read.push(props.speed, health.current, x, y)

  onStart(() => {
    order.push('onStart')
  })
})

await engine.use(EnemyActor.plugin)

engine.run(() => {
  useActor(EnemyActor).spawn({ hp: 50, speed: 2 }, { at: [10, 20] })
})

assert.deepEqual(order, ['init', 'factory', 'onStart'])
assert.deepEqual(read, [2, 50, 10, 20])
```

`spawn()` s'exécute dans cet ordre :

1. La garde de portée : une factory de scène, ou une portée terminée ou endormie, refuse le spawn.
2. L'`init` du prefab.
3. L'entité est créée.
4. Les lignes de composants sont ajoutées.
5. La pose est écrite, si `set.at`, `set.at3d` ou l'emplacement en donne une.
6. La factory de l'acteur.
7. Ses callbacks `onStart`.

Une erreur dans la garde ou dans `init` ne crée rien. Dans une boucle de chunks ouverte, la factory et `onStart` s'exécutent plus tard : voir [Setup vs Runtime](#setup-vs-runtime).

La factory lit les props en argument, les valeurs écrites par `init` avec `useComponent`, et la pose avec `useTransform()`.

## Générer à un emplacement

`spawn()` prend un emplacement facultatif, de type `SpawnPlace`. L'emplacement est écrit avant la factory : la factory et `onStart` le lisent avec `useTransform()`. Dans une factory, `useTransform().world` est la pose monde, même sous un `parent`.

| L'acteur | Appel |
|---|---|
| prend des props | `spawn(props, place?)` |
| n'a pas d'`init` et sa factory n'a aucun paramètre | `spawn(place?)` |
| a un `init` qui ne déclare aucune prop | `spawn(undefined, place)` |
| n'a pas d'`init` et le paramètre de sa factory est facultatif ou a une valeur par défaut | `spawn(props?, place?)`, emplacement seul `spawn(undefined, place)` |

| Champ | Valeur |
|---|---|
| `at` | `[x, y]`, ou `[x, y, z]` en 3D. `z` demande `set.at3d` dans l'`init` du prefab, ou un acteur sans prefab sur un moteur 3D. Sinon il est ignoré et un build de dev avertit une fois |
| `rotation` | Angle en radians |
| `scale` | Un nombre, ou `[scaleX, scaleY]` |
| `parent` | Un objet avec un `entityId`. `at` est alors relatif au parent |

L'emplacement l'emporte sur `set.at`, champ par champ. Il l'emporte de même sur `set.at3d`.

Un acteur sans prefab n'a pas besoin de `set.at3d`. Sur un moteur 3D, un `at` de trois nombres lui donne un nœud 3D et aucun nœud 2D. `rotation` est un angle autour de z. `scale` et `parent` s'appliquent aussi, et le parent doit avoir un transform 3D. Le handle de `placeActor` ou de `useChildren().add` le déplace avec `moveTo([x, y, z])`. Un jeu 2D sur un moteur 3D donne deux nombres.

```ts run
import assert from 'node:assert/strict'
import { defineActor, useActor, useTransform3D } from '@gwenjs/core/actor'

let height = 0
const RockActor = defineActor(() => {
  height = useTransform3D().world.z
})

await engine.use(RockActor.plugin)
engine.run(() => useActor(RockActor).spawn({ at: [1, 2, 3] }))

assert.equal(height, 3)
```

```ts run
import assert from 'node:assert/strict'
import { defineComponent, Types } from '@gwenjs/core'
import { defineActor, definePrefab, useActor, useTransform } from '@gwenjs/core/actor'

const Hp = defineComponent({ name: 'PlaceHp', schema: { hp: Types.i32 } })
const read: number[][] = []
const readPlace = () => {
  const { x, y } = useTransform().world
  read.push([x, y])
}

const CrateActor = defineActor(definePrefab([Hp]), readPlace)

const DoorPrefab = definePrefab([Hp], { init: (_, set) => set(Hp, { hp: 5 }) })
const DoorActor = defineActor(DoorPrefab, readPlace)

const TurretPrefab = definePrefab([Hp], { init: (p: { hp: number }, set) => set(Hp, p) })
const TurretActor = defineActor(TurretPrefab, readPlace)

for (const actor of [CrateActor, DoorActor, TurretActor]) await engine.use(actor.plugin)

engine.run(() => {
  useActor(CrateActor).spawn({ at: [10, 20] })
  useActor(DoorActor).spawn(undefined, { at: [30, 40] })
  useActor(TurretActor).spawn({ hp: 20 }, { at: [50, 60] })
})

assert.deepEqual(read, [[10, 20], [30, 40], [50, 60]])
```

Un argument seul n'est l'emplacement que si le prefab n'a pas d'`init`, la factory n'a aucun paramètre et l'objet ne porte que des champs de `SpawnPlace`. Sinon, ce sont les props. Ajoutez plus tard des props à un acteur, et `spawn({ at })` devient une erreur de type : écrivez `spawn(props, { at })`. Un paramètre avec une valeur par défaut ne compte pas : `factory.length` vaut 0. Sur `(p: { scale?: number } = {})`, `spawn({ scale: 2 })` compile, mais l'objet est lu comme l'emplacement : la factory reçoit `{}` et l'entité est agrandie 2 fois. `(p?: { scale?: number })` l'évite : l'objet est alors les props.

```ts run
import assert from 'node:assert/strict'
import { defineComponent, Types } from '@gwenjs/core'
import { defineActor, definePrefab, useActor, useTransform } from '@gwenjs/core/actor'

const Tag = defineComponent({ name: 'DefaultPropsTag', schema: { v: Types.f32 } })
const Plain = definePrefab([Tag])

let got: { scale?: number } | undefined
const DefaultActor = defineActor(Plain, (p: { scale?: number } = {}) => {
  got = p
})

let kept: { scale?: number } | undefined
const OptionalActor = defineActor(Plain, (p?: { scale?: number }) => {
  kept = p
})

let childX = () => 0
const ChildActor = defineActor(Plain, () => {
  const transform = useTransform()
  childX = () => transform.world.x
})

for (const actor of [DefaultActor, OptionalActor, ChildActor]) await engine.use(actor.plugin)

engine.run(() => {
  const entityId = useActor(DefaultActor).spawn({ scale: 2 })
  useActor(ChildActor).spawn({ at: [5, 0], parent: { entityId } })
  useActor(OptionalActor).spawn({ scale: 2 })
})
await engine.advance(1 / 60)

assert.deepEqual(got, {})
assert.equal(childX(), 10)
assert.deepEqual(kept, { scale: 2 })
```

Enveloppez toujours l'appel, comme dans `places.map((place) => handle.spawn(place))`. `map` passe aussi l'index et le tableau. Sur une poignée `spawn(place?)`, `places.map(handle.spawn)` compile et ignore chaque emplacement. Sur les autres, c'est une erreur de type.

`spawnOnce()` ne prend pas d'emplacement.

## API publique

Retournez un objet depuis la factory pour exposer des méthodes sur le handle :

```ts check
import { defineComponent, Types } from '@gwenjs/core'
import { defineActor, definePrefab, useActor } from '@gwenjs/core/actor'

const Health = defineComponent({
  name: 'Health',
  schema: { current: Types.i32, max: Types.i32 },
})
const EnemyPrefab = definePrefab([{ def: Health, defaults: { current: 50, max: 50 } }])

export const EnemyActor = defineActor(EnemyPrefab, (props: { hp: number }) => {
  let hp = props.hp

  return {
    takeDamage: (n: number) => { hp -= n },
    getHp: () => hp,
  }
})

// Dans un système ou une scène :
const enemy = useActor(EnemyActor)
enemy.get()?.takeDamage(10)     // première instance vivante
for (const e of enemy.getAll()) e.takeDamage(5)  // toutes les instances
```

## Hooks de frame

Les acteurs supportent les mêmes phases de frame que les systèmes :

```ts check
import { defineComponent, Types } from '@gwenjs/core'
import { defineActor, definePrefab } from '@gwenjs/core/actor'
import { onAfterUpdate, onBeforeUpdate, onRender, onUpdate } from '@gwenjs/core/system'

const Health = defineComponent({
  name: 'Health',
  schema: { current: Types.i32, max: Types.i32 },
})
const PlayerPrefab = definePrefab([{ def: Health, defaults: { current: 50, max: 50 } }])

export const PlayerActor = defineActor(PlayerPrefab, () => {
  onBeforeUpdate((dt) => { /* lire l'entrée */ })
  onUpdate((dt)       => { /* appliquer le mouvement */ })
  onAfterUpdate((dt)  => { /* post-traitement */ })
  onRender(()         => { /* dessiner */ })
})
```

## Lire les données d'un composant

Utilisez `useComponent(def)` pour obtenir un proxy réactif des champs d'un composant sur cette instance d'acteur :

```ts check
import { defineComponent, Types } from '@gwenjs/core'
import { defineActor, definePrefab } from '@gwenjs/core/actor'
import { onUpdate, useComponent } from '@gwenjs/core/system'

const Health = defineComponent({
  name: 'Health',
  schema: { current: Types.i32, max: Types.i32 },
})
const Velocity = defineComponent({
  name: 'Velocity',
  schema: { x: Types.f32, y: Types.f32 },
})
const PlayerPrefab = definePrefab([
  { def: Health, defaults: { current: 100, max: 100 } },
  { def: Velocity, defaults: { x: 0, y: 0 } },
])

export const PlayerActor = defineActor(PlayerPrefab, () => {
  const health = useComponent(Health)
  const velocity = useComponent(Velocity)

  onUpdate((dt) => {
    if (health.current <= 0) {
      // gérer la mort
    }

    // Écriture de champ unique
    velocity.x += 1

    // Écriture par lot — plus efficace pour plusieurs champs
    health.$set({ current: 80, max: 100 })
  })
})
```

`$set(values)` écrit tous les champs spécifiés en une seule opération — plus efficace que d'écrire les champs un par un lors de la mise à jour de plusieurs valeurs.

## Transformer

Utilisez `useTransform()` pour lire et écrire la transform spatiale de l'acteur :

```ts check
import { defineComponent, Types } from '@gwenjs/core'
import { defineActor, definePrefab, onStart, useTransform } from '@gwenjs/core/actor'
import { onUpdate } from '@gwenjs/core/system'

const Health = defineComponent({
  name: 'Health',
  schema: { current: Types.i32, max: Types.i32 },
})
const PlayerPrefab = definePrefab([{ def: Health, defaults: { current: 50, max: 50 } }])

export const PlayerActor = defineActor(PlayerPrefab, (props: { x: number; y: number }) => {
  const transform = useTransform()
  let vx = 0
  let vy = 0

  onStart(() => {
    transform.setPosition(props.x, props.y)
  })

  onUpdate((dt) => {
    transform.translate(vx * dt, vy * dt)
    console.log(transform.world.x, transform.world.y)
  })
})
```

**Méthodes d'écriture** — mettent à jour la transform locale immédiatement :

| Méthode | Description |
|---|---|
| `translate(dx, dy)` | Déplacer par delta |
| `setPosition(x, y)` | Définir la position locale |
| `rotateTo(angle)` | Définir la rotation locale (radians) |
| `rotate(delta)` | Ajouter un delta à la rotation locale |
| `scaleTo(sx, sy?)` | Définir l'échelle locale (`sy` par défaut `sx`) |
| `teleport(x, y)` | Fixer la position locale et faire sauter le prochain échantillon rendu |

**Propriétés en lecture** — position monde. Pendant `onRender`, `x`, `y`, `rotation` et l'échelle peuvent être un mélange. Voir la note ci-dessous.

| Propriété | Description |
|---|---|
| `world.x`, `world.y` | Position monde. Interpolée pendant `onRender` quand une paire d'historique est installée |
| `world.rotation` | Rotation monde (radians). Même règle que `world.x` |
| `world.scaleX`, `world.scaleY` | Échelle monde, `1` sans transform 2D. Même règle que `world.x`. Sous un parent, un miroir est un `scaleY` négatif : lisez-le avec `world.rotation`, car un parent à `scaleTo(-1, 1)` donne un demi-tour et `scaleY` `-1`, la même image. Le cisaillement d'un parent tourné et non uniforme n'y est pas |
| `worldRaw.x`, `worldRaw.y`, `worldRaw.rotation`, `worldRaw.scaleX`, `worldRaw.scaleY` | Cache monde brut. Jamais interpolé |
| `hasParent` | `true` si attaché à un parent |

**Hiérarchie :**

| Méthode | Description |
|---|---|
| `setParent(handleOrId, keepWorldPos?)` | Attacher à une entité parente |
| `detach(keepWorldPos?)` | Détacher du parent. `detach(true)` garde la position et la rotation monde, pas l'échelle du parent : un miroir du parent disparaît |

::: info Lectures monde pendant le rendu
Hors de `onRender`, `world` est égal à `worldRaw`. Une écriture dans `onUpdate` est publiée au pas suivant, parce que le commit d'historique a lieu avant `engine:update`.
Pendant `onRender`, quand `physicsHz > 0`, `world.x`, `world.y`, `world.rotation`, `world.scaleX` et `world.scaleY` suivent `engine:render(alpha)`. `worldRaw` reste le cache brut.
Un changement de signe d'une échelle, comme `scaleTo(-1, 1)` pour faire demi-tour, est une coupe pour l'acteur et tout ce qu'il porte : ce pas ne glisse pas, position comprise. Une interpolation de l'échelle qui passe par 0 est coupée au pas qui franchit 0. 0 n'a pas de signe : partir de 0 ou y revenir reste mélangé.
`destroyEntity` ne vide pas ce slot d'historique. Abandonnez l'entité sur `entity:destroy`.
:::

## Acteurs enfants

Utilisez `useChildren()` pour qu'un acteur possède un ou plusieurs acteurs enfants. Les
enfants possédés sont automatiquement dépawnés (ou relâchés s'ils sont poolés) lorsque le
parent est dépawné ou relâché.

```ts check
import { defineComponent, Types } from '@gwenjs/core'
import { defineActor, definePrefab, onStart, useChildren } from '@gwenjs/core/actor'

const Health = defineComponent({
  name: 'Health',
  schema: { current: Types.i32, max: Types.i32 },
})
const PlayerPrefab = definePrefab([{ def: Health, defaults: { current: 50, max: 50 } }])
const WeaponActor = defineActor(PlayerPrefab, (props: { damage: number }) => {
  console.log(props.damage)
})

export const PlayerActor = defineActor(PlayerPrefab, () => {
  const children = useChildren()

  onStart(() => {
    // Spawn un enfant et en prend possession — dépawné avec le parent automatiquement
    const weapon = children.add(WeaponActor, { props: { damage: 10 } })

    // Détacher sans détruire — l'enfant survit au parent
    children.detach(weapon)
  })
})
```

Pour adopter un acteur déjà en vie (ex: une arme ramassée par terre) :

```ts check
import { defineComponent, Types } from '@gwenjs/core'
import { defineActor, definePrefab, onStart, useChildren } from '@gwenjs/core/actor'
import type { PlaceHandle } from '@gwenjs/core/actor'

const Health = defineComponent({
  name: 'Health',
  schema: { current: Types.i32, max: Types.i32 },
})
const PlayerPrefab = definePrefab([{ def: Health, defaults: { current: 50, max: 50 } }])
declare const droppedWeaponHandle: PlaceHandle<unknown>

export const PlayerActor = defineActor(PlayerPrefab, () => {
  const children = useChildren()

  onStart(() => {
    children.adopt(droppedWeaponHandle)
  })
})
```

**Règles de cascade :**

| Événement parent | Enfant poolé | Enfant non-poolé |
|---|---|---|
| `despawn()` | `release()` | `despawn()` |
| `release()` (pool) | `release()` | `despawn()` |
| `detach(child)` | rien | rien |

La cascade est récursive : si un enfant utilise aussi `useChildren()`, ses propres enfants
sont également cascadés.

Si un enfant lève une erreur pendant le despawn de son parent, les autres enfants sont quand
même détruits (ou rendus à leur pool s'ils sont poolés), le parent exécute quand même
`onDestroy`, libère son scope et est détruit, et la première erreur est relancée. Les erreurs
suivantes sont journalisées. Quand la sortie de scène détruit les instances de `useActor()`, la
première erreur est émise sur le bus d'erreurs du moteur.

::: info Ownership vs parent transform
`useChildren()` et `useTransform().setParent()` sont indépendants. L'ownership gouverne le
cycle de vie (qui est dépawné avec qui). Le parent transform gouverne la position spatiale
(dont les coordonnées monde sont relatives à qui). Vous pouvez utiliser les deux ensemble ou
indépendamment.
:::

## Identifiant d'entité

Utilisez `useEntityId()` pendant la factory pour lire l'ID `bigint` de cet acteur. Cet ID n'est pas un index de colonne. Lisez les champs de l'acteur lui-même avec `useComponent`.

```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { useComponent } from "@gwenjs/core/system";

const Health = defineComponent({
  name: "Health",
  schema: { current: Types.i32 },
  defaults: { current: 40 },
});

const PlayerPrefab = definePrefab([{ def: Health, defaults: { current: 40 } }]);

export const PlayerActor = defineActor(PlayerPrefab, () => {
  const health = useComponent(Health);

  return {
    hurt(amount: number) {
      health.current -= amount;
    },
  };
});
```

```ts run
import assert from "node:assert/strict";
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab, useActor } from "@gwenjs/core/actor";
import { useComponent } from "@gwenjs/core/system";

const Health = defineComponent({
  name: "DocsStorageActorHealth",
  schema: { current: Types.i32 },
  defaults: { current: 0 },
});

const Prefab = definePrefab([{ def: Health, defaults: { current: 40 } }]);
let seen = 0;
const Actor = defineActor(Prefab, () => {
  const health = useComponent(Health);
  seen = health.current;
});

await engine.use(Actor.plugin);
engine.run(() => {
  useActor(Actor).spawn();
});
assert.equal(seen, 40);
```

::: info Temps de setup uniquement
`useEntityId()` doit être appelé pendant le corps de la factory synchrone, pas dans un callback.
:::

## Écouter des événements

Utilisez `useHook(name, fn)` pour vous abonner aux événements du moteur ou du jeu. L'abonnement est automatiquement supprimé quand l'acteur est despawné. Si l'acteur est dormant (pool), le handler est silencié (non supprimé).

```ts check
import { defineComponent, Types, useHook } from '@gwenjs/core'
import { defineActor, definePrefab } from '@gwenjs/core/actor'

const Health = defineComponent({
  name: 'Health',
  schema: { current: Types.i32, max: Types.i32 },
})
const HUDPrefab = definePrefab([{ def: Health, defaults: { current: 50, max: 50 } }])
declare function updateScoreDisplay(points: number): void

declare module '@gwenjs/schema' {
  interface GwenRuntimeHooks {
    'enemy:die': () => void
    'score:add': (points: number) => void
  }
}

export const HUDActor = defineActor(HUDPrefab, () => {
  useHook('enemy:die', () => {
    console.log('enemy killed')
  })

  useHook('score:add', (points: number) => {
    updateScoreDisplay(points)
  })
})
```

## Émettre des événements

Utilisez `emit(name, ...args)` pour déclencher des événements depuis un acteur. Tous les handlers enregistrés s'exécutent de manière synchrone avant le retour de `emit`.

```ts check
import { defineComponent, Types } from '@gwenjs/core'
import { defineActor, definePrefab } from '@gwenjs/core/actor'
import { useComponent } from '@gwenjs/core/system'

const Health = defineComponent({
  name: 'Health',
  schema: { current: Types.i32, max: Types.i32 },
})
const EnemyPrefab = definePrefab([{ def: Health, defaults: { current: 50, max: 50 } }])

declare module '@gwenjs/schema' {
  interface GwenRuntimeHooks {
    'enemy:die': () => void
    'enemy:hit': (damage: number) => void
  }
}

import { emit } from '@gwenjs/core'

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

::: tip Déclarez les événements avant d'émettre
`enemy:hit` et `enemy:die` doivent être déclarés avec `defineHooks` pour que `emit` soit typé. Un nom non déclaré est une erreur de compilation. Voir [Hooks](/fr/essentials/hooks).
:::

## Accéder aux services

Utilisez `useService(key)` pour accéder à une valeur fournie par un plugin :

```ts check
import { defineComponent, Types } from '@gwenjs/core'
import { defineActor, definePrefab, onStart } from '@gwenjs/core/actor'
import { useService } from '@gwenjs/core/system'

declare module '@gwenjs/schema' {
  interface GwenProvides {
    audio: { play(name: string): void }
  }
}

const Health = defineComponent({
  name: 'Health',
  schema: { current: Types.i32, max: Types.i32 },
})
const AudioPrefab = definePrefab([{ def: Health, defaults: { current: 50, max: 50 } }])

export const AudioActor = defineActor(AudioPrefab, () => {
  const audio = useService('audio')

  onStart(() => {
    audio.play('spawn')
  })
})
```

## Se libérer ou se terminer

`useSelf()` donne à un acteur son `id` et `release()`. Un acteur d'un pool retourne à son pool à la fin de la frame. Un acteur sans pool se termine tout de suite, comme `destroyEntity(self.id)` : ses enfants partent et `onDestroy` s'exécute une fois. Dans la factory et dans `onStart`, `spawn()` retourne alors l'id d'une entité morte. Voir [Se relâcher soi-même depuis l'acteur](/fr/advanced/actor-pool#se-relacher-soi-meme-depuis-l-acteur).

```ts check
import { defineActor, definePrefab, useSelf } from '@gwenjs/core/actor'
import { onUpdate } from '@gwenjs/core/system'

export const SparkActor = defineActor(definePrefab([]), () => {
  const { release } = useSelf()
  let age = 0
  onUpdate((dt) => {
    age += dt
    if (age > 1) release()
  })
})
```

## Plusieurs comportements

`useStates(first, states)` donne à un acteur plusieurs comportements, un seul à la fois. Chaque état peut avoir `enter`, `update(dt)` et `exit`. `go(name)` change d'état, et `current` le nomme. Cet ennemi patrouille deux secondes, puis poursuit :

```ts check
import { defineActor, definePrefab, useStates } from '@gwenjs/core/actor'
import { useTimer } from '@gwenjs/core/system'
import { useSequence } from '@gwenjs/core/tween'

export const EnemyActor = defineActor(definePrefab([]), () => {
  let distance = 0
  const siren = useSequence([{ wait: 0.5 }, () => console.log('siren')], { repeat: true })

  const enemy = useStates('patrol', {
    patrol: {
      // Ce timer s'arrête quand l'ennemi quitte `patrol`.
      enter: () => {
        useTimer(2, () => enemy.go('chase'))
      },
      update: (dt) => {
        distance += dt
      },
    },
    chase: {
      // La sirène sonne pendant la poursuite.
      enter: () => siren.play(),
      update: (dt) => {
        distance += 3 * dt
      },
      exit: () => siren.reset(),
    },
  })
})
```

- Seul l'état courant est mis à jour.
- Ce que `enter` crée (un `useTimer`, par exemple) s'arrête à `exit`.
- Un `onEnable` ou un `onDisable` créé dans `enter` finit avec son état. Un retour dans le pool appelle encore le `onDisable` de l'état courant.
- Un `onReset`, `onStart` ou `onDestroy` créé dans `enter` ne finit pas avec l'état : créez-le dans la factory.
- Un `onContact` ou un `onContactEnd` créé dans `enter` finit avec l'état. Un contact qui commence dans un état et finit dans le suivant n'appelle pas le `onContactEnd` du premier : pour l'entendre, créez-le dans la factory.
- Créez un corps physique et ses colliders dans la factory, pas dans `enter` ni `exit` (gwen#2343) : là, l'appel lève `PHYSICS:MADE_IN_STATE`. Dans l'état, utilisez `enable()` et `disable()` du handle du corps, ou `enabled` du handle du collider (de chacun de ses `colliders` pour un collider composé). Un contrôleur de personnage n'a ni l'un ni l'autre : appelez `move()` seulement dans les états qui en ont besoin.
- Un joint peut être créé dans `enter` : appelez son `dispose()` dans `exit`. Sinon chaque entrée ajoute un joint de plus, et en 3D le joint reste après un retour dans le pool.
- Un `useSequence` est différent : créez-le dans la factory, `play()` dans `enter`, `reset()` dans `exit`.
- Un `go` appelé dans `enter` ou `exit` attend la mise à jour suivante.
- Un `go` vers l'état courant ne fait rien.
- `exit` s'exécute aussi au retour dans le pool et à la fin de l'acteur.
- Chaque vie dans le pool commence dans le premier état, ou dans celui que `onReset` choisit avec `go`.

## Hooks du cycle de vie du pool

Détruire un acteur poolé (`destroyEntity` ou `despawn`) exécute `onDestroy`, pas `onRelease`, et libère son slot. `pool.release(id)`, ou `useSelf().release()` depuis l'acteur, est la façon de le recycler.

Avec `defineActorPool`, les acteurs sont recyclés plutôt que détruits. Deux hooks supplémentaires gèrent la dormance : `onEnable` (ré-acquisition depuis le pool) et `onDisable` (libération au pool). Utilisez `onReset(props)` pour réinitialiser les données de composants à la ré-acquisition, et `onRelease` pour nettoyer l'état externe (corps physiques, audio, tweens).

```ts check
import { defineComponent, Types } from '@gwenjs/core'
import {
  defineActor,
  definePrefab,
  onDestroy,
  onDisable,
  onEnable,
  onRelease,
  onReset,
  onStart,
} from '@gwenjs/core/actor'

const Health = defineComponent({
  name: 'Health',
  schema: { current: Types.i32, max: Types.i32 },
})
const BulletPrefab = definePrefab([{ def: Health, defaults: { current: 50, max: 50 } }])

export const BulletActor = defineActor(BulletPrefab, () => {
  onStart(()       => { /* première génération seulement */ })
  onReset((props)  => { /* ré-acquis — réinitialisez les données ici */ })
  onEnable(()      => { /* l'acteur est maintenant actif */ })
  onDisable(()     => { /* l'acteur devient dormant */ })
  onRelease(()     => { /* nettoyer physique, audio, tweens */ })
  onDestroy(()     => { /* pool complètement détruit */ })
})
```

Une pause n'est pas un retour dans le pool : `scope.pause()` et `scope.resume()` n'appellent ni `onEnable` ni `onDisable`. Prenez `onEnable` et `onDisable` pour ce qui suit le pool, et le `onStateChange` du scope de l'acteur pour ce qui doit aussi s'arrêter pendant une pause. Ce que crée l'`enter` d'un état de `useStates()` entend la pause comme ce que crée la factory.

```ts check
import { defineActor, definePrefab } from '@gwenjs/core/actor'
import { getCurrentScope } from '@gwenjs/kit'

export const DroneActor = defineActor(definePrefab([]), () => {
  getCurrentScope()?.onStateChange((state) => {
    console.log(state === 'active' ? 'lancer le bourdonnement' : 'couper le bourdonnement')
  })
})
```

`onStateChange` entend aussi un retour dans le pool, un acquire, et une scène couverte ou endormie. Libérer un acteur en pause ne lui dit rien : son état ne change pas.

Voir [Pools d'acteurs](/fr/advanced/actor-pool) pour le guide complet.

## Composables asynchrones

Pour tout callback `onStart` asynchrone, enveloppez-le avec `withAsyncContext`. Sans cela, le contexte moteur et le scope sont perdus après le premier `await` — les composables, hooks et cleanups enregistrés après seront silencieusement ignorés.

```ts check
import { defineComponent, Types } from '@gwenjs/core'
import { defineActor, definePrefab, onStart, useTransform } from '@gwenjs/core/actor'

const Health = defineComponent({
  name: 'Health',
  schema: { current: Types.i32, max: Types.i32 },
})
const PlayerPrefab = definePrefab([{ def: Health, defaults: { current: 50, max: 50 } }])
declare function loadPlayerSprite(): Promise<void>

import { withAsyncContext } from '@gwenjs/core'

const PlayerActor = defineActor(PlayerPrefab, () => {
  onStart(withAsyncContext(async () => {
    await loadPlayerSprite()
    useTransform().setPosition(400, 300)  // ✅ contexte préservé
  }))
})
```

::: info `onEnter` / `onExit` / `onPreload` sont gérés automatiquement
Le plugin Vite instrumente automatiquement les `await` dans les callbacks `onEnter`, `onExit` et `onPreload` — pas besoin de `withAsyncContext` ici. Utilisez `withAsyncContext` pour `onStart` et tous les autres callbacks asynchrones personnalisés.
:::

::: warning Non valide dans les acteurs
- ❌ `useScenes` — les acteurs ne naviguent pas. Utilisez `emit` pour signaler une intention ; gérez la navigation dans un système.
- ❌ `useWasmModule` — API de niveau plugin, pas pour le code de jeu.
:::

## Acteurs vs Systèmes

| | Acteur | Système |
|---|---|---|
| **Portée** | Par instance | Global |
| **Entité** | Possède une entité | Interroge plusieurs entités |
| **Cas d'usage** | Objets de jeu nommés (joueur, boss, HUD) | Logique par lot (mouvement, IA, collision) |
| **État** | Local à l'instance | Global ou par requête |

## Résumé de l'API

| | |
|---|---|
| `defineActor(factory)` | Déclarer un type d'acteur |
| `defineActor(prefab, factory)` | Déclarer un type d'acteur |
| `useActor(def)` | Obtenir un handle typé (dans scène, système ou setup d'acteur) |
| `handle.spawn(props?, place?)` | Générer une instance, à un emplacement |
| `handle.spawnOnce(props?)` | Générer un singleton (sans effet si déjà vivant) |
| `handle.despawn(id)` | Despawner une instance spécifique |
| `handle.despawnAll()` | Despawner toutes les instances vivantes |
| `handle.count()` | Nombre d'instances éveillées |
| `handle.get()` | API publique de la première instance éveillée |
| `handle.getAll()` | API publique de toutes les instances éveillées |
| `useActorLookup(def)` | Trouver l'acteur d'un ID d'entité |
| `defineTrait(name)` | Déclarer ce qu'un acteur sait faire |
| `useTrait(trait, impl)` | Dire ce que cet acteur sait faire (temps de setup) |
| `useTraitOf(trait)` | Demander un trait à l'acteur d'un ID d'entité |
| `useEntityId()` | ID stable `bigint` pour cette instance (temps de setup) |
| `useSelf()` | `id` et `release()` : rendre l'acteur à son pool, ou le terminer (temps de setup) |
| `useStates(first, states)` | Plusieurs comportements, un à la fois : `current` et `go()` (temps de setup) |
| `useComponent(def)` | Proxy réactif du composant — lire/écrire des champs, `$set` pour lot |
| `useTransform()` | Handle de transform spatiale |
| `useChildren()` | Posséder des acteurs enfants — dépawnés/relâchés automatiquement avec le parent |
| `useService(key)` | Accéder à un service fourni par un plugin |
| `useHook(name, fn)` | S'abonner à un événement — `import { useHook } from '@gwenjs/core'` |
| `emit(name, ...args)` | Déclencher un événement — `import { emit } from '@gwenjs/core'` |
| `withAsyncContext(fn)` | Envelopper un callback async pour restaurer le contexte après `await` — `import { withAsyncContext } from '@gwenjs/core'` |
| `onStart(fn)` | S'exécute une fois à la première génération |
| `onDestroy(fn)` | S'exécute à la suppression |
| `onEnable(fn)` | Pool: après ré-acquisition — auto-importé |
| `onDisable(fn)` | Pool: avant libération — auto-importé |
| `onReset(fn)` | Pool: appelé avec de nouvelles props — `import { onReset } from '@gwenjs/core/actor'` |
| `onRelease(fn)` | Pool: nettoyer l'état externe — `import { onRelease } from '@gwenjs/core/actor'` |

## Prochaines étapes

- **[Prefabs](/fr/essentials/prefabs)** — Définir la disposition des composants pour les acteurs.
- **[Scènes](/fr/essentials/scenes)** — Déclarer et contrôler les acteurs depuis une scène.
- **[Hooks](/fr/essentials/hooks)** — Définir des événements typés personnalisés.
- **[Systèmes](/fr/essentials/systems)** — Implémenter la logique par lot sur de nombreuses entités.
