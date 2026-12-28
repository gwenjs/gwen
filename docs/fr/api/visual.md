---
title: '#gwen/visual'
description: Les types et les règles pour dessiner une boîte ou une image, quel que soit le renderer.
---

# `#gwen/visual`

L'entrée fonctionne dès qu'un renderer de votre projet l'implémente. Ses types sont dans `@gwenjs/schema`.

```ts check
import type { AssetRef, HudEntry, Look, VisualEntry } from "@gwenjs/schema";

declare const visual: VisualEntry; // les fonctions de `#gwen/visual`
declare const hud: HudEntry; // les fonctions de `#gwen/hud`
declare const sheet: AssetRef<"image">;

export const hero: Look<"idle" | "run"> = (subject) => {
  const body = visual.useBox({ w: subject.w, h: subject.h, color: "#c81e5a", anchor: [0.5, 1] });
  visual.useImage({ image: sheet, frame: [0, 0, 16, 16], order: 1 });
  body.set({ color: "#fff" });
};
void visual.preloadImage(sheet);
hud.useHudText("score", "top-left").set("12");
```

## Règles

- `useBox` et `useImage` s'appellent dans la factory d'un acteur.
- Un look suit la pose dessinée de l'acteur (place, rotation, échelle). Aucun appel par image.
- Un acteur sans transform 2D est dessiné en (0, 0) du monde, rotation 0, échelle 1.
- `anchor` va de 0 à 1. Le défaut est le centre.
- Sans caméra, (0, 0) est le centre de l'écran au zoom 1, et une unité vaut un pixel CSS.
- Rien n'est dessiné tant que l'acteur dort ou attend dans un pool.
- Un acteur rendu à son pool pendant qu'une scène modale couvre sa propre scène n'est pas dessiné.
- `order` est un nombre fini quelconque : 0.5 passe entre 0 et 1.
- Le `order` par défaut est 0. Un `order` plus grand passe devant.
- À ordre égal, le look créé en dernier passe devant, et `set({ order })` avec la même valeur n'y change rien.
- `opacity` va de 0 à 1. Le défaut est 1.
- `visible` vaut true par défaut.
- `round` dessine une ellipse dans la boîte.
- Une image sans `w`, `h` ni `repeat` a la taille de sa `frame`, ou du fichier entier : une unité pour un pixel.
- Avec un seul côté donné et sans `repeat`, l'autre côté garde le rapport de la `frame`, ou du fichier entier : `frame: [0, 0, 16, 32]` avec `w: 32` donne 32 sur 64.
- Avec un seul côté donné et `repeat`, l'autre côté est celui d'une copie : `w: 640, repeat: [32, 16]` donne 640 sur 16.
- Avec `repeat` et aucun côté donné, la taille est celle d'une copie.
- `set` de l'autre côté ou de `frame` recalcule un côté jamais donné : `set({ w })` recalcule `h` quand `h` n'a jamais été donné.
- `frame` est en pixels du fichier, `repeat` en unités du monde.
- `flipX` et `flipY` ne déplacent pas la boîte. `tint` multiplie.
- `pixelated` est fixé pour la vie du look.
- Un renderer ne sait rien de l'animation.

Un paquet qu'un jeu installe doit réexporter ces types : avec pnpm strict, un jeu ne peut pas importer `@gwenjs/schema`.

## Couleurs

Une couleur est `#rgb` ou `#rrggbb`. Une autre est une erreur de type à `useBox`, `useImage` et `set`. La limite du contrôle : sur une valeur d'abord typée `BoxLook` ou `HexColor`, seul le `#` est vérifié.

Une fonction qui transmet une couleur garde le contrôle avec le même paramètre de type :

```ts check
import type { BoxLook, HexColor, VisualEntry } from "@gwenjs/schema";

declare const visual: VisualEntry;

function box<const C extends HexColor>(look: BoxLook<C>) {
  return visual.useBox(look);
}
box({ w: 8, h: 8, color: "#123" });
```
