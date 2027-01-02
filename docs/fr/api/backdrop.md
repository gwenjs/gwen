---
title: '#gwen/backdrop'
description: Les types et les règles pour dessiner une carte de tuiles et un décor avec parallaxe, quel que soit le renderer.
---

# `#gwen/backdrop`

L'entrée fonctionne dès qu'un renderer de votre projet l'implémente. Aucun renderer ne le fait encore. Ses types sont dans `@gwenjs/schema`.

```ts check
import { defineScene, onEnter, onExit } from "@gwenjs/core/scene";
import { usePhysics2D } from "@gwenjs/physics2d";
import { createTilemapChunkOrchestrator } from "@gwenjs/physics2d/helpers/orchestration";
import { buildTilemapPhysicsChunks } from "@gwenjs/physics2d/tilemap";
import type { AssetRef, BackdropEntry } from "@gwenjs/schema";

declare const useTiles: BackdropEntry["useTiles"]; // les fonctions de `#gwen/backdrop`
declare const useScenery: BackdropEntry["useScenery"];
declare const sheet: AssetRef<"image">;
declare const hills: AssetRef<"image">;

// Un seul objet pour les collisions et pour le dessin.
const level = { tiles: [0, 0, 0, 2, 1, 1, 1, 1], mapWidthTiles: 4, mapHeightTiles: 2, tileSizePx: 16 };
const x = 0; // le coin haut gauche du niveau, en unités du monde
const y = 0;

export const LevelScene = defineScene("level", () => {
  const chunks = buildTilemapPhysicsChunks(level);
  const walls = createTilemapChunkOrchestrator(usePhysics2D(), {
    source: level,
    initial: chunks,
    origin: { x, y },
  });
  onEnter(() => walls.syncVisibleChunks(chunks.chunks));
  // Le dessin part avec sa scène. Pas les murs : la scène les libère.
  onExit(() => walls.dispose());
  useTiles({ grid: level, image: sheet, at: [x, y] });
  // La caméra démarre en (640, 360) : `at = -c * (1 - parallax)` aligne la couche sur le niveau.
  useScenery({ image: hills, repeat: "x", parallax: [0.5, 0.5], at: [-320, -180] });
});
```

## Règles

- `useTiles` et `useScenery` s'appellent dans une scène, un système ou un acteur.
- Un décor est posé dans le monde : il ne suit pas l'acteur qui l'a créé.
- Il part avec son propriétaire, et est caché tant que son propriétaire dort ou attend dans un pool.
- `tiles` va ligne après ligne, celle du haut d'abord. 0 veut dire aucune tuile, `n` est la tuile `n - 1` de l'image. `tileSizePx` vaut 16 par défaut.
- `grid` est lue à l'appel : un changement de `grid.tiles` fait ensuite n'est pas vu.
- `BuildTilemapPhysicsChunksInput` de `@gwenjs/physics2d` est une `grid`. `at` doit être égal à l'`origin` des collisions.
- `at` est le coin haut gauche, en unités du monde, (0, 0) par défaut. Sans caméra, (0, 0) est le centre de l'écran au zoom 1.
- `parallax` est sa vitesse à l'écran quand la caméra bouge, sur chaque axe : 1 comme le monde, 0.5 deux fois moins vite, 0 pas du tout. Le défaut est [1, 1].
- À tout zoom, il est dessiné comme par une caméra placée en `camera * parallax`.
- À 0, une couche ne bouge pas, mais le zoom l'agrandit quand même autour du centre.
- `front` est fixé pour la vie du décor. Faux par défaut : derrière tous les looks de [`#gwen/visual`](/fr/api/visual). Vrai : devant eux tous.
- `order` est un nombre fini quelconque, 0 par défaut, entre les décors du même côté : un `order` plus grand passe devant. À ordre égal, le décor créé en dernier passe devant. Il n'est pas comparé au `order` d'un look.
- `opacity` va de 0 à 1, 1 par défaut. `visible` vaut true par défaut.
- `repeat` répète sans fin une image de décor sur cet axe.
- Un décor se montre dans les mêmes viewports qu'un look de `#gwen/visual`, chacun avec sa caméra, et il est coupé aux bords de chacun.
- `pixelated` garde des pixels nets, faux par défaut. Il est fixé pour la vie du décor.
- Deux tuiles côte à côte n'ont ni trou ni recouvrement. Rien des autres tuiles de l'image ne se voit au bord d'une tuile.
- Rien n'est dessiné tant que son image n'est pas chargée. Un `set` fait avant est gardé : la dernière valeur donnée gagne au premier dessin. `preloadImage` de `#gwen/visual` remplit le même stock.

## Une carte fausse

Toutes les fautes ont un seul code, `RENDERER:TILES_INVALID` : le message nomme la première faute et sa place.

| Faute | Développement | Production |
|---|---|---|
| Un côté de la carte ou `tileSizePx` n'est pas un nombre entier supérieur à 0 | lève à l'appel | rien n'est dessiné |
| `tiles.length` n'est pas largeur x hauteur | lève à l'appel | une tuile qui manque est vide, les autres sont ignorées |
| Un numéro de tuile est négatif ou pas entier | lève à l'appel | cette tuile est vide |
| Un numéro de tuile dépasse le nombre de tuiles de l'image | une erreur sur `engine.errors` quand l'image est chargée | cette tuile est vide |
| Un côté de l'image n'est pas un multiple de `tileSizePx` | une erreur sur `engine.errors` quand l'image est chargée | le bout de tuile à droite et en bas est ignoré |
| Une carte a trop de tuiles pour la carte graphique (three.js) | une erreur sur `engine.errors`, rien n'est dessiné | une erreur sur `engine.errors`, rien n'est dessiné |

Une erreur sur `engine.errors` est dite une fois par carte, pas par tuile.

Tiled écrit une tuile tournée ou retournée avec ses quatre bits de poids fort à 1 : le numéro dépasse alors de loin l'image. Exportez sans retournement, ou utilisez `tile & 0x0fffffff`, qui dessine la tuile droite.
