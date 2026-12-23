---
title: Composants
description: Les composants sont la couche de données de l'ECS de GWEN. Apprenez à les définir et à les utiliser.
---

# Composants

Dans l'ECS de GWEN, **les composants sont des données pures**. Ils contiennent des champs typés mais aucune logique ni méthode. Plusieurs composants s'attachent à la même entité pour la décrire complètement.

::: info Import explicite requis
`defineComponent` et `Types` ne sont pas auto-importés — ils servent à définir vos fichiers de composants, en dehors de tout contexte moteur. Importez-les toujours explicitement :
```ts check
import { defineComponent, Types } from '@gwenjs/core'
```
:::

## Les bases

Utilisez `defineComponent()` pour déclarer un composant avec un schéma typé :

**src/components/gameplay.ts**
```ts check
import { defineComponent, Types } from '@gwenjs/core'

export const Position = defineComponent({
  name: 'Position',
  schema: {
    x: Types.f32,
    y: Types.f32,
  },
})

export const Health = defineComponent({
  name: 'Health',
  schema: {
    current: Types.i32,
    max: Types.i32,
  },
})
```

Les champs numériques sont des tableaux typés contigus dans un chunk. L'indice est la ligne dans ce chunk, pas l'id d'entité. Voir [Modèle de stockage](#modele-de-stockage).

`defineComponent` lève `GwenError` avec le code `CORE:INVALID_COMPONENT_SCHEMA` quand un champ n'est pas un `SchemaType`, et avec le code `CORE:DEFINITION_INCOMPLETE` quand `defineComponent(name)` est appelé sans sa factory. Il ne lève rien pour un second layout d'un nom connu, ni pour le 129e nom. Chaque moteur attribue l'id et vérifie le budget de 128 noms la première fois qu'il utilise un nom. Le 129e nom lève `GwenComponentLimitError` avec le code `CORE:COMPONENT_TYPE_LIMIT_REACHED`. Le budget de 128 noms est par moteur, pas par processus : voir [Limites](/fr/essentials/engine#limites). Un usage ultérieur avec d'autres octets de lanes lève `GwenError` avec le code `CORE:COMPONENT_LAYOUT_INVALID`. Définir à nouveau le même nom avec les mêmes lanes garde l'id de type dans ce moteur, sauf si `unuse` l'a libéré. Les ids de type sont propres à chaque moteur : chaque moteur en attribue un la première fois qu'il voit un nom, donc deux moteurs peuvent donner des ids différents au même composant. Deux moteurs peuvent utiliser un même nom avec des lanes différentes. Les octets de lanes sont les lanes scalaires dans l'ordre des champs : `vec2` / `vec3` / `vec4` / `quat` / `color` comptent pour 2 / 3 / 4 / 4 / 4 lanes f32, et `entity` compte pour 2 lanes u32. Un champ renommé, un réordonnancement de champs aux mêmes lanes, `vec2` à la place de deux `f32`, ou `Types.string` à la place de `Types.persistentString`, garde les mêmes lanes : le moteur l'accepte et réutilise l'id. Les mêmes lanes réutilisent cet id et gardent les octets du premier usage : un champ réordonné n'échange pas les valeurs stockées, et `Types.persistentString` après `Types.string` écrit encore l'id de chaîne dans le pool de scène.

## Types disponibles

| Type | TypeScript | Description |
|---|---|---|
| `Types.f32` | `number` | Flottant 32 bits — positions, rotations, échelles |
| `Types.f64` | `number` | Flottant 64 bits — calculs haute précision |
| `Types.i32` | `number` | Entier signé 32 bits — santé, compteurs, IDs |
| `Types.i64` | `bigint` | Entier signé 64 bits — grands compteurs |
| `Types.u32` | `number` | Entier non signé 32 bits — timers, indices |
| `Types.u64` | `bigint` | Entier non signé 64 bits — grandes valeurs non signées |
| `Types.bool` | `boolean` | Indicateur booléen |
| `Types.string` | `string` | Chaîne internée — à utiliser avec parcimonie, pas pour les chemins critiques |
| `Types.entity` | `{ index: number; generation: number }` | Référence vers une autre entité — `{ index, generation }`, deux lanes u32. Un champ sans défaut, absent du premier `addComponent`, vaut la référence NULL (les deux lanes à 4294967295). Un `addComponent` ultérieur garde la valeur stockée d'une clé qu'il omet |

Choisissez les types avec soin : les types plus petits utilisent moins de mémoire et améliorent l'efficacité du cache.

## Composants marqueurs

Un composant marqueur a un schéma vide — il marque une entité sans stocker de données :

**src/components/tags.ts**
```ts check
import { defineComponent } from '@gwenjs/core'

export const PlayerTag = defineComponent({
  name: 'PlayerTag',
  schema: {},
})

export const DeadTag = defineComponent({
  name: 'DeadTag',
  schema: {},
})
```

Les marqueurs sont utiles pour filtrer les entités dans les requêtes sans stocker de données.

## Valeurs par défaut

Utilisez `defaults` pour déclarer des valeurs initiales pour chaque champ. Elles sont appliquées quand un prefab crée une entité sans override explicite :

```ts check
import { defineComponent, Types } from '@gwenjs/core'

export const Health = defineComponent({
  name: 'Health',
  schema: {
    current: Types.i32,
    max: Types.i32,
  },
  defaults: {
    current: 100,
    max: 100,
  },
})
```

::: tip Les overrides de prefab ont la priorité
Quand un prefab déclare ses propres `defaults`, ils remplacent les `defaults` du composant. Les deux sont remplacés par les valeurs passées à `spawn()`.
:::

## Lire les données dans un système

`useQuery` renvoie un `Query`. Parcourez les chunks, puis les lignes :

```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineSystem, onUpdate, useQuery } from "@gwenjs/core/system";

const Position = defineComponent({
  name: "Position",
  schema: { x: Types.f32, y: Types.f32 },
});

const Velocity = defineComponent({
  name: "Velocity",
  schema: { x: Types.f32, y: Types.f32 },
});

export const MovementSystem = defineSystem(() => {
  const query = useQuery([Position, Velocity]);

  onUpdate((dt) => {
    for (const chunk of query) {
      const pos = chunk.get(Position);
      const vel = chunk.get(Velocity);
      for (let row = 0; row < chunk.count; row += 1) {
        pos.x[row] = (pos.x[row] ?? 0) + (vel.x[row] ?? 0) * dt;
        pos.y[row] = (pos.y[row] ?? 0) + (vel.y[row] ?? 0) * dt;
      }
    }
  });
});
```

`query.each()` parcourt une entité à la fois. `entity.get(Def)` renvoie un instantané. Ce chemin sert au travail sur une seule entité. Pendant une phase de mise à jour, il journalise le code `CORE:QUERY_PER_ENTITY_PATH`.

## Lire les données dans un acteur

Dans une factory `defineActor`, utilisez `useComponent()` pour obtenir un proxy réactif en direct :

**src/player.ts**
```ts check
import { defineActor, definePrefab } from '@gwenjs/core/actor'
import { onUpdate, useComponent } from '@gwenjs/core/system'
import { Health } from './components'

const PlayerPrefab = definePrefab([{ def: Health, defaults: { current: 100, max: 100 } }])

export const PlayerActor = defineActor(PlayerPrefab, () => {
  const health = useComponent(Health)

  onUpdate(() => {
    if (health.current <= 0) {
      // gérer la mort
    }
  })
})
```

::: warning Contexte acteur uniquement
`useComponent(def)` ne fonctionne que dans `defineActor`. Dans les systèmes, parcourez la requête par chunk. `useComponent(entityId, def)` fonctionne dans les systèmes et les acteurs (tout contexte moteur), ou passez le moteur en troisième argument. Il lit une seule entité.
:::

Voir [Acteurs](/fr/essentials/actors) pour la documentation complète de `useComponent`.

## Re-exporter les composants

Utilisez un fichier barrel pour garder des imports propres dans tout votre projet :

**src/components/index.ts**
```ts check
export * from './gameplay'
export * from './tags'
```

## Modèle de stockage

Un chunk est un archétype. Chaque entité de ce chunk a les mêmes composants, et ces composants partagent l'indice de ligne. L'ordre des lignes n'est pas l'id d'entité.

`chunk.get(Def)` renvoie les colonnes vivantes de ce composant dans ce chunk. `f32` est un `Float32Array`, `f64` un `Float64Array`, `i32` un `Int32Array`, `u32` un `Uint32Array` et `bool` un `Uint8Array`. `vec2` est `{ x, y }`, `vec3` est `{ x, y, z }`, `vec4` et `quat` sont `{ x, y, z, w }`, et `color` est `{ r, g, b, a }`. `Types.entity` est `{ index, generation }`, deux `Uint32Array` ; un champ sans défaut, absent du premier `addComponent`, vaut la référence NULL (les deux lanes à 4294967295), et un `addComponent` ultérieur garde la valeur stockée d'une clé qu'il omet. `Types.string`, `Types.i64` et `Types.u64` sont absents : les lire sur le chunk est une erreur de type. `engine.getComponent` renvoie toujours ces champs dans un instantané.

`chunk.entityId(row)` est l'entité de cette ligne. `chunk.count` est le nombre de lignes. Le handle de chunk devient invalide dès que l'itérateur avance.

Après une croissance de la mémoire WASM, une vue de tableau typé prise plus tôt est détachée. Appelez `chunk.get(Def)` à nouveau. Les vues de champs sont suivies dans #74.

Ajouter un composant que l'entité n'a pas encore écrit les défauts, puis les clés que vous passez. L'ajouter à nouveau ne corrige que ces clés. Le retirer supprime la ligne de ce composant. Dans une boucle `for (const chunk of query)` ouverte, l'ajout, le retrait et la destruction attendent la fin de cette boucle.

Sur l'entité d'un acteur, `destroyEntity` exécute le `despawn` complet de l'acteur : ses enfants, `onDestroy`, ses nettoyages, puis l'entité. Les acteurs poolés ne sont pas encore couverts : rendez-en un avec `pool.release(id)`.

```ts run
import assert from "node:assert/strict";
import { defineComponent, Types } from "@gwenjs/core";
import { useQuery } from "@gwenjs/core/system";

const Position = defineComponent({
  name: "DocsStorageDestroyPos",
  schema: { x: Types.f32 },
  defaults: { x: 1 },
});

const id = engine.createEntity();
engine.addComponent(id, Position, { x: 1 });
const query = engine.run(() => useQuery([Position]));
let aliveDuring = false;
for (const _chunk of query) {
  engine.destroyEntity(id);
  aliveDuring = engine.isAlive(id);
}
assert.equal(aliveDuring, true);
assert.equal(engine.isAlive(id), false);
```

`query.each()` est le chemin par entité. Pendant `onBeforeUpdate`, `onUpdate` et `onAfterUpdate`, ou dans le hook de mise à jour propre à un plugin, il journalise le code `CORE:QUERY_PER_ENTITY_PATH`. Le message nomme l'API et dit de parcourir la requête par chunk. `useComponent` est l'autre appel par entité. Les deux formes journalisent le même code quand elles sont appelées pendant une phase de mise à jour. Deprecated: `createLiveQuery` le journalise aussi, quand son résultat est itéré depuis un système ou depuis le hook de mise à jour propre à un plugin.

## Résumé de l'API

| | |
|---|---|
| `defineComponent({ name, schema, defaults? })` | Déclare un type de composant |
| `Types.f32 / f64 / i32 / i64 / u32 / u64 / bool / string` | Descripteurs de type de champ |
| `chunk.get(Def).field[row]` | Colonne vivante dans une boucle de chunk |
| `useComponent(def)` | Handle de composant dans `defineActor` (`useComponent(entityId, def)` pour une entité) |

## Étapes suivantes

- **[Systèmes](/fr/essentials/systems)** — Écrivez des systèmes qui lisent et écrivent les données des composants.
- **[Acteurs](/fr/essentials/actors)** — Utilisez `useComponent()` pour un accès réactif aux composants dans les acteurs.
- **[Prefabs](/fr/essentials/prefabs)** — Regroupez des composants dans des modèles de spawn réutilisables.
