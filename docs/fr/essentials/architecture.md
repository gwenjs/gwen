---
title: Architecture
description: Comment GWEN répartit les responsabilités entre Rust/WASM et TypeScript, et comment le modèle ECS relie les deux.
---
<!-- docs-check: guarded -->

# Architecture

L'architecture de GWEN repose sur une séparation fondamentale : **TypeScript pour la logique de jeu, Rust/WASM pour la performance**. Ce guide vous présente les deux couches, leur mode de communication et la façon dont le modèle Entité-Composant-Système (ECS) relie le tout.

## Les deux couches

### Noyau Rust/WASM

Le cœur de GWEN est un module WebAssembly précompilé (`gwen_core.wasm`) écrit en Rust. Cette couche gère tout ce qui doit être rapide :

- **Moteur ECS** — Stocke les entités, les composants et gère efficacement les requêtes
- **Physique** — La simulation physique (via Rapier) s'exécute en WASM
- **Primitives mathématiques** — Vecteurs, matrices et quaternions pour le chemin critique

Vous n'écrivez jamais de Rust. Le module WASM est livré précompilé dans les paquets npm (`@gwenjs/core`, `@gwenjs/physics2d`, etc.).

### Couche TypeScript

Toute la logique de jeu que vous écrivez vit en TypeScript. Cela inclut :

- **Systèmes** — Fonctions qui lisent et écrivent les données des composants à chaque frame
- **Graphe de scène** — Acteurs, prefabs et gestion des scènes
- **Cycle de vie des plugins** — Initialisation, hooks de frame, démontage
- **Outils Vite** — Serveur de développement, HMR, bundling

La couche TypeScript appelle WASM pour interroger les entités, lire les données des composants et appliquer les mises à jour physiques.

## Le pont WASM

La communication entre TypeScript et WASM s'effectue via des appels de fonctions. Les colonnes d'un chunk sont des vues de tableaux typés sur la `WebAssembly.Memory` du module. La v1 ne partage pas cette mémoire entre threads. `engine.memory` est toujours présent et c'est le même objet que `engine.inject("memory")`.

`WasmModuleOptions.transformRegion` nomme une entrée de `memory.regions`. Cette région reçoit la copie des transformations à chaque frame. Quand l'option est absente, il n'y a pas de copie, et `transform_buffer_ptr()` retourne 0.

L'isolation cross-origin est facultative. Définissez-la via les en-têtes Vite `server.headers` et `preview.headers` si vous en avez besoin.

```ts check
import type { WasmModuleOptions } from "@gwenjs/core";

const options: WasmModuleOptions = {
  name: "demo",
  url: "./demo.wasm",
  transformRegion: "transforms",
};
void options;
```

```
┌──────────────────────────────────────┐
│ Code TypeScript                      │
│ - defineSystem()                     │
│ - useQuery()                         │
│ - chunk.get(Position).x[row] = 10    │
└──────────────┬───────────────────────┘
               │ vues de colonnes
┌──────────────┴───────────────────────┐
│ engine.memory / WebAssembly.Memory   │
│ ┌────────────────────────────────┐   │
│ │ un chunk                       │   │
│ │ ┌──────────────────────────┐   │   │
│ │ │ pos.x: Float32Array      │   │   │
│ │ │ pos.y: Float32Array      │   │   │
│ │ └──────────────────────────┘   │   │
│ └────────────────────────────────┘   │
└──────────────────────────────────────┘
```

Une écriture dans une colonne change la ligne WASM. `engine.getComponent` relit cette ligne sous forme d'instantané. Après une croissance de la mémoire WASM, les anciennes vues de tableaux typés sont détachées. Appelez `chunk.get` de nouveau.

```ts run
import assert from "node:assert/strict";

assert.equal(engine.memory.epoch, 0);
assert.equal(engine.memory, engine.inject("memory"));
```

## Identifiant de build et empreinte

Chaque binaire du noyau porte une section personnalisée `gwen.fingerprint`. Le texte de la section est `gwen-core;variant=<v>;abi=<N>;profile=<release|dev>`. L'export `gwen_abi_fingerprint()` est le hachage FNV-1a 32 bits de cette chaîne. Chaque variante navigateur (`light`, `physics2d`, `physics3d`) porte aussi une section `gwen.build` : le sha256 hexadécimal des octets avant l'ajout de cette section. La factory lit les deux sections dans `CONTRACT`. Un binaire doit être livré avec la factory du même build.

## Aperçu de l'ECS

GWEN utilise le pattern **Entité-Composant-Système** (ECS) pour organiser les données et la logique de jeu :

### Entités

Une **entité** est un identifiant `bigint` qui regroupe des composants associés. Il n'y a pas de hiérarchie de classes — une entité est juste un nombre.

### Composants

Un **composant** est une structure de données typée contenant uniquement des données — pas de logique, pas de méthodes.

```ts check
import { defineComponent, Types } from "@gwenjs/core";

export const Position = defineComponent({
  name: "Position",
  schema: { x: Types.f32, y: Types.f32 },
});

export const Health = defineComponent({
  name: "Health",
  schema: { current: Types.i32, max: Types.i32 },
});
```

Plusieurs composants s'attachent à la même entité pour la décrire complètement. Un joueur pourrait avoir `Position`, `Health`, `Velocity` et `PlayerTag`.

### Systèmes

Un **système** est une fonction qui s'exécute à chaque frame sur toutes les entités correspondant à une requête. Les systèmes lisent et écrivent les données des composants.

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

`useQuery` retourne une `Query`. `chunk.get(Def)` donne les colonnes live. `query.each()` produit un accesseur par entité, et `entity.get(Def)` retourne un instantané.

### Pourquoi l'ECS ?

Pas d'héritage, pas de problèmes de polymorphisme. Juste des données et de la logique. Cela rend GWEN :

- **En colonnes** — Un tableau typé par champ numérique dans un chunk
- **Flexible** — Composez n'importe quelle combinaison de composants ; ajoutez de nouveaux systèmes à tout moment
- **Testable** — Les systèmes ne dépendent pas d'une hiérarchie de classes ; ce sont juste des fonctions

## Boucle de jeu

À chaque frame, GWEN exécute les callbacks dans cet ordre :

```
engine:before-update  →  onBeforeUpdate(dt)   — lecture des entrées, pré-simulation
engine:update         →  onUpdate(dt)          — logique principale, IA, mouvement
engine:after-update   →  onAfterUpdate(dt)     — synchronisation d'état, score
engine:render         →  onRender()            — appels de rendu
```

Les systèmes et acteurs enregistrent des callbacks dans la phase appropriée via des composables (`onUpdate`, `onRender`, etc.).

## Étapes suivantes

- **[Le moteur](/fr/essentials/engine)** — Configurez votre jeu avec `gwen.config.ts`.
- **[Composants](/fr/essentials/components)** — Définissez les structures de données de votre jeu.
- **[Systèmes](/fr/essentials/systems)** — Écrivez des systèmes qui donnent vie aux composants.
- **[Structure du projet](/fr/guide/project-structure)** — Voyez comment un vrai projet GWEN organise ses systèmes et composants.
