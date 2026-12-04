---
title: '@gwenjs/camera-core'
description: Système de caméra ECS — composants, pipeline CameraSystem, verbes moteur, stores annexes et hooks moteur.
---

# `@gwenjs/camera-core`

Système de caméra ECS bas niveau partagé par `@gwenjs/camera2d` et `@gwenjs/camera3d`. Fournit
les composants, l'orchestrateur `CameraSystem`, les verbes caméra par moteur, les stores annexes
et `CameraCorePlugin`.

> **Note** — Ce package ne s'installe normalement pas directement. Quand un plugin déclare
> `requires: { plugins: ['camera-core'] }`, le build installe `CameraCorePlugin` d'abord et résout
> le package depuis `@gwenjs/app` : votre projet n'a pas besoin d'en dépendre directement. Tant
> qu'un plugin caméra ne le déclare pas, un autre plugin ou le code utilisateur l'installe. Le code
> utilisateur qui l'importe directement l'installe toujours et en dépend.

```bash
pnpm add @gwenjs/camera-core
```

## Démarrage rapide

```ts
// gwen.config.ts
import { defineConfig } from '@gwenjs/app'
import { defineSystem } from '@gwenjs/core/system'
import { useEngine } from '@gwenjs/core'
import { CameraCorePlugin, Camera, setCameraViewport } from '@gwenjs/camera-core'

const CameraSetupSystem = defineSystem('CameraSetupSystem', () => {
  const engine = useEngine()

  const camId = engine.createEntity()
  engine.addComponent(camId, Camera, {
    active: 1,
    priority: 0,
    projectionType: 0,
    x: 0, y: 0, z: 0,
    rotX: 0, rotY: 0, rotZ: 0,
    zoom: 1,
    fov: Math.PI / 3,
    near: -1000,
    far: 1000,
  })
  // déjà enregistré quand cette factory s'exécute : déclaré, ou le défaut
  setCameraViewport(engine, camId, 'main')
})

export default defineConfig({
  plugins: [CameraCorePlugin(), CameraSetupSystem],
})
```

## Composants ECS

| Composant | Rôle |
|---|---|
| `Camera` | État principal — position, rotation, projection, flag actif, priorité |
| `FollowTarget` | Déplace la caméra vers le transform d'une autre entité à chaque frame |
| `CameraBounds` | Contraint la position de la caméra dans une boîte englobante |
| `CameraShake` | Tremblement d'écran basé sur le trauma — déplace et fait tourner la caméra rendue sans modifier `Camera.x/y/z` ni `rotX/Y/Z` |
| `CameraPath` | Marque-page pour l'état de suivi de chemin (index du waypoint courant + progression) |

### Champs de `Camera`

```ts
{
  active: 0 | 1         // 0 = inactif, 1 = actif
  priority: number      // la priorité la plus haute remporte le slot viewport
  projectionType: 0 | 1 // 0 = orthographique, 1 = perspective
  x, y, z: number       // position monde
  rotX, rotY, rotZ: number // rotation Euler (radians)
  zoom: number          // facteur de zoom orthographique
  fov: number           // champ de vision perspective (radians)
  near, far: number     // plans de découpe
}
```

### Champs de `FollowTarget`

```ts
{
  // entité cible, telle que la renvoie unpackEntityId(id)
  entityId: { index: number; generation: number }
  lerp: number          // part de la distance couverte par 1/60 s [0–1]
  offsetX, offsetY, offsetZ: number
  source: number       // 0 selon la projection de la caméra, 1 = 2D, 2 = 3D
}
```

`entityId` est un champ `Types.entity`. Passez `unpackEntityId(id)` depuis `@gwenjs/core`. Un
`FollowTarget` ajouté sans `entityId` porte la référence vide (les deux voies à 4294967295) et ne suit rien.

Un suivi lit la pose de sa cible via `transform:2d` (caméra orthographique) ou `transform:3d` (caméra
perspective), jamais son composant `Camera`. `source` force 1 = 2D ou 2 = 3D ; une pose 2D a z = 0. Une
frame couvre `1 - (1 - lerp) ** (dt * 60)` de la distance, `lerp` borné à [0, 1]. La caméra reste en
place tant que l'historique de sa cible n'est pas validé, et quand la cible est détruite, recyclée ou
sans ce transform. Une cible de pool dormante reste suivie. La pose a un pas de retard sur la cible.

### Champs de `CameraBounds`

```ts
{ minX, minY, minZ, maxX, maxY, maxZ: number }
```

### Champs de `CameraShake`

```ts
{
  trauma: number    // trauma courant [0–1] — appeler addCameraShake pour en ajouter
  decay: number     // trauma perdu par seconde
  maxX: number      // décalage maximal sur l'axe droit de la caméra : pixels (orthographique), unités monde (perspective)
  maxY: number      // décalage maximal sur l'axe haut de la caméra, même unité
  maxPitch: number  // rotation maximale en radians (perspective uniquement)
  maxYaw: number    // rotation maximale en radians (perspective uniquement)
  maxRoll: number   // rotation maximale en radians
}
```

Un décalage orthographique est en pixels écran : le décalage monde vaut `maxX / zoom`. La rotation est `q_base * q_shake`, réécrite en angles d'Euler que lit le renderer : elle tourne la caméra autour de ses propres axes, quelle que soit la pose de base. Une seule table de valeurs par défaut alimente les prefabs, `addCameraShake` et `useCamera().shake` :

| Champ | Orthographique | Perspective |
|---|---|---|
| `decay` | 1 | 1 |
| `maxX`, `maxY` | 20 (pixels) | 0 |
| `maxPitch`, `maxYaw` | 0 | 0,03 (radians) |
| `maxRoll` | 0 | 0,03 (radians) |

Limites :

- Une rotation autour d'un seul axe garde la direction de visée à moins de `maxAngle`. Un `maxAngle` numérique règle pitch et yaw ensemble : la direction de visée peut alors bouger jusqu'à `sqrt(2) * maxAngle`. Le roll ne la déplace jamais.
- À un pitch de base d'exactement ±PI/2, yaw et roll ne se distinguent plus. Les angles poussés peuvent répartir la rotation autrement que `Camera.rotX/Y/Z` ; l'orientation et la matrice de vue sont les mêmes.
- Un `CameraShake` ajouté à la main sans les champs d'angle ne fait pas tourner la caméra. Ajoutez-le par `addCameraShake` ou par un prefab.

## Verbes moteur

`setCameraViewport`, `getCameraViewport`, `setCameraPath`, `getCameraPath`, `clearCameraPath`, `addCameraShake` et `clearCameraShake` sont sur la racine du package. Chacun prend le moteur et l'id d'entité caméra. Les cinq verbes de viewport et de chemin lisent ou écrivent les stores de ce moteur via `getCameraStores` ; `CameraSystem` et `useCamera` utilisent ces mêmes stores. Les deux verbes de shake écrivent le composant `CameraShake` et ne touchent pas aux stores. `getCameraPath` renvoie l'objet stocké. `CameraSystem` ajoute à `elapsed` dessus. `setCameraPath` lève `CameraEmptyPathError` (`CAMERA:EMPTY_PATH`) quand `waypoints` est vide. `setCameraViewport` ne fait qu'enregistrer l'id. Il ne vérifie pas que le viewport existe, comme `setViewport`.

`addCameraShake(engine, camId, intensity, opts?)` ajoute du trauma (le total est plafonné à 1) et enregistre `opts` ; une option omise garde sa valeur enregistrée. Un argument hors plage lève `CameraInvalidShakeOptionsError` (`CAMERA:INVALID_SHAKE_OPTIONS`) : `maxAngle` est en radians, donc `10` (des degrés) lève. Un id qui n'est pas une entité vivante avec un `Camera` lève `CameraNotACameraError` (`CAMERA:NOT_A_CAMERA`). Rien n'est écrit dans les deux cas. `clearCameraShake(engine, camId)` remet le trauma à 0 et garde les options.

```ts
import {
  setCameraViewport,
  setCameraPath,
  getCameraPath,
  clearCameraPath,
  addCameraShake,
  clearCameraShake,
  type CameraPathData,
} from '@gwenjs/camera-core'

const pathData: CameraPathData = {
  waypoints: [
    { position: { x: 200, y: 0, z: 0 }, duration: 1.5, easing: 'easeInOut' },
    { position: { x: 200, y: 300, z: 0 }, duration: 1.0 },
  ],
  opts: { loop: false, onComplete: () => console.log('terminé') },
  elapsed: 0,
}

setCameraViewport(engine, camId, 'main')
setCameraPath(engine, camId, pathData)
engine.addComponent(camId, CameraPath, { index: 0, progress: 0 })

getCameraPath(engine, camId) // le même objet pathData
clearCameraPath(engine, camId)

addCameraShake(engine, camId, 0.6, { decay: 2, maxAngle: { roll: 0.1 } })
clearCameraShake(engine, camId)
```

## Stores annexes

Les chaînes et les objets complexes ne peuvent pas être stockés dans les buffers SoA. Les maps (`viewports`, `paths`, `matrices`) restent sur le moteur. `@gwenjs/camera-core/internal` expose `getCameraStores` sans garantie semver. Sur l'entrée publique, les données de viewport et de chemin passent par les verbes ci-dessus.

## Hooks moteur

`CameraSystem` émet ces hooks via `engine.hooks` lorsque la caméra active change sur un viewport :

| Hook | Payload | Quand |
|---|---|---|
| `camera:activate` | `{ viewportId: string, entityId: EntityId }` | Première fois qu'une caméra devient active sur un viewport |
| `camera:deactivate` | `{ viewportId: string }` | La caméra active est désactivée sans remplacement |
| `camera:switch` | `{ viewportId: string, from: EntityId, to: EntityId }` | La caméra active change d'une entité à une autre |

```ts
engine.hooks.hook('camera:activate', ({ viewportId, entityId }) => {
  console.log(`caméra ${entityId} active sur ${viewportId}`)
})
```

Les hooks `viewport:*` (`viewport:add`, `viewport:resize`, `viewport:remove`) sont déclarés dans
`@gwenjs/schema`.

## Pipeline `CameraSystem`

À chaque frame, `CameraSystem` exécute les étapes suivantes :

1. `CameraManager.clearFrame()` — les états périmés sont écartés
2. Pour chaque entité avec `Camera.active = 1` :
   - Application de `FollowTarget` (lerp lié au temps vers le transform de la cible) — **ou** avancement des waypoints `CameraPath`
   - Contrainte aux `CameraBounds`
   - Calcul du décalage et de la rotation `CameraShake` (ne modifie **pas** `Camera.x/y/z` ni `rotX/Y/Z`)
   - Push du `CameraState` vers `CameraManager`
3. Détection des changements sémantiques par viewport et émission de `camera:activate / deactivate / switch`

## Exigences et contrat de phase

`CameraCorePlugin` exige les services `cameraManager` et `viewportManager`. Sans `gwen:viewports`,
`engine.use(CameraCorePlugin())` rejette `CORE:PLUGIN_DEPENDENCY_MISSING`. `screenService` est
optionnel. Sans lui, ce plugin n'enregistre pas de fournisseur de bornes orthographiques.

Un fournisseur de caméra écrit l'état `CameraStateStore` au plus tard dans `engine:after-update`.
Les renderers lisent cet état dans `engine:render`. `CameraSystem` écrit dans `onAfterUpdate`
après `clearFrame()`. La vérification est `runCameraProviderConformance(engine, { viewportId })`
depuis `@gwenjs/renderer-core/testing`.

## Multi-caméra / priorité

Plusieurs caméras peuvent cibler le même viewport. Celle avec la `Camera.priority` la plus haute
l'emporte. À priorité égale, la dernière entité ayant poussé son état gagne.

## Construire un handle de caméra personnalisé

```ts
import { CameraCorePlugin, Camera } from '@gwenjs/camera-core'
import { useCameraManager } from '@gwenjs/renderer-core'
import { defineSystem, onUpdate } from '@gwenjs/core/system'

const MyRenderSystem = defineSystem('MyRenderSystem', () => {
  const cameras = useCameraManager()
  onUpdate(() => {
    const state = cameras.get('main')
    if (state) {
      const { x, y, z } = state.worldTransform.position
      // appliquer à votre renderer
    }
  })
})
```

## Codes d'erreur

```ts
const CameraErrorCodes = {
  VIEWPORT_NOT_FOUND:   'CAMERA:VIEWPORT_NOT_FOUND',
  EMPTY_PATH:           'CAMERA:EMPTY_PATH',
  INVALID_SHAKE_OPTIONS: 'CAMERA:INVALID_SHAKE_OPTIONS',
  NOT_A_CAMERA:         'CAMERA:NOT_A_CAMERA',
  PERSPECTIVE_FALLBACK: 'CAMERA:PERSPECTIVE_FALLBACK', // warn uniquement, jamais levé
  PRIORITY_CONFLICT:    'CAMERA:PRIORITY_CONFLICT',    // warn uniquement, jamais levé
}
```
