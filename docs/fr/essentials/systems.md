---
title: Systèmes
description: Les systèmes contiennent toute la logique de jeu dans GWEN. Apprenez à les définir, à interroger les entités et à utiliser tous les composables du contexte système.
---

# Systèmes

Un **système** est une fonction qui s'exécute à chaque frame et lit/écrit les données des composants. Les systèmes sont la couche de logique de jeu de l'ECS de GWEN.

::: info Auto-imports
Dans un projet GWEN, les composables sont disponibles sans aucune ligne `import` — le framework génère les déclarations de types globaux au moment du build. Vous écrivez `defineSystem(...)`, `useQuery(...)`, `onUpdate(...)` directement, sans import.

Une exception nécessite un import explicite :
```ts check
import { useHook, emit } from '@gwenjs/core'  // système d'événements
```
:::

## Setup vs Runtime

Le corps de la factory de `defineSystem` s'exécute **une seule fois** à l'installation du système — c'est la *phase de setup*. Les callbacks de frame (`onUpdate`, etc.) s'exécutent à chaque frame — c'est la *phase d'exécution*.

Une factory qui lève une erreur ne laisse rien derrière elle : ses callbacks `onCleanup` s'exécutent, et aucun de ses hooks ni de ses timers ne reste.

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
      }
    }
  });
});
```

`defineSystem()` retourne une **fonction factory** — appelez-la pour produire un plugin, puis passez-le à `useSystem()` dans une scène :

```ts check
import { defineScene, useSystem } from "@gwenjs/core/scene";
import { defineSystem } from "@gwenjs/core/system";

const MovementSystem = defineSystem("MovementSystem", () => {});

export default defineScene("Level", () => {
  // Dans une scène :
  useSystem(MovementSystem());
});
```

## Interroger des entités

`useQuery()` retourne une `Query` des entités qui ont chaque composant listé. Les lignes changent quand des entités gagnent ou perdent ces composants.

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

`chunk.entityId(row)` est l'id `bigint` de cette ligne. `query.each()` et `entity.get(Def)` sont le chemin par entité. `entity.get` retourne un instantané.

Une écriture dans la boucle de chunk d'un système est visible d'un système suivant dans la même frame :

```ts run
import assert from "node:assert/strict";
import { defineComponent, Types } from "@gwenjs/core";
import { defineSystem, onUpdate, useQuery } from "@gwenjs/core/system";

const Position = defineComponent({
  name: "DocsStorageSystemsPos",
  schema: { x: Types.f32, y: Types.f32 },
  defaults: { x: 0, y: 0 },
});

const id = engine.createEntity();
engine.addComponent(id, Position, { x: 1, y: 0 });

await engine.use(
  defineSystem("docs-storage-writer", () => {
    const query = useQuery([Position]);
    onUpdate(() => {
      for (const chunk of query) {
        const pos = chunk.get(Position);
        for (let row = 0; row < chunk.count; row += 1) pos.x[row] = 7;
      }
    });
  })(),
);

let readBack = 0;
await engine.use(
  defineSystem("docs-storage-reader", () => {
    const query = useQuery([Position]);
    onUpdate(() => {
      for (const chunk of query) {
        const pos = chunk.get(Position);
        readBack = pos.x[0] ?? 0;
      }
    });
  })(),
);

await engine.startExternal();
await engine.advance(0.016);
assert.equal(readBack, 7);
```

## Trouver une entité

`query.first()` retourne l'id d'une entité. `query.find(test)` retourne l'id de la première entité dont la ligne passe `test(chunk, row)`. Les deux retournent `undefined` quand aucune ne convient. `query.some(test)` retourne `true` ou `false`. Chaque appel s'arrête à la première correspondance. Une requête n'a pas d'ordre. Les entités endormies (relâchées par un pool d'acteurs) sont sautées. Un changement structurel fait dans `test` s'applique après la recherche, ou à la fermeture de la boucle la plus extérieure sur une requête. Ne gardez pas `chunk` après le retour de `test`.

```ts run
import assert from "node:assert/strict";
import { defineComponent, Types } from "@gwenjs/core";
import { defineSystem, onUpdate, useQuery } from "@gwenjs/core/system";
const Health = defineComponent({ name: "DocsFindHealth", schema: { hp: Types.f32 } });
const down = engine.createEntity();
engine.addComponent(down, Health, { hp: 0 });
let seen: unknown[] = [];
await engine.use(
  defineSystem("docs-find-one", () => {
    const enemies = useQuery([Health]);
    onUpdate(() => {
      const out = enemies.find((chunk, row) => (chunk.get(Health).hp[row] ?? 0) <= 0);
      const up = enemies.some((chunk, row) => (chunk.get(Health).hp[row] ?? 0) > 0);
      seen = [enemies.first(), out, up];
    });
  })(),
);
await engine.startExternal();
await engine.advance(0.016);
assert.deepEqual(seen, [down, down, false]);
```

## Suivre une autre entité avec useComponentLookup

Un champ `Types.entity` contient une référence vers une autre entité : `{ index, generation }`. `useComponentLookup(def)` transforme cette référence en une ligne de `def`, sans allocation. Appelez-le dans la fabrique du système, à côté de `useQuery`. À chaque frame, lisez `refs.index[row]` et `refs.generation[row]` dans le chunk, passez-les à `lookup.locate(index, generation)`, puis lisez `lookup.columns`.

`locate` retourne la ligne de l'entité dans son chunk, ou `-1`. Il retourne `-1` pour une entité détruite, une ancienne génération sur un index recyclé, une entité sans le composant, une entité dormante, un index au-delà de `engine.maxEntities` et la référence NULL d'un champ entité (les deux voies à 4294967295). `lookup.columns` contient les vues de colonnes du chunk du dernier `locate` qui a trouvé une ligne. C'est un curseur, donc la règle est :

- Lisez `lookup.columns` juste après le `locate` qui a retourné une ligne. Ne le gardez pas au-delà du `locate` suivant : l'entité suivante peut se trouver dans un autre chunk.
- Un `locate` qui retourne `-1` laisse `columns` tel quel. Avant le premier succès, `columns` est vide.
- Dans un build dev, lire `lookup.columns` lève `CORE:COMPONENT_LOOKUP_STALE` quand le stockage des entités a changé depuis le dernier `locate` qui a trouvé une ligne : un composant a été gagné ou perdu (cela inclut une création avec composants et la destruction d'une entité qui en a), ou une entité a été endormie ou réveillée. Le contrôle est global : un composant de n'importe quel type compte, pas seulement celui que vous cherchez. Rappelez `locate`. Tant qu'une boucle de chunk est ouverte, un changement mis en file ne compte pas ; une fois la boucle fermée, il est appliqué, et `columns` est périmé jusqu'au prochain `locate`. Une croissance de la mémoire wasm sans tel changement n'est pas détectée : rappelez `locate` après tout ce qui peut faire grandir la mémoire. Les builds prod ne vérifient pas. Voir [CORE:COMPONENT_LOOKUP_STALE](/fr/api/errors#core-component-lookup-stale).

Un index par moteur et par composant sert tous les lookups de ce composant. Il se reconstruit quand le stockage des entités change (une entité gagne ou perd un composant de n'importe quel type, est détruite avec des composants, devient dormante ou se réveille) et quand la mémoire wasm grandit. Entre deux reconstructions, `locate` et `columns` n'allouent rien. Un `locate` qui reconstruit l'index peut faire grandir la mémoire wasm et détacher les vues prises avant lui, et le premier `locate` de l'index reconstruit, tout comme un `locate` après un changement du stockage ou une croissance de la mémoire. Reprenez `chunk.get(Def)` après lui : l'exemple ci-dessous lit `refs` et `pos` dans la boucle de lignes pour cette raison, et `chunk.get` n'alloue rien tant que les vues sont en cache. `useComponentLookup` est exporté par `@gwenjs/core/system` et ne journalise jamais `CORE:QUERY_PER_ENTITY_PATH`.

```ts run
import assert from "node:assert/strict";
import { defineComponent, Types } from "@gwenjs/core";
import { defineSystem, onUpdate, useComponentLookup, useQuery } from "@gwenjs/core/system";
import { unpackEntityId } from "@gwenjs/schema";

const NULL_LANE = 4294967295;

const Position = defineComponent({
  name: "DocsLookupPos",
  schema: { x: Types.f32, y: Types.f32 },
  defaults: { x: 0, y: 0 },
});

const Follower = defineComponent({
  name: "DocsLookupFollower",
  schema: { target: Types.entity },
});

const target = engine.createEntity();
engine.addComponent(target, Position, { x: 40, y: 2 });
const follower = engine.createEntity();
engine.addComponent(follower, Position, { x: 0, y: 0 });
engine.addComponent(follower, Follower, { target: unpackEntityId(target) });

await engine.use(
  defineSystem("docs-lookup-follow", () => {
    const followers = useQuery([Follower, Position]);
    const lookup = useComponentLookup(Position);
    onUpdate(() => {
      for (const chunk of followers) {
        for (let row = 0; row < chunk.count; row += 1) {
          const refs = chunk.get(Follower).target;
          const at = lookup.locate(refs.index[row] ?? NULL_LANE, refs.generation[row] ?? NULL_LANE);
          if (at < 0) continue;
          const pos = chunk.get(Position);
          pos.x[row] = lookup.columns.x[at] ?? 0;
          pos.y[row] = lookup.columns.y[at] ?? 0;
        }
      }
    });
  })(),
);

await engine.startExternal();
await engine.advance(0.016);
assert.equal(engine.getComponent(follower, Position)?.x, 40);
assert.equal(engine.getComponent(follower, Position)?.y, 2);
```

## Lire une seule entité

La boucle par chunk est le choix par défaut. `query.each()` lit une seule entité. Depuis un système ou depuis le hook de mise à jour d'un plugin, il journalise le code `CORE:QUERY_PER_ENTITY_PATH`. `useComponent` lit une seule entité. Les deux formes journalisent le même code quand elles sont appelées depuis un système ou depuis le hook de mise à jour d'un plugin pendant une phase de mise à jour. Un handler qu'un hook de mise à jour de plugin appelle de façon synchrone s'exécute dans ce hook, donc il journalise aussi. Deprecated: `createLiveQuery` journalise aussi ce code, quand son résultat est itéré depuis un système ou depuis le hook de mise à jour d'un plugin.

## Phases de frame

Enregistrez les callbacks dans la phase correcte selon votre cas d'usage :

| Composable | Phase | Usage typique |
|---|---|---|
| `onBeforeUpdate(fn)` | Avant physique/WASM | Lecture des entrées, pré-simulation |
| `onUpdate(fn)` | Mise à jour principale | Logique de jeu, IA, mouvement |
| `onAfterUpdate(fn)` | Post-mise à jour | Synchronisation d'état, score |
| `onRender(fn)` | Rendu | Appels de dessin. Reçoit le facteur d'interpolation `alpha`, pas un delta |

```ts check
import {
  defineSystem,
  onAfterUpdate,
  onBeforeUpdate,
  onRender,
  onUpdate,
} from "@gwenjs/core/system";

export const InputSystem = defineSystem(() => {
  onBeforeUpdate((dt) => { /* lire les entrées */ })
  onUpdate((dt)       => { /* appliquer le mouvement */ })
  onAfterUpdate((dt)  => { /* mettre à jour le HUD debug */ })
  onRender(()         => { /* dessiner l'overlay debug */ })
})
```

## Injection de dépendances

Les systèmes déclarent des dépendances typées en paramètres. La scène les fournit au moment de l'initialisation, gardant le système découplé des implémentations concrètes.

```ts check
import { defineSystem, onUpdate } from "@gwenjs/core/system";

export const CombatSystem = defineSystem((target: { takeDamage(n: number): void }) => {
  onUpdate(() => target.takeDamage(5))
})
```

Dans la scène, passez la valeur concrète :

```ts check
import { type ActorDefinition, useActor } from "@gwenjs/core/actor";
import { defineScene, useSystem } from "@gwenjs/core/scene";
import { defineSystem, onUpdate } from "@gwenjs/core/system";

declare const PlayerActor: ActorDefinition<void, { takeDamage(n: number): void }>;
const CombatSystem = defineSystem((target: { takeDamage(n: number): void }) => {
  onUpdate(() => target.takeDamage(5))
})

export default defineScene("Level", () => {
  const player = useActor(PlayerActor)
  useSystem(CombatSystem(player))  // player satisfait l'interface
});
```

## Accéder aux services

Utilisez `useService(key)` pour accéder à une valeur fournie par un plugin. Résolu une fois au moment de l'initialisation, utilisé en closure dans les callbacks.

```ts check
import { defineSystem, onUpdate, useService } from "@gwenjs/core/system";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    audio: { play(name: string): void };
  }
}

export const AudioSystem = defineSystem(() => {
  const audio = useService('audio')  // fourni par un plugin audio

  onUpdate(() => {
    // utiliser le service audio
  })
})
```

## Écouter des événements

Utilisez `useHook()` pour vous abonner à un événement moteur ou de jeu. L'abonnement est automatiquement supprimé quand la scène se termine.

```ts check
import { useHook } from '@gwenjs/core'
import { defineSystem } from '@gwenjs/core/system'

declare module '@gwenjs/schema' {
  interface GwenRuntimeHooks {
    'enemy:die': () => void
    'player:scored': (points: number) => void
  }
}

export const ScoreSystem = defineSystem(() => {
  let score = 0

  useHook('enemy:die', () => {
    score += 100
  })

  useHook('player:scored', (points: number) => {
    score += points
  })
})
```

::: info Import explicite requis
`useHook` et `emit` ne sont pas auto-importés — importez-les toujours depuis `@gwenjs/core`.
:::

## Utiliser des acteurs dans un système

Utilisez `useActor(def)` dans le corps d'un système pour obtenir un handle de spawn et de despawn d'instances d'acteur. GWEN auto-découvre et installe le plugin d'acteur — aucune déclaration séparée dans la scène n'est nécessaire.

```ts check
import { type ActorDefinition, useActor } from '@gwenjs/core/actor'
import { defineSystem, onUpdate } from '@gwenjs/core/system'

declare const AsteroidActor: ActorDefinition<{ x: number; y: number }, void>
declare const shouldSpawn: boolean
declare function randomX(): number

export const SpawnSystem = defineSystem(() => {
  const asteroid = useActor(AsteroidActor)

  onUpdate((dt) => {
    if (shouldSpawn) {
      asteroid.spawn({ x: randomX(), y: -10 })
    }
  })
})
```

## Naviguer entre les scènes

Utilisez `useScenes()` pour obtenir le navigateur de scènes depuis un système. Appelez `scenes.replace(name)` pour passer à une autre scène. Voir [Navigation entre scènes](/fr/essentials/scene-navigation).

```ts check
import { useScenes } from '@gwenjs/core/scene'
import { defineSystem, onUpdate } from '@gwenjs/core/system'

declare const noLivesRemaining: boolean

export const GameOverSystem = defineSystem(() => {
  const scenes = useScenes()

  onUpdate(() => {
    if (noLivesRemaining) {
      scenes.replace('GameOver')
    }
  })
})
```

## Nommage des systèmes

Le moteur utilise un nom pour la déduplication et le débogage. Avec `gwen()` ou `gwenVitePlugin()`, le nom est **injecté automatiquement** depuis le nom de la variable exportée. Sans le plugin Vite (tests, Node.js), passez-le explicitement :

```ts check
import { defineSystem } from '@gwenjs/core/system'

// ✅ Avec le plugin Vite — nom inféré depuis export const
export const MovementSystem = defineSystem(() => {})

// ✅ Sans le plugin Vite — nom explicite
export const NamedMovementSystem = defineSystem('MovementSystem', () => {})
```

## SystemHandle — Contrôle du cycle de vie

`useSystem()` retourne un `SystemHandle` :

```ts check
import { type ActorDefinition, useActor } from '@gwenjs/core/actor'
import { defineScene, useSystem } from '@gwenjs/core/scene'
import { defineSystem, onUpdate } from '@gwenjs/core/system'

declare const PlayerActor: ActorDefinition<void, { takeDamage(n: number): void }>
const CombatSystem = defineSystem((target: { takeDamage(n: number): void }) => {
  onUpdate(() => target.takeDamage(5))
})

export default defineScene('Level', () => {
  const player = useActor(PlayerActor)
  const combat = useSystem(CombatSystem(player))

  combat.pause()            // arrêter les callbacks de frame, préserver l'état
  combat.resume()           // redémarrer les callbacks
  combat.destroy()          // l'arrêter : son onCleanup s'exécute, il ne revient jamais
  combat.active             // booléen — true si en cours d'exécution
})
```

::: warning Pause manuelle et superpositions de scènes
Si une superposition de scène (ex : un menu pause) fige la scène sous-jacente, les systèmes sont automatiquement mis en pause par le moteur. Un système que vous avez mis en pause manuellement **ne sera pas** réactivé à la fermeture de la superposition — seule la mise en pause de la scène par le moteur est levée. Appelez `combat.resume()` explicitement quand votre cinématique se termine.
:::

## Résumé de l'API

| | |
|---|---|
| `defineSystem(factory)` | Déclare un système |
| `useQuery([...defs])` | Collection live d'entités correspondant aux composants donnés |
| `query.first()` | Id d'une entité correspondante, ou `undefined` |
| `query.find(test)` | Id de la première entité qui passe `test(chunk, row)`, ou `undefined` |
| `query.some(test)` | `true` quand une entité passe `test(chunk, row)` |
| `useComponentLookup(def)` | Résout une référence `Types.entity` en une ligne de `def` : `locate(index, generation)` puis `columns` |
| `entity.get(def)` | Lire un composant comme un objet simple |
| `onBeforeUpdate(fn)` | Callback de frame avant la mise à jour |
| `onUpdate(fn)` | Callback de frame de mise à jour principale |
| `onAfterUpdate(fn)` | Callback de frame après la mise à jour |
| `onRender(fn)` | Callback de frame de rendu |
| `useService(key)` | Accéder à un service fourni par un plugin |
| `useHook(name, fn)` | S'abonner à un événement — `import { useHook } from '@gwenjs/core'` |
| `useActor(def)` | Spawn/despawn d'instances d'acteur |
| `useScenes()` | Obtenir le navigateur de scènes |
| `SystemHandle.pause()` | Mettre en pause les callbacks de frame |
| `SystemHandle.resume()` | Reprendre les callbacks de frame |
| `SystemHandle.destroy()` | Arrêter le système : son `onCleanup` s'exécute, il ne revient jamais |
| `SystemHandle.active` | `true` si le système est en cours d'exécution |

## Étapes suivantes

- **[Acteurs](/fr/essentials/actors)** — Objets de jeu par instance avec leur propre cycle de vie.
- **[Scènes](/fr/essentials/scenes)** — Inscrivez les systèmes et contrôlez-les à l'exécution.
- **[Hooks](/fr/essentials/hooks)** — Définissez et utilisez des événements typés personnalisés.
