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
- `anchor` accepte tout nombre fini. Le défaut est le centre. De 0 à 1, c'est un point du look ; au-delà, le look est à côté de l'acteur : `anchor: [0.5, 2]` sur une barre de vie la place au-dessus. Aucun renderer ne le ramène entre 0 et 1.
- Sans caméra, (0, 0) est le centre de l'écran au zoom 1, et une unité vaut un pixel CSS.
- Rien n'est dessiné tant que l'acteur dort ou attend dans un pool.
- Un acteur rendu à son pool pendant qu'une scène modale couvre sa propre scène n'est pas dessiné.
- `order` est un nombre fini quelconque : 0.5 passe entre 0 et 1.
- Le `order` par défaut est 0. Un `order` plus grand passe devant.
- À ordre égal, le look créé en dernier passe devant, et `set({ order })` avec la même valeur n'y change rien.
- `opacity` va de 0 à 1. Le défaut est 1.
- `visible` vaut true par défaut.
- En développement, [`checkLook`](/fr/api/renderer-core) refuse `NaN`, `Infinity` et `-Infinity` dans tout nombre d'un look, un côté de `frame` ou de `repeat` nul ou négatif, et un `w` ou un `h` négatif d'une image : utilisez `flipX` ou `flipY`.
- Un `w` ou un `h` de 0 est accepté, sans message : un look peut rétrécir jusqu'à disparaître.
- `round` dessine une ellipse dans la boîte.
- Une image sans `w`, `h` ni `repeat` a la taille de sa `frame`, ou du fichier entier : une unité pour un pixel.
- Avec un seul côté donné et sans `repeat`, l'autre côté garde le rapport de la `frame`, ou du fichier entier : `frame: [0, 0, 16, 32]` avec `w: 32` donne 32 sur 64.
- Avec un seul côté donné et `repeat`, l'autre côté est celui d'une copie : `w: 640, repeat: [32, 16]` donne 640 sur 16.
- Avec `repeat` et aucun côté donné, la taille est celle d'une copie.
- `set` de l'autre côté ou de `frame` recalcule un côté jamais donné : `set({ w })` recalcule `h` quand `h` n'a jamais été donné.
- `frame` est en pixels du fichier, `repeat` en unités du monde. Pour un SVG sans taille, les pixels de `frame` sont les unités de son `viewBox`.
- `flipX` et `flipY` ne déplacent pas la boîte. `tint` multiplie.
- `pixelated` est fixé pour la vie du look.
- Un renderer ne sait rien de l'animation.
- Un renderer peut utiliser [`@gwenjs/renderer-core`](/fr/api/renderer-core) : `checkHexColor` lève `RENDERER:COLOR_INVALID` sur une mauvaise couleur en développement, `checkLook` lève `RENDERER:LOOK_INVALID` sur un mauvais nombre d'un look en développement, et `pictureOf` charge chaque fichier image une fois par moteur, ou rejette avec `RENDERER:IMAGE_LOAD_FAILED`.

Un paquet qu'un jeu installe doit réexporter ces types : avec pnpm strict, un jeu ne peut pas importer `@gwenjs/schema`.

## Texte à l'écran

- `name` nomme le texte, ce n'est pas une clé unique : deux appelants qui demandent "score" ont chacun leur texte.
- Plusieurs textes dans un même coin s'empilent, le premier créé en haut ; un texte caché ne prend pas de place. Les textes appartiennent à tout l'écran, pas à un viewport : avec deux viewports, ou quand l'un disparaît, ils restent dans les coins de l'écran.
- `useHudText` s'appelle dans un acteur, un système ou une scène. Le texte part avec son propriétaire, est caché tant que son propriétaire dort ou attend dans un pool, et reste à l'écran sous une scène modale.
- Le texte s'affiche tel qu'il est écrit : les espaces sont gardés, `\n` fait une ligne, sans retour à la ligne automatique.
- Un texte vide, ou jamais donné, ne prend pas de place dans la pile, comme un texte caché.
- L'apparence du texte (police, couleur, prise CSS) appartient à chaque renderer.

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
