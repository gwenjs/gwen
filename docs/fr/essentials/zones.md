---
title: Zones
description: Chargez et libérez des morceaux d'un grand monde autour d'un point de focus avec defineZone et useZones.
---

# Zones

Une **zone** est un morceau streamé d'une scène. Un grand monde est trop vaste pour être construit d'un coup. Découpez-le en zones. Le moteur charge les zones proches du joueur et libère les zones lointaines.

Une zone n'est pas une scène. Elle n'a ni navigation, ni historique, ni pile. Elle vit dans la scène qui la streame.

## Un monde ouvert

Une zone a une `area`, un `state` optionnel, un `load` asynchrone et un `setup` synchrone. La scène liste ses zones dans `useZones`, avec un `focus` et un `loadDistance`. `loadForestAssets`, `isOpen` et `playerPosition` représentent votre propre code.

```ts check
import { useActor, useLayout } from "@gwenjs/core/actor";
import { defineScene } from "@gwenjs/core/scene";
import { defineZone, useZones } from "@gwenjs/core/zone";

declare const ForestLayout: Parameters<typeof useLayout>[0];
declare const Chest: Parameters<typeof useActor>[0];
declare function loadForestAssets(): Promise<void>;
declare function isOpen(chest: unknown): boolean;
declare function playerPosition(): { x: number; y: number };

// src/zones/forest.ts
export const Forest = defineZone("Forest", {
  area: { x: 0, y: 0, width: 2000, height: 2000 },
  state: () => ({ chestOpened: false }),
  load: () => loadForestAssets(),
  setup(zone) {
    useLayout(ForestLayout);
    const chest = useActor(Chest).spawn({ opened: zone.state.chestOpened });
    zone.onUnload(() => {
      zone.state.chestOpened = isOpen(chest);
    });
  },
});

// src/scenes/world.ts
export const World = defineScene("World", () => {
  useZones([Forest], {
    focus: () => playerPosition(),
    loadDistance: 600,
  });
});
```

Importez `defineZone` et `useZones` depuis `@gwenjs/core/zone`. Appelez `useZones` uniquement dans une factory de scène.

## Statuts

Une zone est dans l'un des cinq statuts.

| Statut     | Signification                                                                                                                        |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `unloaded` | Rien de la zone n'existe.                                                                                                            |
| `loading`  | Son `load` s'exécute. Le jeu continue de tourner.                                                                                    |
| `spawning` | Son `setup` a tourné. Ses layouts créent encore leurs entités, `chunkSize` par frame.                                                |
| `active`   | La zone est construite et ses layouts sont terminés.                                                                                 |
| `failed`   | Son `load` ou son `setup` a échoué. La zone ne construit rien et réessaie quand le focus est sorti de `unloadDistance` puis revient. |

Un déchargement rend au pool chaque acteur du pool que la zone détient encore : `onRelease` s'exécute, `onDestroy` non, et le slot est de nouveau libre. Un acteur d'un pool libéré pendant la vie de la zone n'est plus à la zone, et un acteur acquis ensuite sur le même slot reste. Toutes les autres entités de la zone sont détruites.

## Règles de streaming

Une zone se charge quand le focus est à moins de `loadDistance` de son `area`. Elle se décharge quand le focus est plus loin que `unloadDistance`, qui vaut par défaut `loadDistance * 1.5`. La zone la plus proche se charge en premier, et `maxLoading` zones se chargent en même temps.

Une scène couverte ou endormie ne fait aucun streaming.

Sous `holdSimulation`, aucun nouveau chargement ne démarre.

Un chargement en cours se termine.

Le `setup`, le démontage et les étapes de chunk attendent la fin du maintien.

Pendant un maintien, `zone.onUpdate` s'exécute toujours à chaque frame, avec `dt` à `0`.

Quitter la scène libère d'abord chaque zone.

## Limites

Une entité sans composant ne peut pas dormir.

Ce que le code de jeu fait apparaître après `setup` appartient à la scène.

## Erreurs

| Code                                                              | Quand                                                    |
| ----------------------------------------------------------------- | -------------------------------------------------------- |
| [CORE:ZONE_OPTIONS](/fr/api/errors#core-zone-options)             | Une option invalide ou une zone listée deux fois.        |
| [CORE:ZONE_UNKNOWN](/fr/api/errors#core-zone-unknown)             | Un appel du streamer nomme une zone absente de la liste. |
| [CORE:ZONE_LOAD_FAILED](/fr/api/errors#core-zone-load-failed)     | Un `load` ou un `setup` a échoué. La zone est `failed`.  |
| [CORE:ZONE_UNLOAD_FAILED](/fr/api/errors#core-zone-unload-failed) | Un nettoyage a levé pendant le déchargement de la zone.  |
| [CORE:ZONE_UNLOADED](/fr/api/errors#core-zone-unloaded)           | Un `pin()` a attendu une zone qui s'est déchargée avant. |
| [CORE:ZONE_HOOK_FAILED](/fr/api/errors#core-zone-hook-failed)     | Un écouteur de `zone:status` a été rejeté.               |

## Coût

Un jeu avec des zones ajoute 2518 B gzip au bundle, et un jeu sans zone n'ajoute rien. Le streamer coûte environ `8 ns` par zone et par frame à 100 zones. Mesuré dans Node, avec des promesses faites à la main : aucun vrai asset n'a été chargé et aucun navigateur n'a tourné.
