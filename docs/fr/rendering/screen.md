---
title: Infos Écran
description: Accédez aux dimensions pixel, au DPR et aux bornes monde de n'importe quel viewport nommé via useScreen().
---

# Infos Écran

`useScreen()` donne à votre code de jeu un accès direct aux dimensions pixel d'un viewport
et à ses bornes monde — sans dépendance à `window.*` ou aux APIs navigateur.

```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { onUpdate, useComponent } from "@gwenjs/core/system";
import { useScreen } from "@gwenjs/renderer-core";

const Position = defineComponent({
  name: "DocsFrScreenPos",
  schema: { x: Types.f32, y: Types.f32 },
});
const UIBox = defineComponent({
  name: "DocsFrScreenUi",
  schema: { x: Types.f32 },
});
const PlayerPrefab = definePrefab([
  { def: Position, defaults: { x: 0, y: 0 } },
  { def: UIBox, defaults: { x: 0 } },
]);

export const PlayerActor = defineActor(PlayerPrefab, () => {
  const screen = useScreen("main");
  const pos = useComponent(Position);
  const ui = useComponent(UIBox);
  onUpdate(() => {
    if (screen.bounds) {
      pos.x = Math.max(screen.bounds.minX, Math.min(screen.bounds.maxX, pos.x));
      pos.y = Math.max(screen.bounds.minY, Math.min(screen.bounds.maxY, pos.y));
    }
    ui.x = screen.pixels.width / 2;
  });
});
```

## Configuration zéro

`screenService` est un service du framework fourni par `gwen:screen`.
`viewportManager`, `cameraManager` et `layerManager` sont fournis par `gwen:viewports`, l'hôte de rendu (`RenderHostPlugin`).
Déclarez ceux que vous lisez dans `requires.services` ou `requires.optional`, et lisez-les avec `engine.inject(key)`.
Rien ne crée un service à la demande.

`ScreenPlugin` est enregistré automatiquement par `@gwenjs/app` — aucune configuration
requise pour les jeux navigateur :

```ts
// gwen.config.ts — rien à faire
import camera2d from '@gwenjs/camera2d/module'
import rendererHtml from '@gwenjs/renderer-html/module'

export default defineConfig({
  modules: [camera2d(), rendererHtml()],
})
```

Dans le navigateur, `ScreenPlugin` lit la taille du jeu : `clientWidth` / `clientHeight` de
l'élément dans lequel les renderers se montent (`document.body`, ou le `container` de
`RenderHostPlugin`). Sans hôte de rendu, il lit `document.documentElement`. Les dimensions se mettent
à jour à chaque redimensionnement de cet élément, et quand le ratio de pixels change (zoom du
navigateur, autre écran).

## `useScreen(viewportId?)`

À appeler pendant la **phase de setup synchrone** de `defineSystem`, `defineActor` ou `defineScene`.

```ts
const screen = useScreen()        // 'main' par défaut
const screen = useScreen('main')  // id explicite
const p1     = useScreen('p1')    // split-screen joueur 1
```

L'objet retourné est **stable** — la même référence est retournée à chaque appel pour le
même id. Ses propriétés sont mutées en place chaque frame. Sûr à capturer dans des closures
et des callbacks async.

| Propriété | Type | Description | Mise à jour |
|---|---|---|---|
| `pixels.width` | `number` | Largeur du viewport en pixels CSS | Au resize |
| `pixels.height` | `number` | Hauteur du viewport en pixels CSS | Au resize |
| `dpr` | `number` | Ratio de pixels de l'appareil | Au resize |
| `bounds` | `ViewportBounds \| undefined` | Bornes monde | Chaque frame (plugin caméra) |

## Bornes monde

`bounds` est alimenté par le plugin caméra actif chaque frame dans `engine:afterTick` (après
que `CameraSystem` a écrit l'état caméra).

```ts
interface ViewportBounds {
  minX: number
  maxX: number
  minY: number
  maxY: number
}
```

| Scénario | Valeur de `bounds` |
|---|---|
| Caméra orthographique active (via `camera-core`) | Calculé depuis le zoom + la position caméra |
| Aucun plugin caméra installé | `undefined` |
| Aucune caméra active pour ce viewport | `undefined` |
| Caméra perspective (non encore supporté) | `undefined` |

## Split-screen

Chaque viewport obtient sa propre instance `useScreen()` avec des dimensions et des bornes indépendantes :

```ts check
// gwen.config.ts
import { defineConfig } from '@gwenjs/app'
import type {} from '@gwenjs/renderer-core/module'

export default defineConfig({
  viewports: {
    p1: { x: 0,   y: 0, width: 0.5, height: 1 },
    p2: { x: 0.5, y: 0, width: 0.5, height: 1 },
  },
})
```

```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineSystem, onUpdate, useQuery } from "@gwenjs/core/system";
import { useScreen } from "@gwenjs/renderer-core";

const Position = defineComponent({
  name: "DocsFrScreenP1Pos",
  schema: { x: Types.f32, y: Types.f32 },
});

export const Player1System = defineSystem(() => {
  const screen = useScreen("p1");
  const players = useQuery([Position]);
  onUpdate(() => {
    if (!screen.bounds) return;
    const minX = screen.bounds.minX;
    for (const chunk of players) {
      const pos = chunk.get(Position);
      for (let row = 0; row < chunk.count; row += 1) {
        pos.x[row] = Math.max(minX, pos.x[row] ?? 0);
      }
    }
  });
});
```

## Node.js / serveur

Pour les serveurs de jeu ou les environnements non-navigateur, un plugin runtime fournit la taille comme service `screenSizeProvider`. `gwen.config.ts` ne contient que des données : il déclare ce plugin :

```ts check
// src/server-size.ts
import { definePlugin } from '@gwenjs/kit/plugin'
import { StaticSizeProvider } from '@gwenjs/renderer-core'

export const ServerSize = definePlugin({ provides: ['screenSizeProvider'] }, () => ({
  name: 'server-size',
  setup(engine) {
    engine.provide('screenSizeProvider', StaticSizeProvider({ width: 1920, height: 1080 }))
  },
}))
```

```ts check
// gwen.config.ts
import { defineConfig } from '@gwenjs/app'

export default defineConfig({
  plugins: [{ src: './src/server-size', export: 'ServerSize' }],
})
```

`ScreenPlugin` résout son provider à `engine:init` : le service `screenSizeProvider`, puis le navigateur, puis un 0x0 statique avec un avertissement.

Les bornes monde sont toujours calculées si un plugin caméra est installé.

## Environnement personnalisé

Pour Electron, les WebViews natives, ou tout hôte qui fournit ses propres événements de resize :

Le même plugin runtime fournit votre propre `getSize` et `subscribe`, et la config le déclare comme ci-dessus :

```ts check
// src/host-size.ts
import { definePlugin } from '@gwenjs/kit/plugin'

declare const myApp: {
  windowWidth: number
  windowHeight: number
  on(event: 'resize', callback: (width: number, height: number) => void): void
  off(event: 'resize', callback: (width: number, height: number) => void): void
}

export const HostSize = definePlugin({ provides: ['screenSizeProvider'] }, () => ({
  name: 'host-size',
  setup(engine) {
    engine.provide('screenSizeProvider', {
      getSize() {
        return { width: myApp.windowWidth, height: myApp.windowHeight }
      },
      subscribe(callback) {
        myApp.on('resize', callback)
        return () => myApp.off('resize', callback)
      },
    })
  },
}))
```

La fonction `subscribe` doit retourner une fonction de nettoyage — GWEN l'appelle automatiquement lors de `engine:stop`.

`getSize()` peut aussi renvoyer `dpr` (le ratio de pixels de l'appareil), et `subscribe` peut appeler le callback avec un
troisième argument `dpr`. `ScreenPlugin` le mémorise dans `screenService.devicePixelRatio` et envoie
`resize(width, height, dpr)` à chaque renderer via l'hôte de rendu. Sans `dpr`, la valeur précédente reste (`1` au départ).
`BrowserSizeProvider` renvoie `window.devicePixelRatio`. `subscribe` renvoie `clientWidth` / `clientHeight` comme
`getSize()`, pas la boîte de contenu de l'observateur. Sur `document.documentElement` (`<html>`, sa cible par défaut), il suit
aussi un `resize` de `window`, comme `ScreenPlugin` sur la racine du jeu : cet événement arrive avant l'image de la
frame. Un changement de ratio sans changement de taille (zoom du navigateur, fenêtre déplacée vers un autre écran) est
suivi aussi, avec une requête `matchMedia` sur le ratio courant. `ScreenPlugin` n'envoie pas aux renderers une taille et
un `dpr` égaux aux derniers.

Quand l'élément d'un jeu change de taille, un jeu qui a un canvas (un renderer de genre `surface` monté) la prend à
son image suivante : il a une image de retard et n'est jamais vide. Tant qu'aucune image n'est faite, par exemple avec
une boucle menée seulement par `engine.advance()`, la dernière image reste, à son ancienne taille. Un jeu sans canvas,
par exemple dessiné avec des calques HTML seulement, n'attend pas : il prend la taille avant que le navigateur peigne,
avec ou sans image. L'overlay des colliders est un canvas tant qu'il est affiché. Un jeu sans hôte de rendu attend
aussi. Un `resize` de `window` atteint la racine du jeu dans la même image. Le callback de votre propre provider est
appliqué tout de suite.

## Contexte async

`useScreen()` suit les mêmes règles de contexte async que tous les composables GWEN.
**Appelez-le pendant la phase de setup synchrone** — la référence retournée fonctionne partout :

```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab, onStart } from "@gwenjs/core/actor";
import { useComponent } from "@gwenjs/core/system";
import { useScreen } from "@gwenjs/renderer-core";

const Position = defineComponent({
  name: "DocsFrScreenStartPos",
  schema: { x: Types.f32, y: Types.f32 },
});
const PlayerPrefab = definePrefab([{ def: Position, defaults: { x: 0, y: 0 } }]);

export const PlayerActor = defineActor(PlayerPrefab, () => {
  const screen = useScreen("main");
  const pos = useComponent(Position);
  async function loadAssets(): Promise<void> {
    await Promise.resolve();
  }
  onStart(async () => {
    await loadAssets();
    pos.x = screen.pixels.width / 2;
  });
});
```

Voir [Contexte Async](/fr/advanced/async-context) pour les détails.

## Un jeu dans une partie d'une page

Le jeu a la taille de sa racine, pas celle de la fenêtre. Donnez sa taille à la racine en CSS.

Une application `@gwenjs/app` dessine dans `body`. Dans votre propre `index.html` :

```css
html { height: 100% }
body { margin: 40px; height: calc(100% - 80px) }
```

Une page qui démarre elle-même le moteur passe son élément comme `container` :

```css
#game { width: 400px; height: 300px }
```

```ts check
import type { GwenEngine } from '@gwenjs/core'
import { RenderHostPlugin, ScreenPlugin } from '@gwenjs/renderer-core'

declare const engine: GwenEngine

await engine.use(RenderHostPlugin({ container: document.getElementById('game')! }))
await engine.use(ScreenPlugin())
```

Chaque moteur suit sa propre racine : deux jeux sur une page ont chacun leur taille. Une racine en
`display: none` fait 0 sur 0, puis reprend sa taille quand elle est affichée.

Quand la racine est `body` et qu'il n'écrit aucune hauteur, le jeu prend la place que `body` a dans la fenêtre, quel que soit le contenu de `body`. La marge et la bordure de `body` sont retirées, ainsi que la marge, la bordure et le padding de `<html>`. Le padding de `body` reste : le jeu le remplit. Un canvas de `createCanvasBox` dans ce `body` a aussi cette hauteur. Un `body` avec sa propre hauteur (une valeur, `100%`, `min-height`) la garde. Un `body` de largeur 0 prend la largeur de `<html>`. `RENDERER:ROOT_NO_SIZE` avertit toujours tant que `body` lui-même a un côté à 0.

## La racine a besoin d'une taille

Les renderers se montent dans un seul élément : `document.body`, ou le `container` de `RenderHostPlugin`. Leurs calques sont en position absolue et le remplissent, donc ils n'ajoutent rien à sa hauteur : un élément qui ne contient que des calques a une hauteur de 0, et rien n'est dessiné. La page que GWEN fabrique donne à `body` la taille de la fenêtre.

En développement, une racine qui contient des calques et a une largeur ou une hauteur de 0 reçoit un avertissement dans la console, `RENDERER:ROOT_NO_SIZE`. Il nomme l'élément, le côté et le CSS à ajouter :

```css
/* document.body */
html, body { height: 100%; margin: 0 }

/* votre propre élément : marche quand son parent n'a pas de hauteur */
#game { height: 100dvh }
```

La vérification attend environ 2 secondes à l'écran : une taille donnée par une feuille de style ou un script juste après le démarrage ne dit rien. Un onglet caché et un panneau en `display: none` sont attendus. Un `body` avec du texte a une hauteur, il ne reçoit donc aucun avertissement.

## Référence des erreurs

| Code | Quand | Solution |
|---|---|---|
| `RENDERER:SCREEN_RESIZE_OBSERVER_NOT_AVAILABLE` | Navigateur sans `ResizeObserver`, ou Node.js sans service `screenSizeProvider` | Fournir `screenSizeProvider` depuis un plugin runtime et déclarer ce plugin dans `plugins` |
| `RENDERER:SCREEN_VIEWPORT_NOT_FOUND` | `useScreen('inconnu')` pour un id non enregistré | Vérifier l'id ou déclarer le viewport dans `gwen.config.ts` |
| `RENDERER:ROOT_NO_SIZE` | Avertissement de développement : la racine contient des calques et a une largeur ou une hauteur de 0 | Ajouter le CSS donné par le message |
