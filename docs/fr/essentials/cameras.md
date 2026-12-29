---
title: Caméras
description: Caméras basées sur des acteurs avec projections orthographique et perspective, shake et bounds.
---

# Caméras

Une **caméra** dans GWEN est un acteur. Elle possède une entité ECS, un cycle de vie, et est déclarée dans une scène comme n'importe quel autre acteur. Dans un jeu, la forme normale est `use2DCamera()` ou `use3DCamera()`. `useCamera()` est la brique d'un plugin caméra personnalisé, appelé dans `defineActor()` pour configurer la caméra et obtenir un handle typé.

::: info Auto-imports
`useCamera`, `OrthographicCameraPrefab` et `PerspectiveCameraPrefab` sont auto-importés dans un projet GWEN. Le plugin doit être installé au préalable :

```ts check
import { CameraCorePlugin } from '@gwenjs/camera-core'
```
:::

## Les deux projections

| Prefab | Projection | Handle |
|---|---|---|
| `OrthographicCameraPrefab` | 2D, basée sur le zoom | `Camera2DHandle` |
| `PerspectiveCameraPrefab` | 3D, basée sur le fov | `Camera3DHandle` |

## Définir un acteur caméra

Dans un jeu, la forme normale est `use2DCamera()` de `@gwenjs/camera2d` ou `use3DCamera()` de `@gwenjs/camera3d`. Ces composables créent l'entité et lient le viewport.

`useCamera()` de `@gwenjs/camera-core` est la brique d'un plugin caméra personnalisé. Appelez-le dans une factory `defineActor()`, avec `OrthographicCameraPrefab` ou `PerspectiveCameraPrefab`.

**src/game-camera.ts**
```ts check
import { defineActor, onStart } from '@gwenjs/core/actor'
import { OrthographicCameraPrefab, useCamera } from '@gwenjs/camera-core'

export const GameCameraActor = defineActor(OrthographicCameraPrefab, () => {
  const cam = useCamera({ projection: 'orthographic', viewport: 'main', zoom: 1.5 })

  onStart(() => {
    cam.setPosition(0, 0)
    cam.setBounds({ minX: 0, maxX: 4000, minY: 0, maxY: 2000 })
  })

  return cam
})
```

**src/scene-camera.ts**
```ts check
import { defineActor, onStart } from '@gwenjs/core/actor'
import { PerspectiveCameraPrefab, useCamera } from '@gwenjs/camera-core'

export const SceneCameraActor = defineActor(PerspectiveCameraPrefab, () => {
  const cam = useCamera({ projection: 'perspective', viewport: 'main', fov: Math.PI / 3 })

  onStart(() => {
    cam.setPosition(0, 5, 10)
    cam.setRotation(-0.4, 0, 0)
  })
})
```

## Déclarer dans une scène

**src/game-scene.ts**
```ts check
import { useActor } from '@gwenjs/core/actor'
import { defineScene, onEnter, onExit } from '@gwenjs/core/scene'
import { GameCameraActor } from './game-camera'

export const GameScene = defineScene('game', () => {
  const camera = useActor(GameCameraActor)

  onEnter(() => {
    camera.spawn()
  })
  onExit(() => camera.despawnAll())
})
```

## Options de useCamera

### Camera2DOpts

| Option | Type | Défaut | Description |
|---|---|---|---|
| `projection` | `'orthographic'` | requis | Sélectionne la projection orthographique. |
| `viewport` | `string` | `'main'` | Viewport cible. |
| `priority` | `number` | `0` | La valeur la plus haute gagne quand plusieurs caméras ciblent le même viewport. |
| `zoom` | `number` | `1` | Pixels par unité monde. Au-dessus de 1 = zoom avant, en-dessous = zoom arrière. |
| `near` | `number` | `0.1` | Plan de clipping proche. |
| `far` | `number` | `1000` | Plan de clipping lointain. |

### Camera3DOpts

| Option | Type | Défaut | Description |
|---|---|---|---|
| `projection` | `'perspective'` | requis | Sélectionne la projection perspective. |
| `viewport` | `string` | `'main'` | Viewport cible. |
| `priority` | `number` | `0` | La valeur la plus haute gagne quand plusieurs caméras ciblent le même viewport. |
| `fov` | `number` | `Math.PI / 3` | Champ de vision vertical en radians (60° par défaut). |
| `near` | `number` | `0.1` | Plan de clipping proche. |
| `far` | `number` | `1000` | Plan de clipping lointain. |

Pour suivre une entité, appelez `follow` sur la poignée de `@gwenjs/camera2d` ou de `@gwenjs/camera3d`. `@gwenjs/camera3d` a aussi `followThirdPerson`.

## API Camera2DHandle

```ts check
import type { Camera2DHandle } from '@gwenjs/camera-core'

declare const cam: Camera2DHandle
declare const x: number
declare const y: number
declare const zoom: number

cam.setPosition(x, y)       // déplacer vers une position monde
cam.setZoom(zoom)           // définir le facteur de zoom
cam.getZoom()               // lire le zoom actuel
cam.setViewport('hud')      // réassigner à un autre viewport
cam.getViewport()           // lire l'id du viewport actuel
cam.setPriority(10)         // modifier la priorité de rendu
cam.setActive(false)        // désactiver — la caméra est ignorée par CameraSystem
cam.setBounds({ minX: 0, maxX: 2000, minY: 0, maxY: 1000 })
cam.clearBounds()           // supprimer les bornes — la caméra se déplace librement
cam.shake(0.6)              // appliquer un screen shake basé sur le trauma
```

## API Camera3DHandle

```ts check
import type { Camera3DHandle } from '@gwenjs/camera-core'

declare const cam: Camera3DHandle
declare const x: number
declare const y: number
declare const z: number
declare const rx: number
declare const ry: number
declare const rz: number

cam.setPosition(x, y, z)        // déplacer vers une position monde
cam.setRotation(rx, ry, rz)     // définir la rotation euler (radians)
cam.setFov(Math.PI / 2)         // définir le champ de vision vertical
cam.getFov()                    // lire le fov actuel
cam.setViewport('main')
cam.getViewport()
cam.setPriority(5)
cam.setActive(false)
cam.setBounds({ minX: -100, maxX: 100, minZ: -50, maxZ: 50 })
cam.clearBounds()
cam.shake(0.4)
```

## Coupures

Une caméra est dessinée entre ses deux derniers pas fixes, donc avec au plus un pas de retard. Avec `physicsHz: 0`, il n'y a ni pas fixe ni retard.

Le zoom d'une caméra orthographique est lui aussi dessiné entre ces deux pas, selon la taille de la vue : un point du monde que le jeu tient à la même place à l'écran pendant un zoom y reste. Avec `pixelPerfect: true` sur le `CameraState`, les x et y restent entiers pendant que le zoom s'interpole : un point tenu peut alors s'écarter d'une demi-unité monde au plus.

Un saut n'est pas interpolé. Une caméra orthographique qui avance de plus d'un quart de la vue en un pas, en x ou en y, est dessinée tout de suite à sa nouvelle place. La vue vaut les pixels CSS du viewport divisés par le zoom du nouveau pas. De même pour une nouvelle caméra, ou un passage à une autre caméra du viewport. Une coupure prend le nouveau zoom tout de suite. Une caméra perspective interpole un déplacement de toute taille.

## Une caméra sans place {#camera-no-place}

`noPlace: 1` sur `Camera` dit que la caméra n'a pas de place : elle prend d'un coup la première pose
que lit son suivi, décalage et bornes compris, puis glisse. Avec 0, par défaut, elle glisse depuis
`x`, `y`, `z`, comme les prefabs et `useCamera` ; `useCamera().setPosition` et un chemin donnent une
place. Un prefab demande « sans place » :
`definePrefab([OrthographicCameraPrefab, { def: Camera, defaults: { noPlace: 1 } }])`.

## Screen Shake

`shake(intensity)` ajoute du trauma à un shake basé sur le trauma et ne retourne rien. Le total est plafonné à 1 et décroît chaque seconde. Rappelez `shake` pour en ajouter.

**src/player.ts**
```ts check
import { defineActor, definePrefab, useActor } from '@gwenjs/core/actor'
import { GameCameraActor } from './game-camera'

const PlayerPrefab = definePrefab([])

export const PlayerActor = defineActor(PlayerPrefab, () => {
  const camera = useActor(GameCameraActor)

  return {
    onHit() {
      camera.get()?.shake(0.5)
    },
  }
})
```

Options du shake :

```ts check
import type { Camera2DHandle } from '@gwenjs/camera-core'

declare const cam: Camera2DHandle

cam.shake(0.6, {
  decay: 2,                        // trauma perdu par seconde (défaut 1)
  maxOffset: { x: 40, y: 40 },     // décalage maximal : pixels écran (orthographique), unités monde (perspective)
  maxAngle: { roll: 0.1 },         // rotation maximale en radians, de 0 à PI ; un axe omis vaut 0
})
```

Une option omise garde la valeur du dernier appel. Les défauts sont 20 pixels en orthographique, et 0,03 radian de pitch, yaw et roll en perspective. Une valeur hors plage, comme `maxAngle: 10` (des degrés, pas des radians), lève `CAMERA:INVALID_SHAKE_OPTIONS`.

## Bornes

`setBounds` limite une caméra à un rectangle en coordonnées monde. Une caméra orthographique de `useCamera()` y garde ce qu'elle montre : rien hors de la carte n'est dessiné. Une caméra perspective y garde sa position.

```ts check
import { defineActor } from '@gwenjs/core/actor'
import { OrthographicCameraPrefab, PerspectiveCameraPrefab, useCamera } from '@gwenjs/camera-core'

export const Bounds2DActor = defineActor(OrthographicCameraPrefab, () => {
  const cam = useCamera({ projection: 'orthographic' })

  // 2D — la vue s'arrête aux bords de la carte
  cam.setBounds({ minX: 0, maxX: 4000, minY: 0, maxY: 2000 })

  // 2D — seul le centre de la caméra s'arrête aux bords
  cam.setBounds({ minX: 0, maxX: 4000, minY: 0, maxY: 2000, holds: 'center' })

  // Supprimer les bornes
  cam.clearBounds()
})

export const Bounds3DActor = defineActor(PerspectiveCameraPrefab, () => {
  const cam = useCamera({ projection: 'perspective' })

  // 3D — limiter sur tous les axes
  cam.setBounds({ minX: -50, maxX: 50, minY: 0, maxY: 20, minZ: -50, maxZ: 50 })
})
```

Les axes non spécifiés valent `±Infinity` par défaut.

Pour une caméra orthographique :

- La vue suit son viewport et son zoom : un redimensionnement s'applique au pas suivant.
- Une vue plus grande que les limites sur un axe reste au milieu des limites.
- La secousse vient après la limite : elle peut montrer un peu de l'extérieur.
- Une caméra tournée (`rotZ`, ou inclinée) est limitée avec la taille de la vue non tournée.

## Plusieurs caméras et priorité

Plusieurs caméras peuvent cibler le même viewport — celle avec la `priority` la plus haute gagne à chaque frame. À priorité égale, le dernier à écrire gagne.

```ts check
import { defineActor } from '@gwenjs/core/actor'
import { OrthographicCameraPrefab, useCamera } from '@gwenjs/camera-core'

// Caméra de jeu principale
export const MainCameraActor = defineActor(OrthographicCameraPrefab, () => {
  useCamera({ projection: 'orthographic', viewport: 'main', priority: 0 })
})

// Caméra de cinématique — priorité plus haute, prend le dessus quand elle est spawnée
export const CutsceneCameraActor = defineActor(OrthographicCameraPrefab, () => {
  useCamera({ projection: 'orthographic', viewport: 'main', priority: 10 })
})
```

## Attribution du viewport

Une caméra cible un seul viewport par son nom. Réassignez à l'exécution avec `setViewport()`.

```ts check
import type { Camera2DHandle } from '@gwenjs/camera-core'

declare const cam: Camera2DHandle

cam.setViewport('minimap')
```

Les régions de viewport sont déclarées dans `gwen.config.ts` :

```ts check
import { defineConfig } from '@gwenjs/app'

export default defineConfig({
  viewports: {
    main:    { x: 0, y: 0, width: 1,    height: 1 },
    minimap: { x: 0.75, y: 0, width: 0.25, height: 0.25 },
  },
})
```

## Construire une caméra personnalisée

N'importe quel plugin ou module peut construire son propre composable caméra en utilisant directement l'API bas niveau de `camera-core`. La seule contrainte : appeler `useCamera()` dans `defineActor()` avec un prefab qui inclut `Camera`, `CameraBounds` et `CameraShake`.

```ts check
import type { EntityId } from '@gwenjs/core'
import { defineActor } from '@gwenjs/core/actor'
import { onUpdate } from '@gwenjs/core/system'
import { OrthographicCameraPrefab, useCamera } from '@gwenjs/camera-core'

export const TopDownCameraActor = defineActor(OrthographicCameraPrefab, (props: { target: EntityId }) => {
  const cam = useCamera({ projection: 'orthographic', viewport: 'main' })

  // suivre props.target à chaque frame
  onUpdate(() => {
    // ... lire la position de la cible et appeler cam.setPosition(...)
  })
})
```

## Caméras WebXR

Pour les applications WebXR (VR/AR), utilisez `useXRCamera()` à la place de `useCamera()`. Une seule caméra logique représente le casque (le viewer). Le plugin XR renderer pilote le rendu par œil en interne en alimentant les vues de la caméra à chaque frame avec les données de `XRViewerPose.views` — vous ne gérez jamais directement les yeux gauche/droit.

`CameraSystem` ignore entièrement les caméras XR (`projectionType === 2`). Le plugin XR renderer met à jour `CameraManager` directement.

### Définir un acteur caméra XR

```ts check
import { defineActor } from '@gwenjs/core/actor'
import { onUpdate } from '@gwenjs/core/system'
import { XRCameraPrefab, useXRCamera } from '@gwenjs/camera-core'

declare function updateHUDPosition(x: number, y: number, z: number): void

export const XRViewerActor = defineActor(XRCameraPrefab, () => {
  const cam = useXRCamera({ viewport: 'main', priority: 0 })

  onUpdate(() => {
    const head = cam.getHeadPosition()
    if (head) updateHUDPosition(head.x, head.y, head.z)
  })

  // Retourner le handle pour que le plugin XR renderer pilote la caméra à chaque frame.
  return { cam }
})
```

### XRCameraOpts

| Option | Type | Défaut | Description |
|---|---|---|---|
| `viewport` | `string` | `'main'` | Viewport cible. |
| `priority` | `number` | `0` | Priorité de rendu. |

### API XRCameraHandle

```ts check
import type { XRCameraHandle } from '@gwenjs/camera-core'

declare const cam: XRCameraHandle

cam.setViewport('main')       // réassigner à un autre viewport
cam.getViewport()             // lire l'id du viewport actuel
cam.setPriority(10)           // modifier la priorité de rendu
cam.setActive(false)          // désactiver la caméra
cam.getHeadPosition()         // position monde de la tête dérivée de la matrice de vue, ou undefined
```

`getHeadPosition()` dérive la position monde de la caméra depuis la première matrice de vue via la formule column-major `p = -Rᵀ · t`. Retourne `undefined` tant que le plugin XR renderer n'a pas fourni les premières vues.

::: info Acteur uniquement
`useXRCamera()` nécessite un contexte `defineActor()` (même contrainte que `useCamera()`). Il utilise `useEntityId()` et `useComponent()` en interne.
:::

## Résumé de l'API

| | |
|---|---|
| `OrthographicCameraPrefab` | Prefab pour caméras 2D — inclut `Camera`, `CameraBounds`, `CameraShake` |
| `PerspectiveCameraPrefab` | Prefab pour caméras 3D — inclut `Camera`, `CameraBounds`, `CameraShake` |
| `useCamera(opts)` | Composable acteur — retourne `Camera2DHandle` ou `Camera3DHandle` |
| `cam.setPosition(x, y)` | Déplacer la caméra (2D) |
| `cam.setPosition(x, y, z)` | Déplacer la caméra (3D) |
| `cam.setZoom(zoom)` | Définir le facteur de zoom (2D uniquement) |
| `cam.setFov(fov)` | Définir le champ de vision en radians (3D uniquement) |
| `cam.setRotation(rx, ry, rz)` | Définir la rotation euler (3D uniquement) |
| `cam.setViewport(id)` | Réassigner au viewport |
| `cam.setPriority(n)` | Modifier la priorité de rendu |
| `cam.setActive(bool)` | Activer ou désactiver la caméra |
| `cam.setBounds(opts)` | Limiter ce qu'une caméra 2D montre, ou la position d'une caméra 3D |
| `cam.clearBounds()` | Supprimer les limites |
| `cam.shake(intensity, opts?)` | Ajouter du trauma de screen shake, ne retourne rien |

| `XRCameraPrefab` | Prefab pour caméras WebXR — inclut `Camera` avec `projectionType: 2` |
| `useXRCamera(opts?)` | Composable acteur — retourne `XRCameraHandle` |
| `cam.getHeadPosition()` | Position monde de la tête dérivée de la matrice de vue |

## Prochaines étapes

- **[Acteurs](/fr/essentials/actors)** — Comment fonctionnent les acteurs dans GWEN.
- **[Prefabs](/fr/essentials/prefabs)** — Définir la disposition des composants pour les acteurs.
- **[Scènes](/fr/essentials/scenes)** — Déclarer et contrôler les acteurs depuis une scène.
