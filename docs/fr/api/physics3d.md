---
title: "@gwenjs/physics3d"
description: "Référence API pour @gwenjs/physics3d."
---

# @gwenjs/physics3d

`pnpm add @gwenjs/physics3d`

Module de moteur physique 3D propulsé par Rapier3D. Fournit la dynamique des corps rigides, la détection de collisions, les événements de capteur, les groupes de collision et les colliders de maillage accélérés par BVH.

```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import {
  Physics3DPlugin,
  useBoxCollider,
  useDynamicBody,
} from "@gwenjs/physics3d";
import type { BoxColliderHandle, DynamicBodyHandle } from "@gwenjs/physics3d";

const plugin = Physics3DPlugin({ gravity: { y: -9.81 } });

const Position = defineComponent({
  name: "DocsPhysics3dPos",
  schema: { x: Types.f32, y: Types.f32, z: Types.f32 },
  defaults: { x: 0, y: 0, z: 0 },
});

const CratePrefab = definePrefab([{ def: Position, defaults: { x: 0, y: 0, z: 0 } }]);

export const CrateActor = defineActor(CratePrefab, () => {
  const body: DynamicBodyHandle = useDynamicBody({ mass: 5, fixedRotation: true });
  const zone: BoxColliderHandle = useBoxCollider({ w: 1, h: 1, d: 1, sensor: true });
  zone.onEnter((other) => {
    void other;
    void body;
  });
});

void plugin;
```

## Configuration du module

Enregistrez le module dans `gwen.config.ts` :

```ts check
// gwen.config.ts
import { defineConfig } from '@gwenjs/app'
import physics3d from '@gwenjs/physics3d/module'

export default defineConfig({
  modules: [
    physics3d({
      gravity: { x: 0, y: -9.81, z: 0 },
      maxEntities: 10_000,
      qualityPreset: 'medium',
      debug: false,
      maxLinearVelocity: 400,
      vite: {
        bvhPrebake: false,
      },
    }),
  ],
})
```

### Physics3DConfig

| Champ | Type | Défaut | Description |
|---|---|---|---|
| `gravity` | `Partial<Vec3>` | `{ x: 0, y: -9.81, z: 0 }` | Vecteur de gravité. Un composant manquant utilise le composant par défaut (x 0, y -9.81, z 0) (`readGravityAxis` dans `packages/physics3d/src/config.ts`). |
| `maxEntities` | `number` | `10_000` | Nombre maximum d'entités physiques |
| `qualityPreset` | `QualityPreset` | `'medium'` | Qualité du solveur : `'low'`, `'medium'`, `'high'` ou `'esport'` |
| `debug` | `boolean` | `false` | Active les journaux de débogage physique à l'exécution |
| `coalesceEvents` | `boolean` | `true` | Fusionne les événements d'une paire de colliders en un pas de physique : le premier, et le dernier quand il est de l'autre sorte. `false` donne chaque traversée |
| `maxLinearVelocity` | `number` | `400` | Plafond de vitesse linéaire (m/s). Aussi le plafond Rapier après chaque sous-pas. Un corps dynamique plus rapide est ramené à ce plafond et reste actif |
| `vite` | `object` | — | Options du plugin Vite au moment du build (voir ci-dessous) |
| `vite.bvhPrebake` | `boolean` | `false` | Pré-compile le BVH pour `useMeshCollider('./x.glb')` et `preloadMeshCollider('./x.glb')` au moment du build |

Le champ `layers` a été retiré. Toute valeur autre que `undefined` est refusée au chemin `layers`, par le build et par `engine.use`. Déclarez les groupes avec `defineCollisions` et donnez son `group` à chaque collider. `linkGroups(a, b)` lie deux groupes de tables qui ne sont pas les vôtres : appelez-la avant de créer les corps, ou appelez `setGroup` avec le même groupe sur un collider créé avant. Voir [`@gwenjs/physics-core`](/fr/api/physics-core#groupes-de-collision).

## Comportement Rapier 0.36

Rapier limite la vitesse linéaire après chaque sous-pas du solveur. Le plafond par défaut est 400 m/s. `maxLinearVelocity` règle le plafond de GWEN et ce plafond Rapier (`set_max_linear_velocity` dans `crates/gwen-core/src/physics2d/world.rs` et `crates/gwen-core/src/physics3d/world.rs`). Un nouveau monde 2D part de 400 fois son unité de longueur (20000 au défaut de 50), un nouveau monde 3D de 400 (`DEFAULT_MAX_LINEAR_VELOCITY` dans `crates/gwen-core/src/physics2d/world.rs` et `crates/gwen-core/src/physics3d/world.rs`). Une valeur non finie, nulle ou négative est refusée et les deux plafonds restent.

Un corps s'endort après une demi-seconde sous le seuil de sommeil (`default_time_until_sleep` dans `rapier3d-0.36.1/src/dynamics/rigid_body_components.rs`, le test `a_resting_box_sleeps_after_half_a_second` dans `crates/gwen-core/tests/physics3d_rapier_036.rs`). Une île s'endort une fois que chaque corps qui la compose est éligible (le test `an_island_sleeps_only_when_every_body_is_eligible` dans `crates/gwen-core/tests/physics3d_rapier_036.rs`).

Avec un sous-pas de CCD, une boîte dynamique rapide ne traverse pas un mur fixe mince, même si son propre drapeau CCD est éteint (le test `low_preset_does_not_tunnel_a_fast_box` dans `crates/gwen-core/tests/physics2d_rapier_036.rs`). Le préréglage Low garde ce sous-pas (`solver_config` dans `crates/gwen-core/src/physics_common/quality.rs`). Zéro sous-pas coupe cette CCD, et la même boîte traverse le mur (le test `ccd_off_with_zero_substeps_tunnels` dans `crates/gwen-core/src/physics2d/world.rs`).

Des itérations de solveur en plus ajoutent des sous-pas pour toute l'île qui contient le corps. En 2D, `additionalSolverIterations` est stocké à 16 au plus (`additionalSolverIterations` dans `packages/physics2d/src/types/api.ts`, `MAX_BODY_ADDITIONAL_SOLVER_ITERATIONS` dans `crates/gwen-core/src/physics2d/world.rs`). En 3D, `set_body_solver_iterations` utilise le même plafond 0–16 (`MAX_BODY_ADDITIONAL_SOLVER_ITERATIONS` et `set_body_solver_iterations` dans `crates/gwen-core/src/physics3d/world.rs`). 0 n'ajoute aucun sous-pas. 17 et au-dessus sont stockés comme 16. Le plugin physics3d invoque `physics3d_set_body_solver_iterations` seulement quand le nombre choisi est supérieur à 0 (`QUALITY_ITER_MAP` dans `packages/physics3d/src/plugin/body-management.ts`).

## Composables

Tous les composables sont importés depuis `@gwenjs/physics3d` et doivent être appelés à l'intérieur de `defineActor`.

### Corps

Un acteur porte un seul corps : un second composable de corps lève `PHYSICS3D:BODY_ALREADY_EXISTS`. Le corps est construit à la fin de la factory, ou à son premier usage. Une réutilisation de pool garde le même corps 3D : joints, contrôleur de personnage et formes ajoutées par le service restent. La 2D en construit un nouveau : ce que le service avait ajouté disparaît.

#### useDynamicBody(options?)

```ts check
import type { DynamicBodyOptions, DynamicBodyHandle } from '@gwenjs/physics3d'

declare function useDynamicBody(options?: DynamicBodyOptions<"3d">): DynamicBodyHandle
```

Ajoute un corps dynamique. Champs copiés : `mass?`, `gravityScale?`, `linearDamping?`, `angularDamping?`, `ccdEnabled?`, `initialPosition?`, `initialRotation?`, `initialLinearVelocity?`, `initialAngularVelocity?`, `fixedRotation?`, `quality?`. Un corps n'a ni `layer` ni `mask` : posez un `group` sur chaque collider. `material` et `isSensor` sont sur le type et ne sont pas appliqués. Il n'y a pas de champ `restitution`. `mass` est la masse totale du corps, 1 kg sans valeur, formes ajoutées par le service comprises : la `density` d'une forme n'a aucun effet sur lui. Avant, chaque forme ajoutait sa densité x volume : pour garder ce poids, donnez `mass` = ancienne masse (1 sans valeur) + densité x volume de chaque forme. Un corps créé par `createBody` du service les ajoute toujours.

Un capteur d'un acteur ne change rien au mouvement de son corps. Seuls, les capteurs comptent : un corps sans autre forme garde leur poids. Un capteur du service fait de même. Pour lui donner un poids sur un corps de `physics.createBody`, donnez `density` à un capteur boîte, sphère, capsule, convexe ou compound, un nombre en kg/m³.

`density` est une option de `useBoxCollider`, `useSphereCollider`, `useCapsuleCollider`, `useConvexCollider` et de chaque forme de `useCompoundCollider`. Sur un acteur, une `density` au-dessus de 0 dit seulement que la zone compte, pour le centre et la rotation : chaque forme compte pareil par unité de volume. Le poids reste la `mass` du corps, 1 kg sans valeur, donc `0.1` et `5` donnent le même résultat. Une zone à 0 ne change rien. Le nombre n'est en kg/m³ que pour les colliders du service. Une `density` sans effet écrit `PHYSICS3D:DENSITY_IGNORED` en dev.

Un corps rapide s'arrête déjà sur les corps statiques. `ccdEnabled: true` l'arrête aussi sur les corps cinématiques et dynamiques, pas sur un autre corps qui l'a.

**Retourne :** `DynamicBodyHandle`

```ts check
import { defineActor, definePrefab } from '@gwenjs/core/actor'
import { useDynamicBody, useSphereCollider } from '@gwenjs/physics3d'

const BallPrefab = definePrefab([])

export const BallActor = defineActor(BallPrefab, () => {
  const body = useDynamicBody({ mass: 5, fixedRotation: true })
  useSphereCollider({ radius: 1 })
  void body
})
```

#### useStaticBody(options?)

```ts check
import type { StaticBodyOptions, StaticBodyHandle } from '@gwenjs/physics3d'

declare function useStaticBody(options?: StaticBodyOptions<"3d">): StaticBodyHandle
```

Ajoute un corps fixe. `StaticBodyOptions<"3d">` liste `isSensor` et `material`, qui ne sont pas appliqués. Un corps n'a ni `layer` ni `mask` : posez un `group` sur chaque collider, heightfield compris. Le handle a `bodyId`, `active`, `enable()` et `disable()`.

```ts check
import { defineActor, definePrefab } from '@gwenjs/core/actor'
import { useStaticBody, useMeshCollider } from '@gwenjs/physics3d'

const TerrainPrefab = definePrefab([])

// La forme chemin demande vite.bvhPrebake: true. Sans cela l'appel lève PHYSICS3D:INVALID_SHAPE.
export const TerrainActor = defineActor(TerrainPrefab, () => {
  useStaticBody()
  useMeshCollider('./terrain.glb')
})
```

#### useKinematicBody(options?)

```ts check
import type { KinematicBodyOptions, KinematicBodyHandle } from '@gwenjs/physics3d'

declare function useKinematicBody(options?: KinematicBodyOptions<"3d">): KinematicBodyHandle
```

Ajoute un corps cinématique. Champs : `initialPosition?`, `initialRotation?`, `fixedRotation?`. La gravité ne le déplace pas.

**Retourne :** `KinematicBodyHandle`

```ts check
import { defineActor, definePrefab } from '@gwenjs/core/actor'
import { useKinematicBody, useCapsuleCollider } from '@gwenjs/physics3d'

const PlayerPrefab = definePrefab([])

export const PlayerActor = defineActor(PlayerPrefab, () => {
  const body = useKinematicBody({ fixedRotation: true })
  useCapsuleCollider({ radius: 0.4, height: 1.2 })
  void body
})
```

#### useCharacterController(options?)

`useCharacterController(options?: CharacterControllerOpts): UseCharacterControllerHandle`

Fait de l'acteur un personnage : son corps cinématique, piloté par `move(velocity, dt)` sur les pentes, les marches et les plateformes mobiles. Options : `stepHeight` (0.35 m), `slopeLimit` (45, degrés), `skinWidth` (0.02 m), `snapToGround` (0.2 m), `slideOnSteepSlopes` et `applyImpulsesToDynamic` (true). Le handle donne `grounded`, `groundNormal` et `groundEntity`. `teleport(x, y, z)` place le héros aussitôt à un endroit. `face(x, z)` le tourne autour de Y pour que son avant, +Z, regarde vers `(x, z)`, après le pas physique suivant. `onMeet(cb)` ajoute un callback que `move()` appelle avec `(other, contact)` pour chaque corps solide que le héros rencontre. Un monde en contient 32. Guide : [Contrôleur de personnage](/fr/physics/character-controller).

### Colliders

Une boîte, une sphère, une capsule, un mesh, un convex et un compound vont sur l'unique corps de l'acteur, dans n'importe quel ordre avec le composable de corps, plusieurs formes sur un seul corps. Seule, une forme crée un corps statique au nœud de l'acteur. Un heightfield fait de même. Un compound est la forme courte de plusieurs appels de formes, dans l'ordre de sa liste ; une liste vide n'ajoute rien. Le `colliderId` d'une forme est son index dans l'acteur.

`useMeshCollider` prend `sensor` (`isSensor` avant) et pas de `oneWay`. Le mesh est construit après la factory : `status` y vaut `'loading'`. `ready` se règle une seule fois : elle se résout quand le mesh entre dans le monde pour la première fois, après la construction du corps pour un petit mesh, après le chargement pour un fichier pré-calculé ou un mesh de 500 triangles ou plus. Elle rejette quand le mesh, ou un matériau posé pendant le chargement, est refusé, quand le chargement échoue, quand l'acteur finit avant, ou quand le moteur finit pendant un chargement. Elle reste en attente après `remove()` ou `abort()`, et quand le moteur finit alors que le corps est désactivé.

#### useBoxCollider(options)

```ts check
import type { BoxColliderOptions, BoxColliderHandle } from '@gwenjs/physics3d'

declare function useBoxCollider(options: BoxColliderOptions<"3d">): BoxColliderHandle
```

Met une boîte sur le corps de l'acteur. `w`, `h` et `d` sont les tailles entières. `d` vaut `w` par défaut. Les demi-tailles stockées sont ces tailles divisées par 2. Optionnel : `offsetX`, `offsetY`, `offsetZ`, `sensor`, `oneWay`, `group`, `material`, `friction`, `restitution`. Un `friction` ou `restitution` explicite remplace ce champ du preset `material`, `0` compris. `oneWay?: boolean` — Une plateforme à sens unique ne retient les corps que par le dessus, le côté opposé à la gravité. Si la plateforme est tournée, ce côté tourne avec elle. L'angle de l'autre corps ne compte pas.

```ts check
import { useBoxCollider, useHeightfieldCollider } from '@gwenjs/physics3d'

// Plusieurs formes sans composable de corps : un seul corps statique.
useHeightfieldCollider({ heights: new Float32Array(16), rows: 4, cols: 4, scaleX: 32, scaleZ: 32 })
useBoxCollider({ w: 1, h: 2, d: 1 })
```

#### useSphereCollider(options)

```ts check
import type { SphereColliderOptions, SphereColliderHandle } from '@gwenjs/physics3d'

declare function useSphereCollider(options: SphereColliderOptions<"3d">): SphereColliderHandle
```

Met une sphère sur le corps de l'acteur. Champs : `radius`, optionnels `offsetX`, `offsetY`, `offsetZ`, `sensor`, `oneWay`, `group`, `material`, `friction`, `restitution`. Un `friction` ou `restitution` explicite remplace ce champ du preset `material`, `0` compris.

```ts check
import { useSphereCollider } from '@gwenjs/physics3d'

useSphereCollider({ radius: 0.5 })
```

#### useCapsuleCollider(options)

```ts check
import type { CapsuleColliderOptions, CapsuleColliderHandle } from '@gwenjs/physics3d'

declare function useCapsuleCollider(options: CapsuleColliderOptions<"3d">): CapsuleColliderHandle
```

Met une capsule sur le corps de l'acteur. `height` est la longueur du cylindre, sans les bouts ronds ; la capsule 2D prend la hauteur totale. La demi-hauteur stockée est `height / 2`. `axis` vaut `'x'`, `'y'` (défaut) ou `'z'`. Les autres champs optionnels, `sensor`, `oneWay` et `group` compris, sont ceux de la sphère. Un `friction` ou `restitution` explicite remplace ce champ du preset `material`, `0` compris.

```ts check
import { useCapsuleCollider } from '@gwenjs/physics3d'

useCapsuleCollider({ radius: 0.4, height: 1.2 })
```

#### useMeshCollider(path | handle | options)

```ts check
import type {
  BakedMeshColliderOptions,
  GlbMeshColliderOptions,
  GlbPath,
  MeshColliderHandle3D,
  PreloadedBvhHandle,
  PhysicsGroup,
} from '@gwenjs/physics3d'

declare function useMeshCollider(path: GlbPath, options?: GlbMeshColliderOptions): MeshColliderHandle3D

declare function useMeshCollider(handle: PreloadedBvhHandle, options?: BakedMeshColliderOptions): MeshColliderHandle3D

declare function useMeshCollider(options: {
  vertices?: Float32Array
  indices?: Uint32Array
  sensor?: boolean
  group?: PhysicsGroup
  offsetX?: number
  offsetY?: number
  offsetZ?: number
  material?: string
  friction?: number
  restitution?: number
}): MeshColliderHandle3D

// GlbPath : un littéral de chaîne, relatif, qui se termine par .glb
// type GlbPath = `./${string}.glb` | `../${string}.glb`
// BakedMeshColliderOptions : les options ci-dessus sans vertices ni indices
// GlbMeshColliderOptions : BakedMeshColliderOptions plus
// mesh?: string (le nom du mesh à pré-calculer, lu au build : un littéral de chaîne dans un objet écrit dans l'appel)
```

Ajoute un collider de maillage triangulé (maille polygonale arbitraire). Destiné à la géométrie statique uniquement. Prend des données de sommets/indices explicites, un chemin `.glb` relatif, ou un handle de `preloadMeshCollider(url)` en premier argument. La forme chemin demande `vite.bvhPrebake: true` : le build pré-calcule le fichier et réécrit l'appel en gardant les autres options. `mesh` nomme le mesh à pré-calculer : le mesh de ce nom, ou un mesh dont le nom finit par `_col`, `_collision` ou `_phys`. Sans `mesh`, le build pré-calcule le premier mesh en triangles du fichier. Le build ne réécrit un appel que si le chemin est un littéral de chaîne ou un identifiant lié par `const` à un tel littéral visible à l'appel (la même portée ou une portée englobante du même module ; un nom aussi déclaré avec `var`, `enum`, `namespace` ou `import name =` n'est pas suivi ; par exemple `const path = "./terrain.glb"` : la déclaration reste, seul l'argument change), si les options (quand il y en a) sont un littéral d'objet écrit dans l'appel, sans spread ni clé calculée, et si `mesh` (quand il est donné) est un littéral de chaîne écrit une seule fois. Un chemin qui arrive au runtime sans être réécrit lève `PHYSICS3D:INVALID_SHAPE`, avec une ligne de correction en dev : l'option est désactivée, le chemin est tenu dans autre chose qu'un tel `const` (un `let`, un paramètre, un import, un nom déstructuré, un gabarit, un autre identifiant), les options sont une variable (`const opts: GlbMeshColliderOptions = { friction: 1 }`), les options contiennent un spread ou une clé calculée, ou `mesh` n'est pas un littéral de chaîne ou est répété. Un chemin dans une variable `let` ou de type `string` ne passe pas le typage. Une liaison `const` d'un chemin littéral passe le typage et le build la suit. Une variable d'options typée passe aussi le typage, mais le build ne la réécrit pas : écrivez les options dans l'appel. Optionnels : `offsetX`, `offsetY`, `offsetZ`, `sensor`, `group`, `material`, `friction`, `restitution`. Un `friction` ou `restitution` explicite remplace ce champ du preset `material`, `0` compris. La forme handle prend le handle renvoyé par `preloadMeshCollider(url)`, et les mêmes options sans `mesh` : le mesh a été choisi quand le fichier a été pré-calculé. `rebuild()` les garde.

```ts check
import { preloadMeshCollider, useMeshCollider } from '@gwenjs/physics3d'

const terrainBvh = preloadMeshCollider('./terrain.glb')
const myFloat32Array = new Float32Array(9)
const myUint32Array = new Uint32Array(3)

// Basé sur un chemin (déclenche le pré-calcul BVH quand vite.bvhPrebake est true)
useMeshCollider('./terrain.glb')

// Handle préchargé (voir preloadMeshCollider plus bas)
useMeshCollider(terrainBvh, { friction: 0.8 })

// Données de sommets manuelles
useMeshCollider({ vertices: myFloat32Array, indices: myUint32Array, friction: 0.5, restitution: 0.7 })
```

#### preloadMeshCollider(path | url)

```ts check
import type { GlbPath, PreloadedBvhHandle } from '@gwenjs/physics3d'

declare function preloadMeshCollider(path: GlbPath, options?: { mesh?: string }): PreloadedBvhHandle
declare function preloadMeshCollider(url: string): PreloadedBvhHandle

// PreloadedBvhHandle :
//   status: 'loading' | 'ready' | 'error'
//   url: string
//   ready: Promise<void>
```

Lance le téléchargement d'un fichier BVH pré-calculé avant l'apparition de l'acteur qui en a besoin. Passez le handle à `useMeshCollider(handle, options?)` : le collider lit le fichier dans le même cache par moteur, donc sans second téléchargement. Deux formes. La forme chemin prend un chemin `.glb` relatif (`GlbPath`) écrit comme littéral de chaîne ou tenu dans une liaison `const` d'un tel littéral visible à l'appel (la même portée ou une portée englobante du même module ; un nom aussi déclaré avec `var`, `enum`, `namespace` ou `import name =` n'est pas suivi), et `mesh` pour seule option (même sens que dans `useMeshCollider`). Elle demande `vite.bvhPrebake: true` : le build pré-calcule le fichier et réécrit l'appel en forme url, `preloadMeshCollider(import.meta.env.BASE_URL + "bvh-<hash>.bin")`, la même url que celle de `useMeshCollider` : les deux partagent un seul téléchargement. La forme url prend un fichier BVH `.bin` que vous servez, téléchargé tel qu'écrit (`base` n'est pas ajouté), sans option. Un chemin `.glb` qui arrive au runtime lève `PHYSICS3D:INVALID_SHAPE`, avec une ligne de correction en dev, que le build ne l'ait pas réécrit (option désactivée, chemin tenu dans autre chose qu'une liaison `const` de chaîne, options en variable, avec un spread ou une clé calculée, autres que `mesh`, ou `mesh` qui n'est pas un littéral de chaîne écrit une seule fois) ou que vous ayez écrit une url dont le chemin finit par `.glb`. Ce contrôle passe en premier : il n'exige pas de moteur et ne lance aucun téléchargement. L'appel exige un moteur courant (`engine.run`, ou une factory d'acteur, de système ou de scène) ; sinon il lève `GwenContextError` `CORE:OUTSIDE_ENGINE_CONTEXT`. `ready` se résout toujours : un téléchargement en échec met `status` à `'error'`.

#### useConvexCollider(options)

```ts check
import type { PhysicsGroup } from '@gwenjs/physics3d'

declare function useConvexCollider(options: {
  vertices: Float32Array
  sensor?: boolean
  density?: number
  group?: PhysicsGroup
  material?: string
  friction?: number
  restitution?: number
}): {
  readonly colliderId: number
  readonly isSensor: boolean
  enabled: boolean
  setMaterial(material: { friction?: number; restitution?: number }): void
  setGroup(group: PhysicsGroup): void
  remove(): void
  readonly touching: number
  onEnter(fn: (other: bigint) => void): void
  onExit(fn: (other: bigint) => void): void
}
```

Ajoute un collider d'enveloppe convexe à partir d'un nuage de sommets (`useConvexCollider` dans `packages/physics3d/src/composables/use-convex-collider.ts`). Plus rapide qu'un trimesh ; adapté aux corps dynamiques. `useConvexCollider` et chaque forme de `useCompoundCollider` prennent `sensor` (`isSensor` avant). Il va sur le corps de l'acteur dans n'importe quel ordre, prend `sensor` (`isSensor` avant) et copie les sommets à l'appel. Une coque refusée lève à la construction du corps, et l'acteur ne garde aucun corps. Un chemin `.glb` n'est pas accepté. Un `friction` ou `restitution` explicite remplace ce champ du preset `material`, `0` compris.

```ts check
import { useConvexCollider } from '@gwenjs/physics3d'

useConvexCollider({ vertices: new Float32Array(12) })
```

#### Zones de déclenchement {#trigger-zones}

Chaque poignée de collider d'un acteur, capteur ou solide, dit qui le touche. `touching` est le nombre d'autres qui le touchent après le dernier pas. `onEnter(fn)` exécute `fn(other)` quand l'entité `other` commence à le toucher, `onExit(fn)` quand elle ne le touche plus, même si elle meurt. Une entité avec plusieurs colliders compte une fois. Les fonctions s'exécutent après `physics:collision` et `onContact`, et restent d'une vie à l'autre d'un acteur en pool. Après `remove()`, un retour au pool ou un despawn, `touching` vaut 0 et elles ne s'exécutent pas. Une exception dans l'une d'elles fait comme une exception dans `onContact`. `useCompoundCollider` retourne aussi `colliders` : la poignée de chaque forme, dans l'ordre de `colliderIds`.

```ts check
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { useBoxCollider } from "@gwenjs/physics3d";

export const PlateActor = defineActor(definePrefab([]), () => {
  const plate = useBoxCollider({ w: 2, h: 0.5, d: 2, sensor: true });
  plate.onEnter((other) => console.log("enter", other));
  plate.onExit(() => console.log("left on it", plate.touching));
});
```

### Événements

`onContact` suit la vie de son acteur. `onAnyContact` renvoie une fonction qui retire son callback.

#### onContact(callback)

```ts check
import type { Contact3D } from '@gwenjs/physics3d'
import type { EntityId } from '@gwenjs/schema'

declare function onContact(callback: (other: EntityId, contact: Contact3D) => void): void
```

`callback(other, contact)` s'exécute quand un contact solide de l'acteur commence, une fois par paire de colliders, quel que soit le côté de l'acteur. Appelez-le dans un acteur. Ailleurs il lève `CORE:OUTSIDE_ACTOR_CONTEXT` : un système ou une scène utilise `onAnyContact((a, b, contact) => {})`.

- `contact` est un seul objet réutilisé : `self` et `otherCollider` (ids de collider), `otherGroup` (le groupe qu'a `otherCollider` maintenant, `undefined` sans groupe), puis `normalX`, `normalY` et `normalZ`, la normale unitaire vers l'acteur. Sur un sol, `normalY` est positif. Lisez-le pendant l'appel : en dev, une lecture plus tard lève `PHYSICS:CONTACT_EXPIRED`.
- Une fin ne l'appelle pas : utilisez `onContactEnd((other) => {})`. Une paire avec un capteur n'appelle ni l'un ni l'autre : utilisez `onEnter` et `onExit` de la poignée du collider.
- Un chunk de tilemap n'a pas d'entité : `onContact` ne s'exécute pas pour lui, `touching` le compte.
- Un acteur relâché n'entend rien avant sa prochaine vie.

`physics:collision` et `getCollisionContacts()` donnent chaque début et chaque fin comme un `CollisionContact`.

`coalesceEvents` est actif par défaut. En un pas de physique, les événements d'une paire de colliders sont fusionnés : le premier est gardé, et le dernier quand il est de l'autre sorte. Ainsi `end, start, end` donne `end`. `onContact` s'exécute aux débuts qui restent, et `onContactEnd` aux fins. `coalesceEvents: false` donne chaque traversée.

Avec `coalesceEvents: false`, un corps très rapide qui traverse un capteur peut démarrer ou terminer la même paire plus d'une fois en un pas. `dedupeContactsByPair`, de `@gwenjs/physics3d`, garde le premier événement de chaque sorte : `end, start, end` donne `end, start`. Ce helper 3D compare les deux entités et les deux ids de collider. Servez-vous-en pour réagir une fois par paire, jamais pour savoir si deux corps se touchent encore. Pour le savoir, lisez le dernier événement de cette paire dans la liste complète (`getCollisionContacts()`). Lisez cette liste après le pas de physique : dans un handler de collision ou de capteur, elle est vide.

```ts check
import { defineActor, definePrefab } from '@gwenjs/core/actor'
import { onContact } from '@gwenjs/physics3d'

const EnemyPrefab = definePrefab([])

export const EnemyActor = defineActor(EnemyPrefab, () => {
  onContact((other, contact) => {
    console.log('Contact', other, contact.self, contact.otherCollider, contact.normalY)
  })
})
```

## Service physique

### usePhysics3D()

```ts check
import type { Physics3DAPI } from '@gwenjs/physics3d'

declare function usePhysics3D(): Physics3DAPI
```

Retourne l'API physique d'exécution pour les opérations impératives. À appeler dans `defineSystem` ou `defineActor`.

```ts check
import { usePhysics3D } from '@gwenjs/physics3d'
import type { EntityId } from '@gwenjs/schema'

declare const entityId: EntityId

const physics = usePhysics3D()
physics.applyImpulse(entityId, { x: 0, y: 500, z: 0 })
```

### Méthodes de Physics3DAPI

| Méthode | Signature | Description |
|---|---|---|
| `applyImpulse` | `(entityId: EntityId, impulse: Partial<Vec3>) => boolean` | Applique une impulsion linéaire instantanée (N·s) |
| `applyAngularImpulse` | `(entityId: EntityId, impulse: Partial<Vec3>) => boolean` | Applique une impulsion angulaire instantanée |
| `addForce` | `(entityId: EntityId, force: Partial<Vec3>) => void` | Accumule une force continue pour ce step (N) |
| `addTorque` | `(entityId: EntityId, torque: Partial<Vec3>) => void` | Accumule un couple continu pour ce step (N·m) |
| `addForceAtPoint` | `(entityId: EntityId, force: Partial<Vec3>, point: Partial<Vec3>) => void` | Accumule une force en un point du monde pour ce step (N) |
| `applyTorque` | `(entityId: EntityId, torque: Partial<Vec3>) => boolean` | Applique un couple pour ce step (N·m). `false` pour un corps fixe ou sans corps |
| `setLinearVelocity` | `(entityId: EntityId, velocity: Partial<Vec3>) => boolean` | Remplace la vélocité linéaire (m/s) |
| `getLinearVelocity` | `(entityId: EntityId) => Vec3 \| undefined` | Lit la vélocité linéaire actuelle |
| `setAngularVelocity` | `(entityId: EntityId, velocity: Partial<Vec3>) => boolean` | Remplace la vélocité angulaire (rad/s) |
| `getAngularVelocity` | `(entityId: EntityId) => Vec3 \| undefined` | Lit la vélocité angulaire actuelle |
| `setGravityScale` | `(entityId: EntityId, scale: number) => void` | Échelle de gravité par corps (`0` désactive, `1` = normal) |
| `getGravityScale` | `(entityId: EntityId) => number` | Lit l'échelle de gravité actuelle d'un corps |
| `setKinematicPosition` | `(entityId: EntityId, position: Vec3, rotation?: Quat) => boolean` | Vise une position avec un corps cinématique. Le corps l'atteint au pas suivant. Renvoie `false` si l'entité n'a pas de corps. Lève `PHYSICS3D:BODY_NOT_KINEMATIC` si le corps est fixe ou dynamique |
| `castRay` | `(origin: Vec3, direction: Vec3, maxDist: number, opts?) => RayHit \| null` | Lance un rayon, retourne l'impact le plus proche ou `null` |

Une force ou un couple du service (`addForce`, `addTorque`, `addForceAtPoint`, `applyTorque`) tient un seul pas physique. Une frame exécute zéro, un ou plusieurs pas. Pour maintenir une poussée, appelez `applyForce` ou `applyTorque` du composable dans `onUpdate`. Un corps endormi se réveille. Un corps désactivé n'en reçoit aucun.

```ts check
import { usePhysics3D } from '@gwenjs/physics3d'
import type { EntityId } from '@gwenjs/schema'

declare const entityId: EntityId

const physics = usePhysics3D()

// Saut
physics.applyImpulse(entityId, { x: 0, y: 300, z: 0 })

// Vérification du sol
const hit = physics.castRay(
  { x: 0, y: 1, z: 0 },
  { x: 0, y: -1, z: 0 },
  1.1,
)
const isGrounded = hit !== null
```

La direction d'un cast (`castRay`, `castShape`, `useRaycast`, `useShapeCast`) peut avoir n'importe quelle longueur sauf zéro : seule son orientation compte. `distance` et `maxDist` sont en mètres.

Pour un shape cast, `witnessA` est sur le collider touché, en espace monde : c'est le même point que `point`. `witnessB` est sur la forme déplacée, dans son espace local (avant sa rotation et sa position).

`castRay`, `castShape`, `overlapShape`, `useRaycast`, `useShapeCast` et `useOverlap` prennent aussi deux filtres :

- `groups` : les groupes que la requête voit, sous forme de `PhysicsGroup` ou de liste de ces groupes. `[]` voit tous les colliders.
- `ignore` : une entité dont le corps est sauté. Une entité détruite, ou sans corps, ne saute rien.

Un collider sans `group` est dans tous les groupes : une requête qui nomme un groupe le voit.

Aucune requête ne prend `layer` ni `mask` : les deux sont des erreurs de type. Avec `groups` et `mask`, c'est `groups` qui est utilisé, car un `mask` n'est jamais lu. Un composable lit `groups` une seule fois, à son appel, et `ignore` à chaque pas.

`projectPoint` prend aussi `groups`, mais pas `ignore`.

```ts check
import { defineCollisions, usePhysics3D, useRaycast } from '@gwenjs/physics3d'
import type { EntityId } from '@gwenjs/schema'

declare const self: EntityId
const Groups = defineCollisions({ ground: [] })

const at = { x: 0, y: 1, z: 0 }
const down = { x: 0, y: -1, z: 0 }

// Un rayon qui traverse son propre acteur
const ground = useRaycast({
  origin: () => at,
  direction: down,
  maxDist: 2,
  groups: [Groups.ground],
  ignore: self,
})

// Les mêmes filtres sur une requête ponctuelle
const hit = usePhysics3D().castRay(at, down, 2, { groups: Groups.ground, ignore: self })
```

## Événements

### physics3d:body-disabled

Le plugin émet ce hook après un pas qui a désactivé un corps. La charge est `{ entity, reason }`. `reason` vaut `non-finite`, `out-of-bounds` ou `velocity`. Le corps reste enregistré. Une requête ou `getBodyState` répond encore. Un corps dynamique et un corps mis en quarantaine par Rapier sont tous les deux inclus (`record_rapier_quarantine` dans `crates/gwen-core/src/physics3d/world.rs`).

```ts check
import type { GwenEngine } from '@gwenjs/core'

declare const engine: GwenEngine

engine.hooks.hook("physics3d:body-disabled", ({ entity, reason }) => {
  // reason vaut "non-finite", "out-of-bounds" ou "velocity"
  void entity;
  void reason;
});
```

`non-finite` signifie qu'une translation ou une vitesse linéaire dynamique n'est pas finie, ou que Rapier a mis le corps en quarantaine, y compris une cible cinématique non finie. `out-of-bounds` signifie qu'une position dynamique sort de ±1e7. `velocity` signifie qu'une position dynamique après le plafond de vitesse sortirait de ±1e7.

Le plafond par défaut de 400 m/s ralentit un corps dynamique plus rapide. Un delta de pas au-dessus de 1 s est refusé avec `PHYSICS3D:INVALID_STEP_DELTA`.

## Erreurs

Un appel WASM `@gwenjs/physics3d` refusé lève un `GwenWasmError`. `code` commence par `PHYSICS3D:` ou vaut `CORE:INVALID_SHARED_BUFFER`, et `exportName` est l'export WASM. `cause` est l'erreur d'origine. Un piège lève `GwenWasmPanicError` et empoisonne le pont. Ces erreurs ne sont pas émises sur le [bus d'erreurs](/fr/advanced/error-bus).

```ts check
import { GwenWasmError } from '@gwenjs/core'
import type { Physics3DAPI } from '@gwenjs/physics3d'
import type { EntityId } from '@gwenjs/schema'

declare const physics: Physics3DAPI
declare const bodyA: EntityId
declare const bodyB: EntityId

try {
  physics.addRevoluteJoint({ bodyA, bodyB })
} catch (err) {
  if (err instanceof GwenWasmError && err.code === 'PHYSICS3D:INVALID_JOINT') {
    // Une valeur d'articulation était NaN ou infinie
  }
}
```

| Code | Levé quand |
|---|---|
| `NOT_INITIALIZED` | Un export touche le monde avant son initialisation |
| `BODY_NOT_FOUND` | Aucun corps rigide n'est enregistré pour le slot |
| `BODY_ALREADY_EXISTS` | Le slot a déjà un corps. Le premier corps est conservé |
| `INVALID_BODY_KIND` | Le type de corps n'est pas 0 (fixe), 1 (dynamique) ou 2 (cinématique) |
| `BUFFER_LENGTH_MISMATCH` | Les tampons parallèles d'un appel groupé ont des longueurs différentes |
| `COLLIDER_NOT_FOUND` | Aucun collider n'est enregistré pour ce slot et cet id |
| `COLLIDER_ALREADY_EXISTS` | L'id du collider est déjà enregistré pour le slot |
| `INVALID_SHAPE` | Les données de forme ne permettent pas de construire un collider (index de maillage hors limites, heightfield trop petit ou au mauvais nombre d'échantillons, enveloppe convexe de moins de 4 points ou dégénérée) |
| `INVALID_MESH_BUFFER` | La longueur des positions ou des indices d'un maillage n'est pas un multiple de 3 |
| `INVALID_COMPOUND` | La longueur d'un tampon composé n'est pas un multiple de 12, ou une partie a une forme inconnue |
| `BVH_LOAD_FAILED` | Un BVH précalculé est trop court, a un en-tête incorrect, a été précalculé pour une autre version de Rapier, ou ne se décode pas en maillage valide |
| `INVALID_COLLIDER` | Une taille, un rayon, un décalage, une densité, un nombre de matériau ou une marge de peau est NaN, infini, négatif ou trop grand, ou un genre de forme est inconnu |
| `JOINT_NOT_FOUND` | Aucune articulation n'est enregistrée pour cet id |
| `INVALID_JOINT` | Un ancrage, un axe, une valeur de ressort, de moteur ou une limite d'articulation est NaN ou infini |
| `CHARACTER_CONTROLLER_NOT_FOUND` | Aucun contrôleur de personnage n'est enregistré pour le slot |
| `CHARACTER_CONTROLLER_LIMIT_REACHED` | Les 32 emplacements de contrôleur de personnage sont utilisés |
| `NAVGRID_NOT_INITIALIZED` | Une requête de chemin a eu lieu avant l'envoi de la grille de navigation |
| `INVALID_NAVGRID` | Une dimension de la grille est nulle, le nombre de cellules déborde, la grille dépasse 64 au cube, ou le nombre d'octets des cellules diffère du nombre de cellules |
| `INVALID_PATH_REQUEST` | Une coordonnée de chemin n'est pas finie ou dépasse la borne acceptée, ou la taille de cellule ou l'origine place un point de passage au-delà de f32 |
| `INVALID_QUERY` | Une coordonnée de rayon ou de point n'est pas finie ou sort de ±1e7, une direction n'est pas finie ou est nulle, ou une distance max n'est pas finie ou est négative |
| `INVALID_STEP_DELTA` | Un `delta` de pas n'est pas fini ou sort de 0 à 1. Le monde ne change pas |

`findPath3D` fait exception : sans grille de navigation envoyée, elle renvoie un tableau vide de `PathWaypoint3D` au lieu de lever `NAVGRID_NOT_INITIALIZED`.

Une lecture groupée dont le pointeur de sortie n'est pas un tampon partagé actif lève `CORE:INVALID_SHARED_BUFFER`.

## Intégration Vite

### physics3dVitePlugin(options?)

```ts check
import type { Plugin as VitePlugin } from 'vite'
import type { GwenPhysics3DPluginOptions } from '@gwenjs/physics3d/module'

declare function physics3dVitePlugin(options?: GwenPhysics3DPluginOptions): VitePlugin
// import { physics3dVitePlugin } from '@gwenjs/physics3d/module'
```

Plugin Vite au moment du build. Il est **enregistré automatiquement** par le module `@gwenjs/physics3d` — aucune inscription manuelle n'est nécessaire dans la plupart des projets. Configurez-le via la clé `vite` dans les options du module.

```ts check
interface GwenPhysics3DPluginOptions {
  bvhPrebake?: boolean // défaut : false — pré-compile le BVH pour les chemins de collider de maillage
}
```

Le plugin fait un seul travail au moment du build. Le module physics3d n'enregistre aucune unité d'inlining de calques. Une config Vite manuelle exige le module physics et `gwen()` dans la config Vite.

**Pré-calcul BVH** (opt-in) — `useMeshCollider('./terrain.glb')` (un chemin `../` aussi, ou `useMeshCollider(path)` avec `const path = './terrain.glb'` dans la portée) est réécrit en `useMeshCollider({ __bvhUrl: import.meta.env.BASE_URL + "bvh-<hash>.bin" })`. Les autres clés du second argument sont conservées ; `mesh` est consommé. Le build émet ce fichier à la racine du dossier de sortie, et `import.meta.env.BASE_URL` est le `base` résolu de Vite : l'url respecte donc `base`. En dev, les mêmes octets sont servis en mémoire. Le module enregistre l'unité `physics3d:bvh-prebake` quand `vite.bvhPrebake` vaut true. Un fichier absent ou un calcul en échec lève `PHYSICS3D:BVH_PREBAKE_FAILED`. Le paquet livre l'outil de pré-calcul dans son `dist`, et le build le charge au premier calcul : il n’y a rien à compiler. Un outil qui ne démarre pas lève aussi `PHYSICS3D:BVH_PREBAKE_FAILED` : le message le dit et `cause` porte l’erreur de chargement. Réinstallez `@gwenjs/physics3d`. Un démarrage raté n’est pas gardé : le calcul suivant réessaie. Un appel que la transformation ne réécrit pas (option désactivée, chemin tenu dans autre chose qu'un littéral ou qu'une liaison `const` de chaîne, options variables, spread, clé calculée, `mesh` qui n'est pas un littéral de chaîne ou qui est répété) reste dans le code et lève à l'exécution, comme décrit sous `useMeshCollider`. `useConvexCollider` n'est pas réécrit.

:::tip Flux de travail BVH pre-bake
Activez `bvhPrebake: true` (via `vite.bvhPrebake` dans la configuration du module) pour les grands maillages de terrain. Le BVH est compilé une seule fois au moment du build et servi sous forme d'asset binaire, de sorte que l'initialisation du raycast à l'exécution est quasi instantanée — sans coût de reconstruction BVH par frame.
:::

### gwenPhysics3DOptimizerPlugin(options?)

```ts check
import type { Plugin as VitePlugin } from 'vite'
import type { GwenPhysics3DOptimizerOptions } from '@gwenjs/physics3d/module'

declare function gwenPhysics3DOptimizerPlugin(options?: GwenPhysics3DOptimizerOptions): VitePlugin
// import { gwenPhysics3DOptimizerPlugin } from '@gwenjs/physics3d/module'
```

Plugin Vite opt-in nommé `gwen:physics3d-optimizer`. Il avertit quand `physics.castRay`, `physics.castShape` ou `physics.overlapShape` est appelé dans `onUpdate`, `onBeforeUpdate` ou `onAfterUpdate`, et renvoie vers `useRaycast`, `useShapeCast` ou `useOverlap`. Il ne modifie jamais la source. Le module ne l'enregistre pas : ajoutez-le à la config Vite. Il vient de `@gwenjs/vite` (voir sa section Migration).

```ts check
interface GwenPhysics3DOptimizerOptions {
  mode?: 'warn' // défaut : 'warn'
  debug?: boolean // défaut : false — journalise aussi chaque avertissement dans la console
  extensions?: string[] // défaut : ['.ts', '.tsx']
}
```

```ts check
// vite.config.ts
import { defineConfig } from 'vite'
import { gwen } from '@gwenjs/vite'
import { gwenPhysics3DOptimizerPlugin } from '@gwenjs/physics3d/module'

export default defineConfig({
  plugins: [gwen(), gwenPhysics3DOptimizerPlugin({ debug: true })],
})
```

Un module qui nomme l'une des trois méthodes et contient une erreur de syntaxe fait échouer le build avec `VITE:TRANSFORM_PARSE_FAILED`.

## Définitions de type

### Physics3DConfig

```ts check
import type { Vec3 } from '@gwenjs/math'
import type { PhysicsConfigBase } from '@gwenjs/physics-core'
import type { QualityPreset } from '@gwenjs/physics3d'

interface Physics3DConfig extends PhysicsConfigBase<'3d'> {
  gravity?: Partial<Vec3>
  maxEntities?: number
  qualityPreset?: QualityPreset
  debug?: boolean
  coalesceEvents?: boolean // fusion par paire de colliders et par pas ; false : chaque traversée
  maxLinearVelocity?: number
  vite?: {
    bvhPrebake?: boolean
  }
}
```

Dans toute cette page, les formes de vecteur et de rotation sont `Vec3` et `Quat` de `@gwenjs/math`, et les identifiants d'entité sont `EntityId` de `@gwenjs/schema`.

### QualityPreset

```ts check
type QualityPreset = 'low' | 'medium' | 'high' | 'esport'
```

### `DynamicBodyOptions<"3d">`

Champs copiés sur le corps : `mass?`, `gravityScale?`, `linearDamping?`, `angularDamping?`, `ccdEnabled?`, `initialPosition?` (`Partial<Vec3>`), `initialRotation?` (`Partial<Quat>`), `initialLinearVelocity?`, `initialAngularVelocity?`, `fixedRotation?`, `quality?` (`QualityPreset`). Un corps n'a ni `layer` ni `mask` : posez un `group` sur chaque collider. `material` et `isSensor` sont sur le type et ne sont pas appliqués. Il n'y a pas de champ `restitution`.

### ColliderHandle3D

Aucun composable ne renvoie `ColliderHandle3D` ; le type reste exporté : `colliderId` et `remove()`. `useHeightfieldCollider` renvoie un `HeightfieldColliderHandle3D` : un `BodyCollider` avec `update()`. `update(heights)` copie les hauteurs, garde `colliderId`, `enabled`, le matériau et le filtre, et ne fait rien après `remove()`. Sans corps dans le monde (dans la factory, ou désactivé) les hauteurs ne sont pas vérifiées : la construction suivante lève `PHYSICS3D:INVALID_SHAPE` ou `INVALID_COLLIDER`. Dans le monde, des hauteurs refusées lèvent les mêmes codes et le collider sort du monde jusqu'à un `update()` valide, ou une construction suivante avec les dernières hauteurs valides. `useMeshCollider` renvoie un `MeshColliderHandle3D` : un `BodyCollider` avec `status`, `ready`, `abort()` et `rebuild()`. `useCompoundCollider` renvoie un `CompoundColliderHandle3D` : `colliderIds` et `remove()`, plus `colliders`.

`useBoxCollider`, `useSphereCollider`, `useCapsuleCollider` et `useConvexCollider` renvoient `BoxColliderHandle`, `SphereColliderHandle`, `CapsuleColliderHandle` et `ConvexColliderHandle3D`. Chacun de ces noms est `BodyCollider` : `colliderId`, `isSensor`, `enabled`, `setMaterial`, `setGroup`, `remove()`, `touching`, `onEnter`, `onExit`.
