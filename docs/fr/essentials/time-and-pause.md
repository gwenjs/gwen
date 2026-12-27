---
title: Temps et pause
description: engine.time, les holds par raison, timeScale, useTimer, les horloges de scope, le hold d'onglet caché et les moteurs sans affichage.
---

# Temps et pause

Le moteur possède le temps. `engine.time` porte le pas, la vitesse et les **holds** qui arrêtent la simulation.

Une pause est un hold. Le ralenti est `timeScale`. Ce sont deux réglages séparés.

## engine.time

| Membre | Ce que c'est |
|---|---|
| `deltaTime` | Temps de simulation du pas courant, en secondes. `0` tant qu'un hold est actif. |
| `realDeltaTime` | Temps réel de la passe de hooks courante : temps brut de la frame plafonné, sans `timeScale`, sans hold. |
| `timeScale` | Vitesse de la simulation. Un changement émet `engine:timescale`. |
| `simulationPaused` | `true` tant qu'au moins un hold est actif. |
| `simulationHoldReasons` | La raison de chaque hold actif, du plus ancien au plus récent. |
| `holdSimulation(reason?)` | Démarre un hold. Renvoie la fonction qui le relâche. |
| `pausable` | `false` rend chaque hold sans effet. |
| `pauseWhenHidden` | `false` garde la simulation active quand l'onglet est caché. |

## Holds

Un hold a une raison. La raison est l'une de celles-ci :

- `game` : la valeur par défaut de `holdSimulation()`.
- `navigation` : un changement de scène est en cours.
- `overlay` : un overlay modal est ouvert.
- `hidden` : l'onglet est caché.
- `hmr` : un rechargement à chaud est en cours.
- une chaîne libre, pour votre jeu ou votre plugin.

Les holds s'additionnent. La simulation reprend quand le dernier est relâché.

Sous un hold, il n'y a aucun pas de simulation : `deltaTime` vaut `0` et les événements de physique ne sont pas diffusés. Les callbacks `onUpdate` tournent toujours à chaque frame, avec `dt` à `0`. L'alpha d'interpolation reste constant.

Une passe sous hold n'enregistre aucun historique, donc ce qui est déjà dessiné ne bouge pas. Un acteur créé pendant un hold est dessiné à sa place dès l'image suivante, et y reste jusqu'à la fin du hold.

```ts check
import { useEngine } from "@gwenjs/core";
import { defineScene } from "@gwenjs/core/scene";

declare function onDialogClosed(fn: () => void): void;

export default defineScene("Dialog", () => {
  const engine = useEngine();
  const release = engine.time.holdSimulation("dialog");
  onDialogClosed(() => {
    release();
  });
});
```

`holdSimulation` lève `CORE:FEATURE_DISABLED` quand le build a la fonctionnalité `simulationHold` désactivée. Voir [Flags de build](/fr/advanced/build-flags).

## timeScale

`timeScale` est la vitesse de la simulation. Une pause n'écrit jamais `timeScale`. Un jeu qui tourne à `0.25` en ralenti revient à `0.25` quand la pause se termine.

`timeScale` à `0` met le pas à `0`. Ce n'est pas une pause : aucun hold n'est actif, et `simulationPaused` reste `false`. Pour mettre en pause, utilisez un hold. Voir [Le moteur](/fr/essentials/engine) pour `timeScale` et le pas.

## Scopes et horloges

Un scope couvert ou endormi saute ses phases de mise à jour et continue d'afficher. `onRender` continue de tourner, donc la scène figée reste à l'écran sous un overlay modal.

L'arrêt se propage à ce que le scope possède : acteurs, pools, timers et tweens. Un timer ou un tween suit l'horloge de son scope propriétaire. Il reste immobile tant que le scope est arrêté et se termine avec lui.

Un overlay posé sur un modal tourne sur l'horloge réelle, plafonnée par `maxDeltaSeconds`. Voir [Navigation entre scènes](/fr/essentials/scene-navigation) pour les overlays.

## useTimer

`useTimer(seconds, fn, options?)` appelle `fn` une fois que `seconds` secondes de temps de scope se sont écoulées. Avec `{ repeat: true }`, il appelle `fn` toutes les `seconds`. Il renvoie un handle avec `remaining`, `done` et `cancel()`.

Importez-le depuis `@gwenjs/core/system`, jamais depuis la racine `@gwenjs/core`.

```ts check
import { defineScene } from "@gwenjs/core/scene";
import { onUpdate, useTimer } from "@gwenjs/core/system";

declare function spawnWave(): void;
declare function showCountdown(seconds: number): void;

export default defineScene("Arena", () => {
  const wave = useTimer(10, () => spawnWave(), { repeat: true });
  onUpdate(() => {
    showCountdown(wave.remaining);
  });
});
```

Sans scope courant, un timer tourne sur l'horloge du moteur jusqu'à ce qu'il se déclenche ou soit annulé.

## Des étapes dans l'ordre

`useSequence(steps, options?)` de `@gwenjs/core/tween` exécute des étapes l'une après l'autre. Une étape est une fonction, un `{ wait }` en secondes ou un tween. Avec `{ repeat: true }`, la première étape suit la dernière.

```ts check
import { defineActor, definePrefab, onEnable, onStart } from "@gwenjs/core/actor";
import { useSequence } from "@gwenjs/core/tween";

declare function fire(shots: number): void;

export const Turret = defineActor(definePrefab([]), () => {
  const volley = useSequence(
    [() => fire(3), { wait: 1 }, () => fire(5), { wait: 2 }],
    { repeat: true },
  );
  onStart(() => volley.play());
  onEnable(() => volley.play());
  return { ceaseFire: () => volley.reset() };
});
```

Rien ne démarre avant `play()`.

- Une pause arrête la séquence : sous un hold, dans une scène couverte ou endormie, ou après `scope.pause()`, elle reste immobile, puis continue. Une attente ne compte que le temps de jeu.
- `reset()` arrête la séquence et revient à la première étape.
- `play()` relance depuis la première étape. Il n'y a pas de reprise.

## Un délai à chaque vie

Un `useSequence` ou un `useTimer` créé dans la factory d'un acteur finit avec son acteur. Quand l'acteur retourne dans son pool :

- un timer de factory est annulé : `done` vaut `true`, avec `repeat` aussi ;
- une séquence de factory est réinitialisée : elle reste muette jusqu'à `play()`.

Un timer de factory ne sert donc pas la vie suivante. Pour un délai à chaque vie, utilisez une séquence : appelez `play()` dans `onStart` pour la première vie et dans `onEnable` pour les suivantes.

```ts check
import { defineActor, definePrefab, onEnable, onStart } from "@gwenjs/core/actor";
import { useSequence } from "@gwenjs/core/tween";

declare function explode(): void;

export const Bomb = defineActor(definePrefab([]), () => {
  const fuse = useSequence([{ wait: 3 }]);
  fuse.onComplete(() => explode());
  onStart(() => fuse.play());
  onEnable(() => fuse.play());
});
```

Un scope en pause les fige seulement : elles reprennent après. Les timers de scène et de système ne changent pas.

## Onglet caché

Quand l'onglet est caché, le moteur tient la simulation avec la raison `hidden`. Il relâche le hold quand l'onglet redevient visible. Un retour prend au plus un pas.

Pour s'en passer sur tout le build, mettez `features.hiddenHold: false` dans `gwen.config.ts`. Mettez `engine.time.pauseWhenHidden = false` pour garder la simulation active à l'exécution.

```ts check
// gwen.config.ts
import { defineConfig } from "@gwenjs/app";

export default defineConfig({
  features: { hiddenHold: false },
});
```

## Moteurs sans affichage

Les holds sont sans effet quand `engine.time.pausable` vaut `false`. Utilisez-le sur un serveur ou un moteur sans affichage : un overlay s'ouvre et la simulation continue.
