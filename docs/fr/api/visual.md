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
- `anchor` va de 0 à 1. Le défaut est le centre.
- Sans caméra, (0, 0) est le centre de l'écran au zoom 1, et une unité vaut un pixel CSS.
- Rien n'est dessiné tant que l'acteur dort ou attend dans un pool.
- Un `order` plus grand passe devant. À ordre égal, le look créé en dernier passe devant.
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
