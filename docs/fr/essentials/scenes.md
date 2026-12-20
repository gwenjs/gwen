---
title: Scènes
description: Regroupez les systèmes et acteurs en états de jeu distincts — menus, gameplay, cinématiques — avec defineScene().
---

# Scènes

Une **scène** regroupe les systèmes et acteurs actifs pour un état de jeu. Changez de scène pour modifier ce qui s'exécute — menu pause, gameplay, cinématique.

Les noms de scène forment un ensemble fermé : `defineScene` n'accepte que les noms listés dans `GwenSceneRegistry` une fois ce registre rempli par les types de scènes générés. Jusque-là, et dans le code de bibliothèque ou de test, toute chaîne est acceptée.

Chaque fichier `src/scenes/*.ts` doit appeler `defineScene` avec un littéral en premier argument (`packages/vite/src/scanners/index.ts:85`). Un fichier sans littéral lève `VITE:SCENE_NAME_UNRESOLVED` (`packages/vite/src/scanners/index.ts:137`). Le même littéral dans deux fichiers lève `VITE:SCENE_NAME_DUPLICATE` et nomme les deux chemins (`packages/vite/src/scanners/index.ts:153`). Un fichier dont le nom commence par `_` est ignoré (`packages/vite/src/scanners/index.ts:126`). `mainScene` doit être un nom découvert, sinon `resolveMainScene` lève `VITE:MAIN_SCENE_UNKNOWN` (`packages/vite/src/scanners/index.ts:191`). Le plugin Vite écrit `.gwen/types/scenes.d.ts` à partir de ces noms dans `buildStart` (`packages/vite/src/index.ts:295`) et depuis l'observateur des scènes (`packages/vite/src/index.ts:393`). Ce fichier remplit `GwenSceneRegistry`. `GwenApp.prepare` écrit le même fichier (`packages/app/src/app.ts:345`).

En dev, un fichier de scène ajouté ou retiré réécrit `.gwen/types/scenes.d.ts` et recharge la page avec `VITE:HMR_SCENE_SET_CHANGED` quand les noms de scène ou la scène principale changent (`packages/vite/src/index.ts:137`, `packages/vite/src/index.ts:391`, `packages/vite/src/index.ts:399`). Une modification qui garde les noms et la scène principale est appliquée sur place.

::: info Auto-imports
Dans un projet GWEN, les composables sont disponibles sans aucune ligne `import` — le framework génère les déclarations de types globaux au moment du build. Vous écrivez `defineScene(...)`, `useSystem(...)`, `onEnter(...)` directement, sans import.
:::

## Setup vs Runtime

C'est le concept le plus important de GWEN : la factory de `defineScene` s'exécute **une seule fois au bootstrap**, avant qu'aucune scène ne soit active. Tout ce que vous écrivez directement dans le corps de la factory est la *phase de setup* — vous déclarez ce que la scène possède.

`onEnter` et `onExit` sont la *phase d'exécution* — ils s'exécutent à chaque navigation.

```ts check
import { type ActorDefinition, useActor } from "@gwenjs/core/actor";
import { defineScene, onEnter, onExit, useSystem } from "@gwenjs/core/scene";
import { defineSystem } from "@gwenjs/core/system";

declare const PlayerActor: ActorDefinition<{ x: number; y: number }, void>;
const MovementSystem = defineSystem("MovementSystem", () => {});

export const GameScene = defineScene("game", () => {
  // ── Phase de setup (une fois au bootstrap) ───────────────────────
  const player = useActor(PlayerActor); // enregistre — ne spawne pas encore
  const move = useSystem(MovementSystem()); // enregistre — ne s'exécute pas encore
  void move;

  // ── Phase d'exécution (à chaque navigation) ──────────────────────
  onEnter(() => {
    player.spawnOnce({ x: 400, y: 530 }); // maintenant il spawne
  });
  onExit(() => player.despawnAll()); // maintenant il nettoie
});
```

Les handles capturés dans le setup (`player`, `move`) sont disponibles en closure dans les callbacks d'exécution. Ce pattern déclarer-puis-utiliser est cohérent dans les scènes, acteurs, systèmes et layouts.

Ce que la factory enregistre vit tant que la scène reste enregistrée sur le moteur qui a construit la scène en premier. Un handler `useHook` se déclenche à chaque navigation. Un callback `onCleanup` s'exécute une seule fois, à `engine.stop()`, après le hook `engine:stop` et après le teardown de chaque plugin, pas quand le routeur quitte la scène. Les services des plugins sont déjà retirés. `onExit` s'exécute à chaque sortie du routeur et à `engine.stop()`. Ce que `onEnter` enregistre prend fin quand la scène est quittée, mise en veille ou arrêtée, après `onExit`, dans tous les builds. Utilisez un handler `useHook("engine:stop", ...)` pour le travail d'arrêt qui a besoin d'un service encore vivant. Quand plusieurs cleanups lèvent une erreur, tous s'exécutent et `engine.stop()` est rejeté avec la première erreur.

::: info L'isolation des scènes est automatique
Tous les systèmes de toutes les scènes sont installés au bootstrap, mais le framework **met en pause** automatiquement les systèmes de chaque scène qui n'est pas la scène initiale. Quand `scene:enter` se déclenche, les systèmes de cette scène reprennent. Quand `scene:beforeLeave` se déclenche, ils se remettent en pause. Vous n'avez pas à gérer cela — `onEnter` / `onExit` gèrent les acteurs et le DOM ; le framework gère les ticks système.
:::

## Ordre du cycle de vie

Lors d'une navigation de la scène **A** vers la scène **B**, les callbacks se déclenchent dans cet ordre :

```
B: onPreload(event)                              ← précharger la scène cible, attendu
A: onTransitionExit({ from: 'A', to: 'B' })    ← jouer l'animation de sortie, attendu
A: onExit()                                      ← despawner les acteurs, disposer les layouts
   scene:leave
   scene:enter
B: onEnter(params?)                              ← spawner les acteurs, charger les layouts
B: onTransitionEnter({ from: 'A', to: 'B' })    ← jouer l'animation d'entrée, attendu
```

`scene:enter` et `scene:leave` notifient : le runtime ne les attend pas. Les hooks de transition sont des gates, attendues.

Le préchargement est un point d'extension du cœur (`onPreload`, #116) ; les chargeurs vivent dans `@gwenjs/assets`. Voir [ADR-0005](https://github.com/gwenjs/gwen/blob/v1-alpha/internals-docs/adr/0005-asset-management.md).

## Préchargement

Enregistrez le travail de préchargement avec `onPreload` dans la factory de la scène. Les appels s'accumulent dans l'ordre d'appel. Le callback reçoit l'événement de préchargement de la scène cible et peut signaler l'avancement avec `event.progress`. Les chargeurs vivent dans `@gwenjs/assets`.

```ts check
import { defineScene, onPreload } from "@gwenjs/core/scene";

export const GameScene = defineScene("game", () => {
  onPreload(async (event) => {
    event.progress("level", 1, 1);
  });
});
```

## Déclarer des acteurs

Utilisez `useActor(def)` dans le corps de la factory pour enregistrer un acteur et obtenir un handle de spawn :

```ts check
import { type ActorDefinition, useActor } from "@gwenjs/core/actor";
import { defineScene, onEnter, onExit, useSystem } from "@gwenjs/core/scene";
import { defineSystem } from "@gwenjs/core/system";

declare const PlayerActor: ActorDefinition<{ x: number; y: number }, void>;
declare const EnemyActor: ActorDefinition<{ x: number; y: number }, void>;
const MovementSystem = defineSystem("MovementSystem", () => {});

export const GameScene = defineScene("game", () => {
  useSystem(MovementSystem());

  const player = useActor(PlayerActor);
  const enemy = useActor(EnemyActor);

  onEnter(() => {
    player.spawnOnce({ x: 400, y: 530 });
    enemy.spawn({ x: 100, y: 100 });
    enemy.spawn({ x: 700, y: 100 });
  });

  onExit(() => {
    player.despawnAll();
    enemy.despawnAll();
  });
});
```

Voir [Acteurs](/fr/essentials/actors) pour l'API complète de l'`ActorHandle`.

Une fabrique de scène ne doit pas appeler `spawn()` ni `spawnOnce()` d'une poignée `useActor()` : elle lève `CORE:SCENE_SPAWN_IN_FACTORY`. Faites le spawn dans `onEnter`.

## Contrôler les systèmes à l'exécution

`useSystem()` retourne un `SystemHandle` pour mettre en pause et reprendre les systèmes pendant la scène :

```ts check
import { type ActorDefinition, useActor } from "@gwenjs/core/actor";
import { defineScene, onEnter, onExit, useSystem } from "@gwenjs/core/scene";
import { defineSystem } from "@gwenjs/core/system";

type Player = { takeDamage(n: number): void };
declare const PlayerActor: ActorDefinition<{ x: number; y: number }, Player>;
const CombatSystem = defineSystem("CombatSystem", (target: Player) => {
  void target;
});

export const GameScene = defineScene("game", () => {
  const player = useActor(PlayerActor);
  const combat = useSystem(CombatSystem(player));

  onEnter(() => {
    player.spawnOnce({ x: 400, y: 530 });
  });
  onExit(() => player.despawnAll());

  // Pendant une cinématique — appelé depuis un hook ou un autre système :
  // combat.pause()
  // combat.resume()
  void combat;
});
```

| | |
|---|---|
| `SystemHandle.pause()` | Arrêter les callbacks de frame, préserver l'état |
| `SystemHandle.resume()` | Redémarrer les callbacks |
| `SystemHandle.destroy()` | Supprimer définitivement le système |
| `SystemHandle.active` | `true` si le système est en cours d'exécution |

::: warning Pause manuelle et superpositions
Si une superposition de scène met la scène sous-jacente en pause, les systèmes sont automatiquement mis en pause par le moteur. Un système mis en pause manuellement ne sera pas réactivé automatiquement à la fermeture de la superposition — appelez `.resume()` explicitement.
:::

## Animations de transition

Utilisez `onTransitionExit` et `onTransitionEnter` pour jouer des animations autour des changements de scène. Les deux callbacks sont attendus avant que le moteur continue.

```ts check
import { defineScene, onTransitionEnter, onTransitionExit } from "@gwenjs/core/scene";

declare function fadeOut(ms: number): Promise<void>;
declare function fadeIn(ms: number): Promise<void>;

export const GameScene = defineScene("game", () => {
  onTransitionExit(async () => {
    await fadeOut(300); // attendu avant onExit
  });

  onTransitionEnter(async () => {
    await fadeIn(300); // attendu après onEnter
  });
});
```

## Params, info et options

`defineScene(name, factory, options)` prend les options de la scène en troisième argument. `onEnter` reçoit les `params` du déplacement et un objet `info`. `onExit` reçoit `{ to, kept }`.

```ts check
import { defineScene, onEnter, onExit } from "@gwenjs/core/scene";
import { onUpdate } from "@gwenjs/core/system";

declare function goalReached(): boolean;

export default defineScene(
  "Level",
  () => {
    onEnter((params, info) => {
      const index = params?.index;
      // info?.from : la scène quittée, ou null au démarrage. info?.fresh : false quand une scène conservée se réveille.
      void [index, info?.from, info?.fresh];
    });
    onExit(({ to, kept }) => {
      // to : la scène entrée ensuite. kept : true quand l'instance dort et se réveille au back().
      void [to, kept];
    });
    onUpdate(() => {
      if (goalReached()) {
        // Travail de frame de la scène.
      }
    });
  },
  { keepAlive: true },
);
```

`params` vaut `undefined` quand le déplacement n'en a passé aucun : lisez-le avec `params?.`. Lisez aussi `info` avec `info?.` : il peut valoir `undefined`.

Les options sont `keepAlive`, `overlay`, `clock`, `preload` et `canEnter`. Voir [`SceneOptions`](/fr/api/core#sceneoptions) et [Navigation entre scènes](/fr/essentials/scene-navigation).

## Résumé de l'API

| | |
|---|---|
| `defineScene(name, factory, options?)` | Déclare une scène et ses options |
| `useSystem(plugin)` | Enregistre un système → `SystemHandle` |
| `useActor(def)` | Enregistre un acteur pour cette scène → `ActorHandle` |
| `onPreload(cb)` | S'exécute pendant le préchargement de cette scène ; reçoit l'événement |
| `onEnter(cb)` | S'exécute à l'activation de la scène ; reçoit `params` et `info` (`from`, `fresh`) |
| `onExit(cb)` | S'exécute à la désactivation de la scène ; reçoit `{ to, kept }` |
| `onTransitionExit(cb)` | Avant l'animation de sortie ; reçoit `{ from, to }` |
| `onTransitionEnter(cb)` | Après l'animation d'entrée ; reçoit `{ from, to }` |
| `useScenes()` | Obtenir le navigateur de scènes : `replace`, `push`, `back`, `close` |
| `SystemHandle.pause()` | Mettre en pause les callbacks de frame du système |
| `SystemHandle.resume()` | Reprendre les callbacks de frame du système |
| `SystemHandle.destroy()` | Supprimer définitivement le système |
| `SystemHandle.active` | `true` si le système est en cours d'exécution |

## Étapes suivantes

- **[Navigation entre scènes](/fr/essentials/scene-navigation)** — Passez d'une scène à l'autre avec `useScenes`.
- **[Acteurs](/fr/essentials/actors)** — Créez des entités nommées et basées sur des instances dans les scènes.
- **[Layouts](/fr/essentials/layouts)** — Couches d'UI persistantes qui survivent aux transitions de scènes.
- **[Hooks](/fr/essentials/hooks)** — Réagissez aux événements du cycle de vie des scènes depuis les systèmes.
