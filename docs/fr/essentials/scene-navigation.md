---
title: Navigation entre scènes
description: Passez d'une scène à l'autre avec useScenes, replace, push, back et close, les overlays, les scènes conservées, les gardes et les paramètres typés.
---

# Navigation entre scènes

`useScenes()` renvoie le **navigateur**. Il fait passer le jeu d'une scène à l'autre : le niveau suivant, un menu pause, une maison et la ville autour.

> Les scènes se déclarent avec `defineScene()`. Voir [Scènes](/fr/essentials/scenes).

## Quatre mouvements

Chaque mouvement renvoie une promesse d'un seul `NavigationResult`.

| Appel | Effet |
|---|---|
| `scenes.replace(name, params?, { clearHistory? })` | Entre dans `name` à la place de la scène courante. |
| `scenes.push(name, params?)` | Ouvre un overlay, ou entre dans `name` en gardant la scène courante dans l'historique. |
| `scenes.back()` | Ferme l'overlay du dessus, sinon revient d'une entrée d'historique. |
| `scenes.close(name)` | Ferme l'overlay `name`, qu'il soit au-dessus ou non. |

Le navigateur lit aussi l'état : `current` (la scène de base, ou `null`), `stack` (la scène de base, puis les overlays ouverts, du bas vers le haut), `entries` (chaque scène vivante avec son genre et son état), `history` et `kept`.

Une requête est appliquée après le retour du code appelant, une à la fois. La dernière requête gagne : la précédente se résout en `superseded`. Deux requêtes identiques de suite partagent une seule entrée.

## Niveau suivant

Deux fichiers. `Level1` se remplace par `Level2` quand le but est atteint. `goalReached()` représente votre règle de jeu.

```ts check
import { defineScene, useScenes } from "@gwenjs/core/scene";
import { onUpdate } from "@gwenjs/core/system";

declare function goalReached(): boolean;

// src/scenes/Level1.ts
export default defineScene("Level1", () => {
  const scenes = useScenes();
  onUpdate(() => {
    if (goalReached()) scenes.replace("Level2");
  });
});
```

```ts check
import { defineScene, onEnter } from "@gwenjs/core/scene";

// src/scenes/Level2.ts
export default defineScene("Level2", () => {
  onEnter((_params, info) => {
    // info.from is "Level1".
    void info.from;
  });
});
```

## Menu pause

L'exemple de référence : deux fichiers. La scène `Level` ouvre `Pause`. La scène `Pause` est un overlay modal et se ferme elle-même. `pausePressed()` représente votre lecture des entrées.

```ts check
import { defineScene, useScenes } from "@gwenjs/core/scene";
import { onUpdate } from "@gwenjs/core/system";

declare function pausePressed(): boolean;

// src/scenes/Level.ts
export default defineScene("Level", () => {
  const scenes = useScenes();
  onUpdate(() => {
    if (pausePressed()) scenes.push("Pause");
  });
});
```

```ts check
import { defineScene, useScenes } from "@gwenjs/core/scene";
import { onUpdate } from "@gwenjs/core/system";

declare function pausePressed(): boolean;

// src/scenes/Pause.ts
export default defineScene("Pause", () => {
  const scenes = useScenes();
  onUpdate(() => {
    if (pausePressed()) scenes.back();
  });
}, { overlay: "modal" });
```

Tant que `Pause` est ouverte, les scènes en dessous ne font aucune mise à jour. La fermer les réveille.

## Overlays

`overlay` ouvre une scène par-dessus la scène courante au lieu de la remplacer.

- `"modal"` fige la simulation et recouvre toutes les scènes en dessous.
- `"passthrough"` laisse le jeu tourner, pour un HUD.

Une scène dans laquelle vous entrez dessine ses acteurs à leur place dès sa première image, même si aucun pas n'a tourné depuis le changement : après `replace`, `push` ou `back`, à l'ouverture d'un overlay, et pour la première scène. Un acteur d'une scène gardée, dessiné avant le `push` et déplacé par `onEnter`, rejoint sa nouvelle place au pas suivant. Un acteur créé pendant que sa scène joue montre sur sa première image sa propre place ou rien, jamais la place d'un autre. Un acteur créé pendant un hold est dessiné à sa place dès l'image suivante, et y reste jusqu'à la fin du hold, même si sa transform bouge. Pour faire bouger un objet dans un menu pause, déplacez-le dans le `onUpdate` d'un acteur ou d'une scène de l'overlay `"modal"`, où `dt` est réel, et dessinez-le vous-même. Avec renderer-three, passez par une fonction dans `useThree({ pose: (anchor) => ... })` ; avec renderer-html, appelez `html.syncWorldPosition(x, y)` sans `follow`.

Vous pouvez ouvrir au plus 8 overlays, la scène de base non comptée. Un neuvième `push` se résout en `too-deep`. Pousser un overlay déjà ouvert se résout en `already-open`.

`replace` ferme tous les overlays, puis entre seul dans la nouvelle scène. Un HUD ouvert avec `scenes.push("Hud")` est poussé de nouveau par le niveau suivant. Utilisez `scenes.close("Hud")` pour le retirer à part.

## Paramètres

Passez les paramètres en deuxième argument. Lisez-les dans la factory avec `self.params`, ou dans `onEnter`, qui reçoit le même objet, avec la scène quittée et l'indication que l'instance est neuve. Ce que `onEnter` enregistre prend fin quand la scène est quittée, mise en veille ou arrêtée, après `onExit`, dans tous les builds.

```ts check
import { defineScene, onEnter, useScenes } from "@gwenjs/core/scene";
import { onUpdate } from "@gwenjs/core/system";

declare function buildLevel(index: unknown): void;
declare function goalReached(): boolean;

// One scene for many levels: the params say which one to build.
export default defineScene("Level", (self) => {
  const scenes = useScenes();
  buildLevel(self.params?.index);
  onEnter((params, info) => {
    // params is self.params. info.from: the scene left, or null at start.
    // info.fresh: false when a kept scene wakes.
    void [params, info.from, info.fresh];
  });
  onUpdate(() => {
    // Next level: a fresh instance, no tick of the old one.
    if (goalReached()) scenes.replace("Level", { index: 2 });
  });
});
```

`self.params` et `params` valent `undefined` quand le mouvement n'en a passé aucun : lisez-les donc avec `?.`. `GwenSceneParams`, ci-dessous, type le côté appel.

Déclarez les paramètres de chaque scène dans `GwenSceneParams` et les appels sont vérifiés par le typage :

```ts check
declare module "@gwenjs/schema" {
  interface GwenSceneParams {
    Level: { index: number };
  }
}
```

## Scènes conservées

`keepAlive: true` met une scène en sommeil au `push` au lieu de la détruire. `back()` réveille la même instance : aucun tick pendant son sommeil, ses entités restent telles quelles. `onExit` reçoit `{ to, kept }` et `onEnter` reçoit `fresh: false` au réveil.

Une scène conservée vit aussi longtemps que son entrée d'historique. Un `replace` simple depuis la maison garde la ville : son entrée reste sous la nouvelle scène et `back()` la réveille. `replace(name, params, { clearHistory: true })` vide l'historique et détruit la ville. Au plus 4 scènes sont conservées : au-delà, la plus ancienne est détruite, et un `back()` vers elle la reconstruit. `keepAlive` ne se combine pas avec `overlay` (`CORE:SCENE_KEEPALIVE_OVERLAY`).

`back()` ne renvoie aucune valeur à la scène où il retourne. Une maison transmet un résultat à la ville par l'état partagé du jeu.

## Gardes et préchargement

`canEnter` s'exécute avant l'entrée dans une scène par `push`, `replace` ou `back`. Renvoyez `true`, `deny(message)` ou `redirect(scene, params?)`. Une garde peut rediriger 8 fois au plus dans une même navigation, puis l'appel est rejeté avec `CORE:SCENE_GUARD_LOOP`.

```ts check
import { defineScene, deny } from "@gwenjs/core/scene";

export default defineScene("Vault", () => {}, {
  canEnter: () => deny("The vault is locked."),
});
```

La cible est construite avant que la scène courante soit quittée, dans tous les builds. `preload` s'exécute une seule fois, juste après cette construction et avant de quitter la scène courante. Un préchargement rejeté garde la scène courante et rejette l'appel avec `CORE:SCENE_PRELOAD_FAILED`.

## Résultats et erreurs

`ok: true` porte la `scene` entrée et la scène d'où l'on vient (`from`). `ok: false` porte une `reason`, et `message` pour `denied` :

| `reason` | Quand |
|---|---|
| `denied` | `canEnter` a renvoyé `deny(message)`. |
| `superseded` | Une requête plus récente a pris sa place. |
| `stopped` | Le moteur s'est arrêté avant la fin du mouvement. |
| `empty-history` | `back()` sans overlay ni entrée d'historique. |
| `already-open` | `push` d'un overlay déjà ouvert. |
| `not-open` | `close` d'un overlay qui n'est pas ouvert. |
| `too-deep` | `push` d'un neuvième overlay. |

Pour `close`, et pour un `back()` qui ferme un overlay, `scene` est la scène désormais au sommet et `from` est l'overlay fermé.

```ts check
import type { NavigationResult } from "@gwenjs/schema";

function describe(result: NavigationResult): string {
  return result.ok ? `entered ${result.scene}` : `refused: ${result.reason}`;
}
```

Un refus est un résultat. Une erreur de programmation rejette la promesse à la place :

- [`CORE:SCENE_UNKNOWN`](/fr/api/errors#core-scene-unknown) : le nom n'est pas une scène enregistrée.
- [`CORE:SCENE_REPLACE_OVERLAY`](/fr/api/errors#core-scene-replace-overlay) : `replace` visait une scène overlay.
- [`CORE:SCENE_NAV_AWAIT_IN_HANDLER`](/fr/api/errors#core-scene-nav-await-in-handler) : une navigation a été attendue dans `onEnter` ou `onExit`.

Si une scène échoue à entrer, la précédente est de nouveau entrée. Un nettoyage qui lève une erreur quand une scène est quittée est signalé sur le bus d'erreurs, et le mouvement continue. N'attendez pas (`await`) une navigation dans `onEnter` ou `onExit` : appelez-la et laissez le résultat de côté.

## Étapes suivantes

- **[Scènes](/fr/essentials/scenes)** : cycle de vie et hooks d'animation de transition.
- **[Systèmes](/fr/essentials/systems)** : naviguer depuis les systèmes.
- **[Hooks](/fr/essentials/hooks)** : réagir aux événements `scene:enter` et `scene:leave`.
