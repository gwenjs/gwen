---
title: État partagé
description: Garder le score, les vies et l'inventaire dans un store nommé avec defineStore et useStore.
---

# État partagé

Un **store** garde des valeurs que plusieurs parties du jeu lisent et écrivent : score, vies, inventaire. `defineStore` le nomme. `useStore` donne son objet simple à une scène, un système ou un acteur. Deux définitions de même nom, de même portée et de mêmes champs lisent le même état.

```ts check
import { defineScene, onEnter } from "@gwenjs/core/scene";
import { defineStore, useStore } from "@gwenjs/core/store";

export const Run = defineStore("run", () => ({ score: 0, coins: 0 }));
export const Level = defineScene("Level", () => {
  const run = useStore(Run);
  onEnter(() => {
    run.coins += 1; // une pièce est ramassée
    run.score += 10;
  });
});
export const newGame = () => Run.reset(); // retour à 0, le même objet
```

## Portées

- `"game"` (par défaut) : un état par moteur, gardé jusqu'à l'arrêt du moteur.
- `{ scope: "scene" }` : un état par instance de scène. Une nouvelle entrée repart de zéro. Une scène `keepAlive` qui se réveille garde ses valeurs. Un overlay a le sien.

Un store de scène appartient à la scène que `useOwnerScene()` nomme. Avec une seule scène éveillée, les hooks de frame d'un système global ou d'un plugin lisent son store. Sans scène, `useStore` lève `CORE:OUTSIDE_SCENE_CONTEXT`. C'est le cas dans `onExit` : appelez `useStore` dans la factory et gardez l'objet.

`reset()` s'appelle là où `useStore` s'appelle. Il garde l'objet et lui donne les valeurs d'un nouvel `init()`. Les objets et tableaux imbriqués sont neufs : relisez-les depuis le store. Un store garde des chaînes, des nombres, booléens, `null`, tableaux et objets simples. Un `Map`, un `Set`, une `Date`, une fonction ou une classe avec méthodes est une erreur de type sur son champ.

### `await` dans une fonction d'aide

Un `await` dans une fonction d'aide perd la scène. Après cet `await`, un `useStore` dans la fonction, ou le spawn d'un acteur qui l'appelle, peut lever `CORE:OUTSIDE_SCENE_CONTEXT`.

Deux façons marchent :

- Écrivez l'`await` dans `onEnter`.
- Ou gardez la fonction d'aide : dans la factory, écrivez sa fonction async directement dans `withAsyncContext(...)`, comme pour `onEnter`. Une fonction nommée qu'on lui passe ne marche pas.

```ts check
import { withAsyncContext } from "@gwenjs/core";
import { defineActor, useActor } from "@gwenjs/core/actor";
import { defineScene, onEnter } from "@gwenjs/core/scene";
import { defineStore, useStore } from "@gwenjs/core/store";

export const Run = defineStore("run", () => ({ lives: 0 }), { scope: "scene" });
export const seen: number[] = []; // ce que chaque héros a lu

const Hero = defineActor(() => {
  seen.push(useStore(Run).lives);
});

const loadLevel = () => Promise.resolve(); // votre chargement : un fichier, une image

// L'await est écrit dans onEnter.
export const Cave = defineScene("Cave", () => {
  const run = useStore(Run);
  const hero = useActor(Hero);
  onEnter(async () => {
    run.lives = 3;
    await loadLevel();
    hero.spawnOnce();
  });
});

// L'await est dans une fonction d'aide, écrite directement dans withAsyncContext.
export const Tower = defineScene("Tower", () => {
  const run = useStore(Run);
  const hero = useActor(Hero);
  const build = withAsyncContext(async () => {
    await loadLevel();
    hero.spawnOnce();
  });
  onEnter(async () => {
    run.lives = 5;
    await build();
  });
});
```

Voir [Contexte asynchrone](/fr/advanced/async-context).

## Rechargement à chaud

Sur le serveur de dev, une sauvegarde garde les valeurs d'un store `game`, et du store `scene` de chaque scène et overlay qu'elle reconstruit. Après une sauvegarde cassée, la suivante, correcte, rend ses valeurs à la scène. Une sauvegarde cassée ferme un overlay : il se rouvre à neuf. Un store dont les champs changent (une clé ou un type de valeur) repart du nouvel `init()` ; une autre valeur initiale seule ne change rien. Une scène `keepAlive` endormie quand son fichier est sauvegardé repart de zéro.
