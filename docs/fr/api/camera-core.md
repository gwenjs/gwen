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

```ts check
// src/camera-setup.ts
import { defineSystem } from '@gwenjs/core/system'
import { useEngine } from '@gwenjs/core'
import { Camera, setCameraViewport } from '@gwenjs/camera-core'

export const CameraSetupSystem = defineSystem('CameraSetupSystem', () => {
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
```

Le système vit dans son propre module. La config déclare les deux plugins par paquet et export :

```ts check
// gwen.config.ts
import { defineConfig } from '@gwenjs/app'

export default defineConfig({
  plugins: [
    { src: '@gwenjs/camera-core', export: 'CameraCorePlugin' },
    { src: './src/camera-setup', export: 'CameraSetupSystem' },
  ],
})
```

## Composants ECS

| Composant | Rôle |
|---|---|
| `Camera` | État principal — position, rotation, projection, flag actif, priorité |
| `FollowTarget` | Déplace la caméra vers le transform d'une autre entité à chaque frame |
| `CameraBounds` | Limite ce qu'une caméra orthographique montre, ou la position d'une caméra, après son mouvement |
| `CameraShake` | Tremblement d'écran basé sur le trauma — déplace et fait tourner la caméra rendue sans modifier `Camera.x/y/z` ni `rotX/Y/Z` |
| `CameraPath` | Marque-page pour l'état de suivi de chemin (index du waypoint courant + progression) |

### Champs de `Camera`

```ts check
import type { InferComponent } from '@gwenjs/core'
import type { Camera as CameraDef } from '@gwenjs/camera-core'

interface Camera {
  active: number // 0 = inactif, 1 = actif
  priority: number // la priorité la plus haute remporte le slot viewport
  projectionType: number // 0 = orthographique, 1 = perspective
  x: number // position monde
  y: number
  z: number
  rotX: number // rotation Euler (radians)
  rotY: number
  rotZ: number
  zoom: number // facteur de zoom orthographique
  fov: number // champ de vision perspective (radians)
  near: number // plans de découpe
  far: number
  noPlace: number // 1 = pas encore de place
}

declare const real: InferComponent<typeof CameraDef>
const shown: Camera = real
declare const own: Camera
const back: InferComponent<typeof CameraDef> = own
```

### Une caméra sans place {#camera-no-place}

`noPlace: 1` sur `Camera` dit que la caméra n'a pas de place : elle prend d'un coup la première pose
que lit son suivi, décalage et bornes compris, puis glisse. Avec 0, par défaut, elle glisse depuis
`x`, `y`, `z`, comme les prefabs et `useCamera` ; `useCamera().setPosition` et un chemin donnent une
place. Un prefab demande « sans place » :
`definePrefab([OrthographicCameraPrefab, { def: Camera, defaults: { noPlace: 1 } }])`.

### Champs de `FollowTarget`

```ts check
import type { InferComponent } from '@gwenjs/core'
import type { FollowTarget as FollowTargetDef } from '@gwenjs/camera-core'

interface FollowTarget {
  // entité cible, telle que la renvoie unpackEntityId(id)
  entityId: { index: number; generation: number }
  lerp: number // part de la distance couverte par 1/60 s [0–1]
  offsetX: number
  offsetY: number
  offsetZ: number
  source: number // 0 selon la projection de la caméra, 1 = 2D, 2 = 3D
  offsetSpace: number // 0 monde, 1 cap
}

declare const real: InferComponent<typeof FollowTargetDef>
const shown: FollowTarget = real
declare const own: FollowTarget
const back: InferComponent<typeof FollowTargetDef> = own
```

`entityId` est un champ `Types.entity`. Passez `unpackEntityId(id)` depuis `@gwenjs/core`. Un
`FollowTarget` ajouté sans `entityId` porte la référence vide (les deux voies à 4294967295) et ne suit rien.

Un suivi lit la pose de sa cible via `transform:2d` (caméra orthographique) ou `transform:3d`
(caméra perspective), jamais son composant `Camera`. `source` force 1 = 2D ou 2 = 3D ; une pose 2D a
z = 0. Une frame couvre `1 - (1 - lerp) ** (dt * 60)` de la distance, `lerp` borné à [0, 1]. La
caméra reste en place tant que l'historique de sa cible n'est pas validé, et quand la cible est
détruite, recyclée ou sans ce transform. Une cible de pool que son pool a libérée est perdue : la
caméra garde sa dernière position, `camera:follow-lost` est émis avec la raison `"dormant"`, et la
cible est suivie de nouveau quand le pool la reprend. Un acteur de pool a besoin d'au moins un
composant pour que le pool puisse le marquer dormant. La pose a un pas de retard sur la cible.
`offsetSpace` 0 ajoute le décalage sur les axes du monde et 1 le fait tourner avec le cap de la
cible (voir Décalage dans le cap) ; toute autre valeur stockée est traitée comme le monde.

### Champs de `CameraBounds`

```ts check
import type { InferComponent } from '@gwenjs/core'
import type { CameraBounds as CameraBoundsDef } from '@gwenjs/camera-core'

interface CameraBounds {
  minX: number
  minY: number
  minZ: number
  maxX: number
  maxY: number
  maxZ: number
  holds: number // orthographique seulement : 0 (défaut) la vue, 1 le centre
}

declare const real: InferComponent<typeof CameraBoundsDef>
const shown: CameraBounds = real
declare const own: CameraBounds
const back: InferComponent<typeof CameraBoundsDef> = own
```

Une caméra orthographique retient sa **vue** : ce qu'elle montre reste entre `minX` et `maxX`, `minY` et `maxY`. La vue est la taille de son viewport divisée par `zoom`, lue à chaque pas : un nouveau zoom, une nouvelle taille du conteneur ou une nouvelle région s'appliquent au pas suivant.

- Pour limiter plutôt le centre de la caméra, passez `holds: "center"` à `setBounds` (`holds: 1` sur le composant). Un `setBounds` sans `holds` revient à la vue.
- Sur un axe où la vue n'est pas plus petite que les limites, la caméra reste au milieu des limites.
- Un côté à `Infinity` ne limite rien. L'autre côté limite toujours.
- La secousse vient après la limite : elle peut montrer un peu de l'extérieur.
- Une caméra tournée (`rotZ`, ou inclinée) est limitée avec la taille de la vue non tournée.
- Sans taille de vue (pas de `screenService`, viewport non enregistré, taille de 0), le centre est limité, et un build dev avertit une fois, [`CAMERA:BOUNDS_NO_VIEW_SIZE`](/fr/api/errors#camera-bounds-no-view-size). Un `zoom` nul, négatif ou non fini limite aussi le centre.

Une caméra perspective ignore `holds` : sa position est limitée en x, y et z. Une caméra orthographique limite `z` sur sa position.

### Champs de `CameraShake`

```ts check
import type { InferComponent } from '@gwenjs/core'
import type { CameraShake as CameraShakeDef } from '@gwenjs/camera-core'

interface CameraShake {
  trauma: number // trauma courant [0–1] — appeler addCameraShake pour en ajouter
  decay: number // trauma perdu par seconde
  maxX: number // décalage maximal sur l'axe droit de la caméra : pixels (orthographique), unités monde (perspective)
  maxY: number // décalage maximal sur l'axe haut de la caméra, même unité
  maxPitch: number // rotation maximale en radians (perspective uniquement)
  maxYaw: number // rotation maximale en radians (perspective uniquement)
  maxRoll: number // rotation maximale en radians
}

declare const real: InferComponent<typeof CameraShakeDef>
const shown: CameraShake = real
declare const own: CameraShake
const back: InferComponent<typeof CameraShakeDef> = own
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

`setCameraViewport`, `getCameraViewport`, `setCameraPath`, `getCameraPath`, `clearCameraPath`, `addCameraShake`, `clearCameraShake`, `setCameraFollow`, `clearCameraFollow` et `getCameraFollow` sont sur la racine du package. Chacun prend le moteur et l'id d'entité caméra. Les cinq verbes de viewport et de chemin lisent ou écrivent les stores de ce moteur via `getCameraStores` ; `CameraSystem` et `useCamera` utilisent ces mêmes stores. Les deux verbes de shake écrivent le composant `CameraShake` et ne touchent pas aux stores. Les trois verbes de suivi écrivent le composant `FollowTarget` (voir [Suivi de cible](#suivi-de-cible)). `getCameraPath` renvoie l'objet stocké. `CameraSystem` ajoute à `elapsed` dessus. `setCameraPath` lève `CameraEmptyPathError` (`CAMERA:EMPTY_PATH`) quand `waypoints` est vide. `setCameraViewport` ne fait qu'enregistrer l'id. Il ne vérifie pas que le viewport existe, comme `setViewport`.

`addCameraShake(engine, camId, intensity, opts?)` ajoute du trauma (le total est plafonné à 1) et enregistre `opts` ; une option omise garde sa valeur enregistrée. Un argument hors plage lève `CameraInvalidShakeOptionsError` (`CAMERA:INVALID_SHAKE_OPTIONS`) : `maxAngle` est en radians, donc `10` (des degrés) lève. Un id qui n'est pas une entité vivante avec un `Camera` lève `CameraNotACameraError` (`CAMERA:NOT_A_CAMERA`). Rien n'est écrit dans les deux cas. `clearCameraShake(engine, camId)` remet le trauma à 0 et garde les options.

```ts check
import type { EntityId, GwenEngine } from '@gwenjs/core'
import {
  CameraPath,
  setCameraViewport,
  setCameraPath,
  getCameraPath,
  clearCameraPath,
  addCameraShake,
  clearCameraShake,
  type CameraPathData,
} from '@gwenjs/camera-core'

declare const engine: GwenEngine
declare const camId: EntityId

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

### Appels dans une boucle de query {#verbs-in-a-query-loop}

Tant qu'une boucle de chunks est ouverte, le moteur retient `destroyEntity`, `removeComponent` et le `addComponent` d'un composant que l'entité n'a pas, ou dont le retrait attend. L'ajout d'un composant que l'entité a déjà s'applique tout de suite. Un acteur créé là exécute sa factory à la fermeture de la boucle, encore dans cette fenêtre. `addCameraShake`, `clearCameraShake`, `setCameraFollow`, `clearCameraFollow` et `setCameraClock` comptent ce qui est retenu : une caméra créée là est acceptée, une caméra retirée ou détruite là lève `CAMERA:NOT_A_CAMERA`, et deux secousses s'additionnent comme hors boucle.

`setCameraFollow` compte aussi ce qui est retenu pour sa cible. Une cible créée là est acceptée, et la caméra la suit dès la première frame après la boucle. Une cible détruite là, même créée là, lève `CAMERA:FOLLOW_TARGET_DEAD`. Un appel fait avant la destruction est accepté, et `camera:follow-lost` dit ensuite `destroyed`.

Trois limites restent. Le transform d'une cible créée là n'est pas vérifié : la factory de son acteur s'exécute à la fermeture de la boucle, donc une cible sans transform est acceptée et `camera:follow-lost` dit ensuite `no-transform`. Un slot de pool que `acquire()` reprend là se lit encore dormant jusqu'à la fermeture de la boucle, et `setCameraFollow` lève `CAMERA:FOLLOW_TARGET_DORMANT`. `getCameraFollow` et `getCameraClock` répondent ce qui est stocké jusqu'à la fermeture de la boucle.

## Chemins de caméra {#camera-paths}

Une caméra avec un chemin stocké (`setCameraPath`) et un composant `CameraPath` va vers un waypoint à la fois, sur sa `duration` en secondes. Une `duration` de 0 saute. Un pas atteint au plus un waypoint : le temps en trop est perdu.

- `position` part du waypoint précédent, sinon de la caméra.
- `rotation` tourne chaque axe par le chemin le plus court. Elle n'est pas écrite quand `lookAt` est donné.
- `zoom` (orthographique) et `fov` (perspective, radians) partent de ceux de la caméra.
- `easing` les courbe tous : `linear` (par défaut), ou `easeIn`, `easeOut`, `easeInOut` suivis de `Quad` ou `Cubic`. Sans suffixe, la courbe est `Quad`.

Un champ non donné garde sa valeur. Un pas sans temps ne déplace rien et n'appelle rien.

`onWaypoint(index)` est appelé une fois pour chaque waypoint atteint, le dernier compris. Sans `loop`, `onComplete` suit. Les deux s'exécutent après le push de toutes les caméras du pas : ce qu'un appel change (place, rotation, chemin) se voit au pas suivant. Dans `onComplete` le chemin est déjà retiré : un chemin lancé là se joue. Un appel qui pose, efface ou remplace un chemin (`setCameraFollow`, `removeComponent(CameraPath)`, une caméra détruite) met fin aux appels de l'ancien.

## Suivi de cible

Une caméra qui porte un `FollowTarget` lit sa cible via un lecteur par moteur, et `CameraSystem` utilise le même que celui renvoyé par `getCameraTargetReader(engine)`. Tout ce qui a besoin de la pose d'une entité suivie (un look-at, un marqueur de HUD) partage sa ref suivie.

Le look-at des [ajusteurs de caméra](#camera-adjusters) le montre.

`read2D(index, generation, out)` lit `transform:2d` et `read3D(index, generation, out)` lit `transform:3d`. Aucun ne prend de bigint. Chacun renvoie un des cinq statuts :

| Statut | Sens |
|---|---|
| `CameraTargetStatus.Ok` (0) | `out` contient la pose |
| `CameraTargetStatus.Pending` (1) | L'historique de la cible n'est pas encore validé, ou sa création attend la fermeture d'une boucle de chunks. `out` n'est pas touché : relisez à la frame suivante |
| `CameraTargetStatus.NoTransform` (2) | La cible est vivante et n'a pas de transform de ce type |
| `CameraTargetStatus.Gone` (3) | La cible est détruite, ou son slot a été recyclé pour une autre entité |
| `CameraTargetStatus.Dormant` (4) | La cible est un acteur de pool que son pool a libéré. `out` n'est pas touché. Il l'emporte sur `NoTransform`, et une lecture du slot renvoie de nouveau `Ok` dès que le pool le reprend |

Le lecteur possède la durée de vie des refs qu'il suit. Une ref est rendue après deux ticks de mise à jour sans lecture, quelle que soit la phase des lecteurs, et quand le moteur s'arrête. Lisez à chaque frame, sinon la lecture suivante repart à `Pending`. Un `FollowTarget` sans `entityId` n'est pas une cible : ne le lisez pas.

### Verbes de suivi

`setCameraFollow(engine, camId, targetId, opts?)` fait suivre une cible à une caméra, `clearCameraFollow(engine, camId)` arrête le suivi et `getCameraFollow(engine, camId)` le lit. N'écrivez le composant `FollowTarget` à la main que si vous avez besoin de ses champs bruts.

```ts check
import type { EntityId, GwenEngine } from '@gwenjs/core'
import { setCameraFollow, getCameraFollow, clearCameraFollow } from '@gwenjs/camera-core'

declare const engine: GwenEngine
declare const camId: EntityId
declare const playerId: EntityId

setCameraFollow(engine, camId, playerId, { lerp: 0.2, offset: { y: -40 } })
getCameraFollow(engine, camId) // { targetId, lerp: 0.20000000298, offset: { x: 0, y: -40, z: 0 }, source: '2d', offsetSpace: 'world' }
clearCameraFollow(engine, camId) // la caméra reste où elle est
```

`opts` est un `FollowOpts` :

| Option | Sens | Défaut |
|---|---|---|
| `lerp` | Part de la distance couverte par 1/60 s, de 0 à 1 | `0.1` |
| `offset` | `{ x?, y?, z? }` ajouté à la position de la cible, nombres finis. Un axe omis vaut 0 | 0 sur chaque axe |
| `source` | `"2d"` ou `"3d"` : le transform à lire | Le transform 2D pour une caméra orthographique, le 3D pour une caméra perspective |
| `offsetSpace` | `"world"` ou `"heading"` : l'espace de `offset`. `"heading"` le fait tourner avec la cible (voir Décalage dans le cap) | `"world"` |

`setCameraFollow` remplace tout le suivi : une option omise revient à son défaut, elle ne garde pas la valeur de l'appel précédent. Il retire le chemin stocké et le composant `CameraPath` de la caméra : un chemin en cours s'arrête et ses `onComplete` et `onWaypoint` ne sont pas appelés. Il lit la cible une fois, donc la caméra la suit dès la première frame.

Il vérifie dans cet ordre, et n'écrit rien quand une vérification échoue :

| Code | Quand |
|---|---|
| `CAMERA:INVALID_FOLLOW_OPTIONS` | `lerp` n'est pas un nombre de 0 à 1, un axe de `offset` n'est pas fini, `source` n'est ni `"2d"` ni `"3d"`, ou `offsetSpace` n'est ni `"world"` ni `"heading"` |
| `CAMERA:NOT_A_CAMERA` | `camId` est détruit ou n'a pas de composant `Camera` |
| `CAMERA:FOLLOW_TARGET_DEAD` | La cible est détruite, ou son slot a été réutilisé par une autre entité |
| `CAMERA:FOLLOW_TARGET_NO_TRANSFORM` | La cible est vivante et n'a pas de transform du type voulu. Un composant `Camera` sur la cible n'est pas lu |
| `CAMERA:FOLLOW_TARGET_DORMANT` | La cible est un acteur de pool que son pool a libéré. Une cible libérée sans transform du type voulu reçoit `CAMERA:FOLLOW_TARGET_NO_TRANSFORM`. Le pool libère en fin de frame : un suivi demandé dans la frame du `release()` est accepté |

`clearCameraFollow` lève `CAMERA:NOT_A_CAMERA` pour un id qui n'est pas une caméra vivante. Une caméra sans suivi est laissée telle quelle. Une caméra qui suivait reste où elle est.

`getCameraFollow` renvoie `{ targetId, lerp, offset, source, offsetSpace }`, avec `source` résolu en `"2d"` ou `"3d"` : le transform que lit la frame. `offsetSpace` vaut `"world"` ou `"heading"`. Une caméra XR renvoie la règle de son option `source` (`"2d"` si elle est omise) bien que la frame ne lise rien. Il renvoie `undefined` pour un id qui n'est pas une caméra vivante, une caméra sans suivi, et un `FollowTarget` sans `entityId`. `lerp` et `offset` sont des flottants 32 bits : `0.2` se relit `0.20000000298`.

Une caméra XR ne lit aucun transform. `setCameraFollow` écrit le suivi quand la cible est vivante, et la frame laisse la caméra tranquille.

### Décalage dans le cap

`offset` est ajouté sur les axes du monde, sauf si le suivi a `offsetSpace: 'heading'`. Il tourne alors avec la cible : la caméra garde sa place par rapport à la direction où la cible regarde.

- Une cible 3D : le cap est son lacet, l'angle de `f = q * (0, 0, -1)` dans le plan xz (l'avant est -Z, `packages/math/src/quat.ts:106`). Au lacet 0 le décalage ne change pas. Au lacet PI/2 (la cible regarde vers -X) `{ z: 6 }` devient `{ x: 6 }`. Seul le lacet d'une cible 3D fait tourner le décalage : le tangage et le roulis ne bougent pas la caméra. Une cible qui regarde droit vers le haut ou droit vers le bas n'a pas de cap : le décalage ne tourne pas.
- Une cible 2D : le cap est sa `rotation`. Le décalage tourne dans le plan xy : `{ y: 10 }` à PI/2 devient `{ x: -10 }`, et `z` est gardé.
- Le transform que lit le suivi choisit la formule, pas la projection : une caméra perspective avec `source: '2d'` fait tourner le décalage dans le plan xy.
- L'échelle n'est pas lue : un sprite miroir avec `scaleX = -1` n'inverse pas le décalage.
- La pose est celle qui est validée, donc le décalage tourne un pas après la cible (`packages/camera-core/src/target-reader.ts:8`, `docs/essentials/engine.md:304`).
- La caméra va vers le but tourné en ligne droite avec un lerp. Elle ne tourne pas autour de la cible. Le suivi déplace la caméra et ne la tourne jamais (`packages/camera-core/src/camera-system.ts:223-240`).
- Un `FollowTarget` écrit à la main avec un `offsetSpace` autre que 0 ou 1 est traité comme le monde. `setCameraFollow` lève `CAMERA:INVALID_FOLLOW_OPTIONS` pour une valeur autre que `"world"` ou `"heading"`.

Une caméra à la troisième personne est une recette, pas un défaut : 3 au-dessus et 6 derrière une cible qui regarde vers -Z, quelle que soit sa direction.

```ts check
import type { EntityId, GwenEngine } from '@gwenjs/core'
import { setCameraFollow } from '@gwenjs/camera-core'

declare const engine: GwenEngine
declare const camId: EntityId
declare const playerId: EntityId

setCameraFollow(engine, camId, playerId, { offset: { y: 3, z: 6 }, offsetSpace: 'heading' })
```

### Cible perdue

Quand une caméra perd la cible qu'elle suit, `CameraSystem` émet `camera:follow-lost` une seule fois, après la boucle caméra de cette frame, et la caméra garde sa dernière position.

| `reason` | Statut lu | Ce qui se passe d'autre |
|---|---|---|
| `"destroyed"` | `Gone` : la cible est détruite ou son slot a été recyclé | Rien : le hook est le seul signalement. Rien n'arrive sur `engine.errors` |
| `"no-transform"` | `NoTransform` : la cible est vivante sans le transform que lit la caméra | `CameraSystem` écrit `CAMERA:FOLLOW_TARGET_NO_TRANSFORM` une fois avec `engine.logger.error`, à côté du hook. Rien n'arrive sur `engine.errors` |
| `"dormant"` | `Dormant` : la cible est un acteur de pool que son pool a libéré | Rien : le hook est le seul signalement. Aucun log, rien n'arrive sur `engine.errors`. La caméra suit de nouveau le slot dès que le pool le reprend |

```ts check
import type { GwenEngine } from '@gwenjs/core'

declare const engine: GwenEngine

engine.hooks.hook('camera:follow-lost', ({ cameraId, targetId, reason }) => {
  // reason vaut "destroyed", "no-transform" ou "dormant"
  console.log(`caméra ${cameraId} a perdu ${targetId} : ${reason}`)
})
```

Le hook n'est émis de nouveau pour la même caméra qu'après qu'elle a de nouveau suivi une cible (`Ok`), qu'elle en vise une autre, ou qu'elle revient après une passe où elle était inactive ou sans viewport. Une lecture `Pending` n'émet rien. Un `FollowTarget` sans `entityId` ne suit rien et n'émet rien. Une cible sans transform qui est ensuite détruite n'est signalée qu'une fois, pour le transform perdu. Une cible de pool libérée puis détruite n'est signalée qu'une fois, avec la raison `"dormant"`. Un handler du hook peut appeler `setCameraFollow` pour suivre une autre cible.

## Stores annexes

Les chaînes et les objets complexes ne peuvent pas être stockés dans les buffers SoA. Les maps (`viewports`, `paths`, `matrices`) restent sur le moteur. `@gwenjs/camera-core/internal` expose `getCameraStores` sans garantie semver. Sur l'entrée publique, les données de viewport et de chemin passent par les verbes ci-dessus.

## Hooks moteur

`CameraSystem` émet ces hooks via `engine.hooks` lorsque la caméra active change sur un viewport ou qu'une caméra perd sa cible :

| Hook | Payload | Quand |
|---|---|---|
| `camera:activate` | `{ viewportId: string, entityId: EntityId }` | Première fois qu'une caméra devient active sur un viewport |
| `camera:deactivate` | `{ viewportId: string }` | La caméra active est désactivée sans remplacement. En build dev, le viewport journalise aussi `CAMERA:NO_ACTIVE_CAMERA`, une fois |
| `camera:switch` | `{ viewportId: string, from: EntityId, to: EntityId }` | La caméra active change d'une entité à une autre |
| `camera:follow-lost` | `{ cameraId: EntityId, targetId: EntityId, reason: "destroyed" \| "no-transform" \| "dormant" }` | Une caméra perd la cible qu'elle suit, une seule fois ; la caméra garde sa dernière position (voir [Suivi de cible](#suivi-de-cible)) |

```ts check
import type { GwenEngine } from '@gwenjs/core'

declare const engine: GwenEngine

engine.hooks.hook('camera:activate', ({ viewportId, entityId }) => {
  console.log(`caméra ${entityId} active sur ${viewportId}`)
})
```

Les hooks `viewport:*` (`viewport:add`, `viewport:resize`, `viewport:remove`) sont déclarés dans
`@gwenjs/schema`.

## Ajusteurs de caméra (pour les auteurs de paquets) {#camera-adjusters}

`addCameraAdjuster(engine, owner, adjust)` écrit chaque caméra une fois qu'elle a sa place : après le suivi ou le chemin et `CameraBounds`, avant le shake et le push. Il ne s'exécute pas pour une caméra XR ou inactive. `owner` nomme votre paquet dans une erreur. Il renvoie un disposer. Un look-at :

```ts check
import { unpackEntityId, type EntityId, type GwenEngine } from '@gwenjs/core'
import {
  addCameraAdjuster,
  CameraTargetStatus,
  getCameraTargetReader,
} from '@gwenjs/camera-core'

declare const engine: GwenEngine
declare const cameraId: EntityId
declare const targetId: EntityId

const reader = getCameraTargetReader(engine)
const { index, generation } = unpackEntityId(targetId)
const pose = { x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, scaleX: 1, scaleY: 1, scaleZ: 1 }

const remove = addCameraAdjuster(engine, 'my-look-at', (camera) => {
  if (camera.cameraId !== cameraId) return
  // Sans pose, ne rien écrire : la dernière visée reste dans `Camera.rotX/Y/Z`.
  if (reader.read3D(index, generation, pose) !== CameraTargetStatus.Ok) return
  const dx = pose.x - camera.x
  const dy = pose.y - camera.y
  const dz = pose.z - camera.z
  camera.rotX = Math.atan2(dy, Math.hypot(dx, dz))
  camera.rotY = Math.atan2(-dx, -dz)
  camera.rotZ = 0
})
```

`camera` est un seul `AdjustedCamera` par moteur, réutilisé pour chaque caméra : copiez ce que vous gardez. `cameraId` et `viewportId` sont en lecture seule. **La place et la rotation ne sont pas gardées de la même façon :**

| Écriture | Gardée |
|---|---|
| `x`, `y`, `z` | Cette passe seulement : vers le renderer, avec le shake en plus, jamais dans `Camera.x/y/z`. Le suivi n'en part pas, les limites ne la contraignent pas à nouveau |
| `rotX`, `rotY`, `rotZ` | Dans `Camera.rotX/Y/Z`, sans le shake. Écrivez-la donc absolue : `rotY += x` s'accumule à chaque passe |

**Quand un ajusteur s'exécute :**

- Dans un pas.
- Dans une image qui pousse une caméra, une nouvelle par exemple.
- Dans une lecture du jeu (`screenToRay`, `screenToWorld`, `CameraManager.get()` dans un pas) tant qu'une caméra attend son premier passage : une fois par lecture. La lecture ne garde rien dans `Camera`, la rotation comprise.
- Dans une image qui montre une caméra qu'une autre cachait : la caméra du dessus est détruite, endormie ou inactive, et une nouvelle caméra plus basse prend sa viewport. Chaque caméra cachée de cette viewport est ajustée. `x`, `y`, `z` partent de sa place du dernier pas avant les ajusteurs : `x += 1` n'ajoute qu'une fois. `rotX/Y/Z` partent de `Camera` : un `setRotation()` fait depuis ce pas est gardé. Le shake de ce pas est posé sur ce que vous écrivez, et le trauma ne bouge pas. Sans ajusteur à ce pas, la caméra est montrée telle que le pas l'a laissée.

**`camera.waypoint`** est le waypoint du [chemin](#camera-paths) qui a donné sa place à la caméra dans cette passe : l'objet de votre chemin, aussi dans le pas qui le termine. Il vaut `undefined` sans chemin, avec un suivi, dans un pas sans temps pour la caméra (`timeScale` 0 sur l'horloge de simulation) et dans toute image. Vous ne pouvez pas l'écrire.

- **Ordre :** celui des appels. Chaque ajusteur lit ce que le précédent a écrit : un look-at ajouté après une grille de pixels vise depuis la place arrondie.
- **Une exception**, ou une valeur non finie (`NaN`, ou trop grande pour un flottant 32 bits) : signalée une fois sur `engine.errors` (`CORE:PLUGIN_RUNTIME_ERROR`, cible `owner`) et l'ajusteur est retiré. Aucune de ses écritures n'atteint le renderer ni `Camera`. La caméra est dessinée, et les autres ajusteurs s'exécutent.
- **Retrait :** un second appel du disposer ne fait rien, et un ajusteur peut l'appeler sur lui-même. Ajouté alors qu'un scope est courant (le `setup` d'un plugin, un système), il disparaît aussi avec ce scope. Après un `await` dans `setup`, gardez le disposer et appelez-le dans `teardown`.

## Pipeline `CameraSystem`

À chaque frame, `CameraSystem` exécute les étapes suivantes :

1. `CameraManager.clearFrame()` — les états périmés sont écartés
2. Pour chaque entité avec `Camera.active = 1` :
   - Application de `FollowTarget` (lerp lié au temps vers le transform de la cible) — **ou** avancement du [chemin de caméra](#camera-paths) : place, rotation, zoom ou fov
   - Contrainte aux `CameraBounds`
   - Exécution des [ajusteurs de caméra](#camera-adjusters) : leur place vaut pour cette passe, leur rotation est gardée dans `Camera.rotX/Y/Z`
   - Calcul du décalage et de la rotation `CameraShake` (ne modifie **pas** `Camera.x/y/z` ni `rotX/Y/Z`)
   - Push du `CameraState` vers `CameraManager`
3. Appel de `onWaypoint` et `onComplete` des [chemins de caméra](#camera-paths), puis détection des changements sémantiques par viewport et émission de `camera:activate / deactivate / switch`
4. Émission de `camera:follow-lost` pour chaque suivi qui a perdu sa cible pendant cette passe

## Exigences et contrat de phase

`CameraCorePlugin` exige les services `cameraManager` et `viewportManager`. Sans `gwen:viewports`,
`engine.use(CameraCorePlugin())` rejette `CORE:PLUGIN_DEPENDENCY_MISSING`. `screenService` est
optionnel. Sans lui, ce plugin n'enregistre pas de fournisseur de bornes orthographiques, et
`CameraBounds` limite le centre d'une caméra orthographique, pas sa vue.

Un fournisseur de caméra écrit l'état `CameraStateStore` au plus tard dans `engine:after-update`.
Les renderers lisent cet état dans `engine:render`. `CameraSystem` écrit dans `onAfterUpdate`
après `clearFrame()`. La vérification est `runCameraProviderConformance(engine, { viewportId })`
depuis `@gwenjs/renderer-core/testing`.

## Multi-caméra / priorité

Plusieurs caméras peuvent cibler le même viewport. Celle avec la `Camera.priority` la plus haute
l'emporte. À priorité égale, la dernière entité ayant poussé son état gagne.

## Construire un handle de caméra personnalisé

```ts check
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

```ts check
import { CameraErrorCodes } from '@gwenjs/camera-core'

export const listed = {
  VIEWPORT_NOT_FOUND: 'CAMERA:VIEWPORT_NOT_FOUND',
  EMPTY_PATH: 'CAMERA:EMPTY_PATH',
  FOLLOW_TARGET_DEAD: 'CAMERA:FOLLOW_TARGET_DEAD',
  FOLLOW_TARGET_DORMANT: 'CAMERA:FOLLOW_TARGET_DORMANT',
  FOLLOW_TARGET_NO_TRANSFORM: 'CAMERA:FOLLOW_TARGET_NO_TRANSFORM',
  INVALID_FOLLOW_OPTIONS: 'CAMERA:INVALID_FOLLOW_OPTIONS',
  INVALID_SHAKE_OPTIONS: 'CAMERA:INVALID_SHAKE_OPTIONS',
  INVALID_CLOCK: 'CAMERA:INVALID_CLOCK', // build dev seulement, un `clock` qui n'est ni "sim" ni "real"
  FEATURE_DISABLED: 'CAMERA:FEATURE_DISABLED', // build dev seulement, `clock: "real"` avec `cameraRealClock` désactivé
  NOT_A_CAMERA: 'CAMERA:NOT_A_CAMERA',
  PERSPECTIVE_FALLBACK: 'CAMERA:PERSPECTIVE_FALLBACK', // warn uniquement, jamais levé
  PRIORITY_CONFLICT: 'CAMERA:PRIORITY_CONFLICT', // warn uniquement, jamais levé
} satisfies typeof CameraErrorCodes
```
