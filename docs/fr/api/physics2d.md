---
title: "@gwenjs/physics2d"
description: "Référence API pour @gwenjs/physics2d."
---

# @gwenjs/physics2d

`pnpm add @gwenjs/physics2d`

Plugin de moteur de physique 2D alimenté par Rapier2D. Fournit la dynamique des corps rigides, les colliders et les capteurs pour les jeux 2D.

```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import {
  Physics2DPlugin,
  onContact,
  useBoxCollider,
  useDynamicBody,
} from "@gwenjs/physics2d";
import type {
  BoxColliderHandle,
  BoxColliderOptions,
  DynamicBodyHandle,
  DynamicBodyOptions,
  KinematicBodyOptions,
  Physics2DConfig,
  StaticBodyOptions,
} from "@gwenjs/physics2d";

const options: Physics2DConfig = { gravity: { y: +490.5 } };
const plugin = Physics2DPlugin(options);

const Position = defineComponent({
  name: "DocsPhysics2dPos",
  schema: { x: Types.f32, y: Types.f32 },
  defaults: { x: 0, y: 0 },
});

const BallPrefab = definePrefab([{ def: Position, defaults: { x: 0, y: 0 } }]);

export const BallActor = defineActor(BallPrefab, () => {
  const bodyOptions: DynamicBodyOptions<"2d"> = { mass: 2, fixedRotation: true };
  const body: DynamicBodyHandle = useDynamicBody(bodyOptions);
  useBoxCollider({ w: 50, h: 50 });
  const pose: KinematicBodyOptions<"2d"> = {
    initialPosition: { x: 0, y: 2 },
    initialRotation: 0,
  };
  const ground: StaticBodyOptions<"2d"> = {};
  onContact((other, contact) => {
    void [other, contact.normalY];
    void body;
    void pose;
    void ground;
  });
});

export const BoxActor = defineActor(BallPrefab, () => {
  const boxOptions: BoxColliderOptions<"2d"> = { w: 50, h: 50, sensor: false };
  const box: BoxColliderHandle = useBoxCollider(boxOptions);
  void box;
});

void plugin;
```

## Configuration du plugin

### Physics2DPlugin()

`Physics2DPlugin` est la valeur que `createPhysicsPlugin` construit pour `@gwenjs/physics2d` et la clé de service `physics2d`. Les options sont `Physics2DConfig`. Voir [Plugin](./physics-core#plugin).

L'option `layers` a été retirée. Toute valeur autre que `undefined` fait échouer le build, et `engine.use(Physics2DPlugin(...))` rejette `CORE:PLUGIN_OPTIONS_INVALID` au chemin `layers`. Déclarez les groupes avec `defineCollisions` et donnez son `group` à chaque collider. Voir [Groupes de collision](./physics-core#collision-groups).

**Exemple :**
```ts check
import { defineConfig } from "@gwenjs/app";

export default defineConfig({
  plugins: [
    { src: "@gwenjs/physics2d", export: "Physics2DPlugin", options: { gravity: { y: +490.5 } } },
  ],
});
```

### Unités du monde {#world-units}

`physics2d` prend et renvoie des unités monde (pixels à zoom 1), pas des mètres. `pixelsPerMeter` est le nombre d'unités monde dans un mètre. Il se règle par monde, le défaut est 50, et `usePhysics2D().pixelsPerMeter` le lit (lecture seule). C'est aussi l'unité de longueur de Rapier (`physics_init` dans `packages/physics2d/src/plugin/index.ts`). Les défauts le suivent : gravité `+490.5` (9.81 × `pixelsPerMeter`) et `maxLinearVelocity` `20000` (400 × `pixelsPerMeter`). Un corps n'a pas de forme par défaut.

En dev, `suspectWarnings` pilote quatre avertissements. Deux repèrent une valeur en mètres. `PHYSICS2D:SUSPECT_COLLIDER_SIZE` part quand la plus petite dimension d'un collider (le plus petit côté d'une boîte, ou le diamètre d'une balle) est sous `0.04 * pixelsPerMeter` (2 à 50) ou au-dessus de `200 * pixelsPerMeter`. `PHYSICS2D:SUSPECT_GRAVITY` part à l'init quand la norme de la gravité n'est pas 0 et reste sous `2 * pixelsPerMeter`. Chacun de ces deux s'écrit une fois par moteur. Le troisième, `PHYSICS2D:TRANSFORM_OWNED_BY_BODY`, ne concerne pas les unités : il s'écrit une fois par corps quand un autre code écrit le transform de ce corps (voir [Pose et possession](#pose-and-ownership)). Le quatrième, `PHYSICS2D:TILEMAP_KEY_SHARED`, ne concerne pas non plus les unités : il s'écrit une fois par monde quand `loadTilemapPhysicsChunk` reçoit une clé chargée à un autre endroit. La production n'écrit rien. `suspectWarnings: false` coupe les quatre pour ce monde. Une valeur qui n'est pas un booléen est refusée dans les builds de développement seulement, car la production ne lit jamais l'option. Mesuré sur le vrai WASM à 60 Hz (`SUSPECT_COLLIDER_MIN_METRES` dans `packages/physics2d/src/plugin/collider-management.ts`) : une pile de 3 boîtes de 0,04 m dérive d'environ 10 % de la demi-étendue, une de 0,02 m d'environ 20 %. Deux sondes divergent sur le côté haut (aucun tremblement jusqu'à 10000 m pour l'une, tremblement à 1000 m pour l'autre), donc 200 est la valeur de conception, gardée volontairement. Sous la borne, la correction est de multiplier par `pixelsPerMeter` ou de mettre `pixelsPerMeter: 1` ; au-dessus, il faut augmenter `pixelsPerMeter` ou réduire le collider.

**Migrer depuis les mètres.**
1. Le plus simple : `physics2d: { pixelsPerMeter: 1 }`. Les anciens nombres gardent leur sens.
2. Le plus propre : rester à 50 et multiplier chaque longueur par 50 : `w`, `h`, décalages, rayons, `setVelocity`, impulsions, `initialLinearVelocity`, `initialPosition`, tailles de tuiles et de chunks, `maxLinearVelocity`, et `gravity` (9.81 devient +490.5, ou l'omettre).
3. Retirer `pixelsPerMeter` de chaque appel `createPhysicsKinematicSyncSystem(...)` (il lève `PHYSICS2D:INVALID_OPTION`), et l'import `PIXELS_PER_METER`, supprimé. Lire `usePhysics2D().pixelsPerMeter`.
4. Supprimer vos propres `* 50` et `/ 50` entre la physique et le DOM : les positions sont déjà en pixels.
5. Corriger la cause d'un avertissement `PHYSICS2D:SUSPECT_*`. `suspectWarnings: false` ne fait que le masquer.

## Corps et formes {#body-and-shapes}

- Un acteur a au plus un composable de corps ; aucun veut dire statique. Un second lance `PHYSICS2D:BODY_ALREADY_EXISTS`.
- Ce corps prend autant de formes qu'il veut, dans n'importe quel ordre.
- Un corps sans forme ne touche rien.
- Une `mass` donnée est la masse totale du corps.

Un corps dynamique avec une capsule et une boîte capteur au pied :

```ts check
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { useBoxCollider, useCapsuleCollider, useDynamicBody } from "@gwenjs/physics2d";

export const Player = defineActor(definePrefab([]), () => {
  useDynamicBody({ fixedRotation: true });
  useCapsuleCollider({ radius: 8, height: 32, friction: 0 });
  const foot = useBoxCollider({ w: 12, h: 4, offsetY: 18, sensor: true });
  void foot;
});
```

Un ascenseur cinématique avec une boîte à sens unique :

```ts check
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { useBoxCollider, useKinematicBody } from "@gwenjs/physics2d";

export const Lift = defineActor(definePrefab([]), () => {
  const lift = useKinematicBody();
  useBoxCollider({ w: 96, h: 12, oneWay: true });
  void lift;
});
```

Une boîte capteur seule, statique :

```ts check
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { useBoxCollider } from "@gwenjs/physics2d";

export const Zone = defineActor(definePrefab([]), () => {
  useBoxCollider({ w: 200, h: 200, sensor: true });
});
```

## Composables

Utilisez ceux-ci à l'intérieur de `defineActor` pour ajouter des composants de physique aux entités.

### useDynamicBody(options?)

**Signature :**
```ts check
import { useDynamicBody } from "@gwenjs/physics2d";
import type { DynamicBodyHandle, DynamicBodyOptions } from "@gwenjs/physics2d";

interface Signature {
  useDynamicBody(options?: DynamicBodyOptions<"2d">): DynamicBodyHandle;
}

const sig: Signature = { useDynamicBody };
void sig;
```

**Description.** Déclare le corps dynamique de l'acteur. Il n'a pas de forme à lui : ajoutez `useBoxCollider`, `useSphereCollider` ou `useCapsuleCollider`. Sans elles, un build de dev avertit avec `PHYSICS2D:BODY_WITHOUT_COLLIDER`. Champs : `mass?`, `linearDamping?`, `angularDamping?`, `fixedRotation?`, `gravityScale?`. Un corps n'a ni `layer` ni `mask` : posez un `group` sur chaque collider. Sans `mass`, la densité des formes décide ; un capteur sans `density` [ne pèse rien](/fr/physics/physics2d-composables#zone-weight). Le corps démarre à la pose du transform de l'acteur (voir [Pose et possession](#pose-and-ownership)).

**Retourne :** `DynamicBodyHandle` (`bodyId`, `active`, `velocity`, `applyForce`, `applyImpulse`, `setVelocity`, `enable`, `disable`, `teleport`). Tant que le corps est désactivé, `applyImpulse` et `setVelocity` ne font rien. `applyForce` non plus, et une frame dont le `dt` n'est pas fini ou n'est pas au-dessus de zéro perd la force.

**Exemple :**
```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { useBoxCollider, useDynamicBody } from "@gwenjs/physics2d";

const Position = defineComponent({
  name: "DocsPhysics2dBall",
  schema: { x: Types.f32, y: Types.f32 },
  defaults: { x: 0, y: 0 },
});

const BallPrefab = definePrefab([{ def: Position, defaults: { x: 0, y: 0 } }]);

export const BallActor = defineActor(BallPrefab, () => {
  const body = useDynamicBody({ mass: 2, fixedRotation: true });
  useBoxCollider({ w: 50, h: 50 });
  void body;
});
```

### useKinematicBody(options?)

**Signature :**
```ts check
import { useKinematicBody } from "@gwenjs/physics2d";
import type { KinematicBodyHandle, KinematicBodyOptions } from "@gwenjs/physics2d";

const sig: (options?: KinematicBodyOptions<"2d">) => KinematicBodyHandle = useKinematicBody;
void sig;
```

**Description.** Ajoute un corps cinématique. Champs : `initialPosition?`, `initialRotation?`, `fixedRotation?`. La gravité ne le déplace pas. On le pilote avec `setVelocity` ou `moveTo`. Sans `initialPosition`, le corps démarre à la pose du transform de l'acteur. Avec elle, cette position l'emporte, à l'angle `initialRotation`, 0 sans lui.

Le corps est construit au retour de la factory, ou à un premier `moveTo`, `teleport` ou `bodyId` dans celle-ci. Une libération du pool le gèle jusqu'à l'acquisition suivante. Désactivé ou libéré, `active` vaut `false`, et `moveTo` et `teleport` ne font rien. Sans collider, un build de dev avertit avec `PHYSICS2D:BODY_WITHOUT_COLLIDER`.

**Retourne :** `KinematicBodyHandle` (`bodyId`, `active`, `moveTo`, `setVelocity`, `setAngularVelocity`, `velocity`, `angularVelocity`, `enable`, `disable`, `teleport`)

### useCharacterController(options?)

`useCharacterController(options?: CharacterControllerOpts): UseCharacterControllerHandle`

Fait de l'acteur un personnage : son corps cinématique, piloté par `move(velocity, dt)` sur les pentes et les marches. Options : `slopeLimit` (45, degrés), `stepHeight` (0.35 fois `pixelsPerMeter`) et `snapToGround` (0.2 fois `pixelsPerMeter`), en unités du monde. Le handle donne `grounded`, `groundNormal` et `groundEntity`. `teleport(x, y)` place le héros aussitôt à un endroit. `onMeet(cb)` ajoute un callback que `move()` appelle avec `(other, contact)` pour chaque corps solide que le héros rencontre. Guide : [Contrôleur de personnage](/fr/physics/character-controller).

### useJoint(options)

`useJoint(options: UseJointOpts): UseJointHandle`

Joint les corps de deux entités : `type` vaut `fixed`, `revolute` (charnière), `prismatic` (glissière), `distance` (corde) ou `spring`. Le handle donne `id` et a `setMotorVelocity`, `setMotorPosition`, `setEnabled` et `dispose`. Une entité morte, une entité sans corps ou un nombre refusé lève `PHYSICS2D:STALE_ENTITY`, `PHYSICS2D:BODY_NOT_FOUND` ou `PHYSICS2D:INVALID_QUERY`. Guide : [Joints](/fr/physics/physics2d-composables#joints).

### useGravity(options?)

`useGravity(options?: GravityOptions): UseGravityHandle`

Donne au monde la gravité d'une scène, de son `onEnter` jusqu'à ce qu'on la quitte, puis la rend. `options` est `{ x?: number; y?: number }`, en unités du monde par seconde au carré ; un axe omis est celui de `gravity` dans la configuration. `set(options)` sur le handle donne une valeur entière : le monde l'a aussitôt tant que cet appel tient la gravité, sinon elle est gardée pour plus tard. Après la disparition de la scène ou du plugin, il ne fait rien. Un changement réveille les corps endormis. La dernière scène entrée l'emporte, et de deux appels dans une scène le dernier.

Hors d'une factory `defineScene`, il lève `CORE:OUTSIDE_SCENE_CONTEXT`. Un nombre non fini, ou trop grand pour 32 bits, lève `PHYSICS2D:INVALID_GRAVITY` à l'appel, et rien ne change. Une build de développement n'écrit pas `PHYSICS2D:SUSPECT_GRAVITY` pour lui. Guide : [Un niveau avec sa propre gravité](/fr/physics/physics2d-composables#un-niveau-avec-sa-propre-gravite).

### useStaticBody(options?)

**Signature :**
```ts check
import { useStaticBody } from "@gwenjs/physics2d";
import type { StaticBodyHandle, StaticBodyOptions } from "@gwenjs/physics2d";

interface Signature {
  useStaticBody(options?: StaticBodyOptions<"2d">): StaticBodyHandle;
}

const sig: Signature = { useStaticBody };
void sig;
```

**Description.** Déclare le corps statique de l'acteur. Il n'a pas de forme à lui : ajoutez `useBoxCollider`, `useSphereCollider` ou `useCapsuleCollider`. Il n'a pas d'option : un corps n'a ni `layer` ni `mask`, posez donc un `group` sur chaque collider. Sans forme, un build de dev avertit avec `PHYSICS2D:BODY_WITHOUT_COLLIDER`. Quand le corps est désactivé ou relâché, `active` vaut `false` et `teleport` ne fait rien. Le corps démarre à la pose du transform de l'acteur.

**Retourne :** `StaticBodyHandle` (`bodyId`, `active`, `enable`, `disable`, `teleport`)

**Exemple:**
```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { useSphereCollider, useStaticBody } from "@gwenjs/physics2d";

const Position = defineComponent({
  name: "DocsPhysics2dGround",
  schema: { x: Types.f32, y: Types.f32 },
  defaults: { x: 0, y: 0 },
});

const GroundPrefab = definePrefab([{ def: Position, defaults: { x: 0, y: 0 } }]);

export const GroundActor = defineActor(GroundPrefab, () => {
  useStaticBody();
  useSphereCollider({ radius: 64 });
});
```

## Colliders

Un collider prend son `group` dans une table `defineCollisions`. `linkGroups(a, b)` lie deux groupes de tables qui ne sont pas les vôtres : appelez-la avant de créer les corps, ou appelez `setGroup` avec le même groupe sur un collider créé avant. Voir [`@gwenjs/physics-core`](/fr/api/physics-core#groupes-de-collision).

### useBoxCollider(options)

**Signature :**
```ts check
import { useBoxCollider } from "@gwenjs/physics2d";
import type { BoxColliderHandle, BoxColliderOptions } from "@gwenjs/physics2d";

const sig: (options: BoxColliderOptions<"2d">) => BoxColliderHandle = useBoxCollider;
void sig;
```

**Description.** Ajoute une boîte au corps de l'acteur. `w` et `h` sont les tailles complètes. Les demi-étendues du collider sont `w / 2` et `h / 2`. Champs optionnels : `offsetX`, `offsetY`, `sensor`, `friction` (défaut 0.5), `restitution` (défaut 0), `oneWay`, `group`, `density`. Il n'y a ni `isSensor` ni `material`. `offsetX` et `offsetY` déplacent le collider par rapport au corps. Ils ne déplacent pas le corps.

**Retourne :** `BoxColliderHandle` (`colliderId`, `isSensor`, `enabled`, `setMaterial`, `setGroup`, `remove`, `touching`, `onEnter`, `onExit`)

**Exemple:**
```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { useBoxCollider } from "@gwenjs/physics2d";

const Position = defineComponent({
  name: "DocsPhysics2dBox",
  schema: { x: Types.f32, y: Types.f32 },
  defaults: { x: 0, y: 0 },
});

const BoxPrefab = definePrefab([{ def: Position, defaults: { x: 0, y: 0 } }]);

export const BoxActor = defineActor(BoxPrefab, () => {
  useBoxCollider({ w: 100, h: 100, sensor: false });
});
```

### useSphereCollider(options)

**Signature :**
```ts check
import { useSphereCollider } from "@gwenjs/physics2d";
import type { SphereColliderHandle, SphereColliderOptions } from "@gwenjs/physics2d";

const sig: (options: SphereColliderOptions<"2d">) => SphereColliderHandle = useSphereCollider;
void sig;
```

**Description.** Ajoute un cercle au corps de l'acteur. Champs : `radius`, et en option `offsetX`, `offsetY`, `sensor`, `friction` (défaut 0.5), `restitution` (défaut 0), `oneWay`, `group`, `density`. Il est solide par défaut. Il n'y a ni `isSensor` ni `material`.

**Retourne :** `SphereColliderHandle` (`colliderId`, `isSensor`, `enabled`, `setMaterial`, `setGroup`, `remove`, `touching`, `onEnter`, `onExit`). `colliderId` est l'id que rapportent les événements de collision et de capteur.

### useCapsuleCollider(options)

**Signature :**
```ts check
import { useCapsuleCollider } from "@gwenjs/physics2d";
import type { CapsuleColliderHandle, CapsuleColliderOptions } from "@gwenjs/physics2d";

const sig: (options: CapsuleColliderOptions<"2d">) => CapsuleColliderHandle = useCapsuleCollider;
void sig;
```

**Description.** Ajoute une capsule verticale, aux bouts ronds, au corps de l'acteur. `height` est la hauteur totale, d'un bout à l'autre. Sous `2 * radius`, le collider est une boule de rayon `radius`. En 3D, `height` est la longueur du cylindre. Champs : `radius`, `height`, et en option `offsetX`, `offsetY`, `sensor`, `friction`, `restitution`, `oneWay`, `group`, `density`.

**Retourne :** `CapsuleColliderHandle` (`colliderId`, `isSensor`, `enabled`, `setMaterial`, `setGroup`, `remove`, `touching`, `onEnter`, `onExit`)

### usePolygonCollider(options)

**Signature :**
```ts check
import { usePolygonCollider } from "@gwenjs/physics2d";
import type { PolygonColliderHandle, PolygonColliderOptions } from "@gwenjs/physics2d";

const sig: (options: PolygonColliderOptions) => PolygonColliderHandle = usePolygonCollider;
void sig;
```

**Description.** Ajoute un polygone convexe au corps de l'acteur. `points` est une liste de `{ x, y }` en unités monde, par rapport à l'acteur, et `offsetX` et `offsetY` les déplacent. Un polygone a 3 points ou plus, dans un sens comme dans l'autre, et se ferme tout seul. Il est convexe : un polygone concave est refusé, pas réparé. Découpez-le en plusieurs polygones. Les autres options sont celles de `useSphereCollider` sans `radius` : `offsetX`, `offsetY`, `sensor`, `friction` (défaut 0.5), `restitution` (défaut 0), `oneWay`, `group`, `density`. De mauvais points lèvent `PHYSICS2D:INVALID_BODY_RECORD` à la construction du corps, avec la règle dans le message.

**Retourne :** `PolygonColliderHandle` (`colliderId`, `isSensor`, `enabled`, `setMaterial`, `setGroup`, `remove`, `touching`, `onEnter`, `onExit`)

**Exemple :** une pente.
```ts check
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { usePolygonCollider } from "@gwenjs/physics2d";

export const SlopeActor = defineActor(definePrefab([]), () => {
  usePolygonCollider({
    points: [
      { x: 0, y: 0 },
      { x: 200, y: 0 },
      { x: 200, y: 80 },
    ],
  });
});
```

### usePolylineCollider(options)

**Signature :**
```ts check
import { usePolylineCollider } from "@gwenjs/physics2d";
import type { PolylineColliderHandle, PolylineColliderOptions } from "@gwenjs/physics2d";

const sig: (options: PolylineColliderOptions) => PolylineColliderHandle = usePolylineCollider;
void sig;
```

**Description.** Ajoute au corps de l'acteur une polyligne, les segments entre ses points. `points` est une liste de `{ x, y }` en unités monde, par rapport à l'acteur, et `offsetX` et `offsetY` les déplacent. Une polyligne demande 2 points différents. Elle est ouverte et a deux faces. Elle n'a pas de masse, une `density` ne lui en donne pas : elle sert de sol à un corps statique ou cinématique. Les autres options sont celles de `useSphereCollider` sans `radius`, `group` compris. De mauvais points lèvent `PHYSICS2D:INVALID_BODY_RECORD` à la construction du corps, avec la règle dans le message.

Un corps glisse sur les jointures d'une polyligne. Une polyligne à sens unique marche comme une boîte à sens unique, et une capsule qui saute exactement à travers l'une de ses jointures peut finir dessus.

**Retourne :** `PolylineColliderHandle` (`colliderId`, `isSensor`, `enabled`, `setMaterial`, `setGroup`, `remove`, `touching`, `onEnter`, `onExit`)

**Exemple :** une colline.
```ts check
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { usePolylineCollider } from "@gwenjs/physics2d";

export const HillActor = defineActor(definePrefab([]), () => {
  usePolylineCollider({
    points: [
      { x: -200, y: 0 },
      { x: 0, y: -60 },
      { x: 200, y: 0 },
    ],
  });
});
```

### Zones de déclenchement {#trigger-zones}

Chaque poignée de collider d'un acteur, capteur ou solide, dit qui le touche. `touching` est le nombre d'autres qui le touchent après le dernier pas. `onEnter(fn)` exécute `fn(other)` quand l'entité `other` commence à le toucher, `onExit(fn)` quand elle ne le touche plus, même si elle meurt. Une entité avec plusieurs colliders compte une fois. Les fonctions s'exécutent après `physics:collision` et `onContact`, et restent d'une vie à l'autre d'un acteur en pool. Après `remove()`, un retour au pool ou un despawn, `touching` vaut 0 et elles ne s'exécutent pas. Une exception dans l'une d'elles fait comme une exception dans `onContact`. Tous les chunks de tilemap comptent pour un dans `touching` et n'appellent aucune fonction : `touching > 0` dit qu'un pied est au sol.

Les colliders solides d'un héros, d'un corps cinématique et d'un corps statique ne se disent rien : ni par `onContact`, ni par `onEnter`, ni dans `touching`. Le héros connaît les deux autres par `onMeet`. C'est pareil en 2D et en 3D.

Un bloc cinématique qui arrive sur un héros immobile le pousse en 2D comme en 3D, quand le héros appelle `move()` avec une vitesse nulle à chaque frame. Sans appel à `move()`, il n'est pas poussé.

```ts check
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { useBoxCollider } from "@gwenjs/physics2d";

export const PlateActor = defineActor(definePrefab([]), () => {
  const plate = useBoxCollider({ w: 64, h: 16, sensor: true });
  plate.onEnter((other) => console.log("enter", other));
  plate.onExit(() => console.log("left on it", plate.touching));
});
```

## Pose et possession {#pose-and-ownership}

Un corps 2D et le transform de son acteur portent une seule pose. Le corps prend sa pose de départ dans le transform. Après le départ, un corps `dynamic` ou `kinematic` est le seul à écrire cette pose.

### Pose de départ {#start-pose}

`useDynamicBody`, `useStaticBody`, `useKinematicBody`, `useBoxCollider`, `useSphereCollider`, `useCapsuleCollider`, `usePolygonCollider` et `usePolylineCollider` démarrent le corps à la pose monde du transform de l'acteur : position et rotation. La pose est lue au premier pas de physique, pas quand le composable s'exécute, donc un transform posé après la factory compte, `placeActor({ at })` par exemple. `getPosition` la renvoie avant ce pas. Un corps sur une entité enfant démarre à sa pose monde, calculée depuis ses parents. `disable()` puis `enable()` remet le corps à la pose du transform.

Une position explicite l'emporte. `useKinematicBody({ initialPosition })` démarre là, le transform suit le corps dès le premier pas, et `enable()` revient à cette position. `initialRotation` sans `initialPosition` est visé à la première frame après la création ou l'activation du corps, depuis la position que le corps a alors. `usePhysics2D().addRigidBody(entityId, type, x, y)` avec les deux coordonnées est explicite aussi. `addRigidBody(entityId, type)` prend la pose dans le transform. Un appel avec une seule coordonnée est une erreur de type.

`offsetX` et `offsetY` des composables de collider déplacent le collider par rapport au corps, en unités monde. Ils ne déplacent pas le corps, qui démarre à la pose du transform. Pour migrer, ne passez plus la position de l'acteur en `offsetX` et `offsetY`, et placez l'acteur avec `placeActor({ at })`.

### Possession {#ownership}

Après chaque pas, la pose d'un corps `dynamic` ou `kinematic` est écrite dans son transform : position et rotation. Un enfant reçoit la pose locale qui garde la pose monde du corps. Une écriture sur ce transform (`setPosition`, `translate`, `rotateTo`, `rotate` ou `teleport` de `useTransform()`) est écrasée au pas suivant, en dev comme en production. Sans position explicite, une écriture avant le premier pas est la pose de départ. En build de dev, une écriture ultérieure journalise `PHYSICS2D:TRANSFORM_OWNED_BY_BODY`, une fois par corps. `suspectWarnings: false` coupe cet avertissement. Voir [la page des erreurs](/fr/api/errors#physics2d-transform-owned-by-body).

Un corps `fixed` ne suit pas son transform, et le corps ne l'écrase pas. Une écriture sur le transform d'un corps fixe reste, et le corps reste où il était : les deux divergent. L'avertissement de dev le signale aussi. Déplacez un corps fixe avec `teleport`.

Un corps ne lit ni n'écrit jamais l'échelle de son propre nœud.

### teleport(x, y) {#teleport}

**Signature :**
```ts check
import type { EntityId } from "@gwenjs/core";
import type {
  DynamicBodyHandle,
  KinematicBodyHandle,
  StaticBodyHandle,
  usePhysics2D,
} from "@gwenjs/physics2d";

export function teleportSignatures(
  dynamicBody: DynamicBodyHandle,
  kinematicBody: KinematicBodyHandle,
  staticBody: StaticBodyHandle,
  physics: ReturnType<typeof usePhysics2D>,
): void {
  const handles: ((x: number, y: number) => void)[] = [
    dynamicBody.teleport,
    kinematicBody.teleport,
    staticBody.teleport,
  ];
  const teleportBody: (entityId: EntityId, x: number, y: number) => void = physics.teleportBody;
  void handles;
  void teleportBody;
}
```

**Description.** `teleport(x, y)` déplace un corps à une position monde, en unités monde. Elle existe sur `StaticBodyHandle`, `DynamicBodyHandle` et `KinematicBodyHandle`. `usePhysics2D().teleportBody(entityId, x, y)` fait la même chose pour un id d'entité. C'est la façon de déplacer un corps : une écriture sur son transform est écrasée.

- Le corps et son transform sont au nouvel endroit à la fin de l'appel. Le collider et les requêtes de scène suivent au pas suivant.
- La rotation et la vitesse linéaire sont conservées.
- L'historique du transform est marqué, donc un renderer n'interpole pas à travers le saut.
- Avant le premier pas, elle fixe la pose de départ.
- Sur un corps `kinematic`, elle est instantanée. `moveTo(x, y, angle)` vise le corps pour le pas suivant et fixe son angle, qui vaut 0 s'il est omis. Avec `fixedRotation`, l'angle vaut toujours 0. `teleport` laisse l'angle tel quel et annule un `moveTo` ou un pas de vitesse posé plus tôt dans la même frame.
- Sur un corps désactivé, la méthode du handle ne fait rien.
- Un `x` ou un `y` qui n'est pas fini, ou dont la valeur absolue dépasse 1e7, lève `PHYSICS2D:INVALID_POSITION`, et le corps reste. Un acteur détruit lève `PHYSICS2D:STALE_ENTITY`. `teleportBody` lève `PHYSICS2D:BODY_NOT_FOUND` pour une entité vivante sans corps, avant de vérifier la position.

`useTransform().teleport(x, y)` sert à une entité sans corps : elle fixe la position locale, et le prochain échantillon rendu passe d'un coup à la nouvelle position, sans interpolation. Sur le transform d'un corps, c'est une écriture comme `setPosition`, et le pas suivant l'écrase.

**Exemple :**
```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { useBoxCollider, useDynamicBody, useKinematicBody } from "@gwenjs/physics2d";

const Position = defineComponent({
  name: "DocsPhysics2dPose",
  schema: { x: Types.f32, y: Types.f32 },
  defaults: { x: 0, y: 0 },
});

const Prefab = definePrefab([{ def: Position, defaults: { x: 0, y: 0 } }]);

export const CrateActor = defineActor(Prefab, () => {
  const crate = useDynamicBody();
  useBoxCollider({ w: 50, h: 50 });
  crate.teleport(400, 300);
});

export const LiftActor = defineActor(Prefab, () => {
  const lift = useKinematicBody();
  lift.moveTo(0, 200);
});
```

### Limites {#pose-limits}

Un parent à l'échelle non uniforme ou en miroir n'est pas pris en compte dans la rotation d'un corps enfant. La rotation monde d'un parent est l'angle de sa matrice, donc au départ et à la réécriture la rotation de l'enfant peut être opposée (`crates/gwen-core/src/physics2d/pose.rs#follow`). Gardez l'échelle des parents d'un corps uniforme et positive. Un corps sur une entité racine n'est pas concerné. À la réécriture, un parent dont la matrice n'a pas d'inverse (échelle 0) laisse la pose locale de l'enfant telle qu'elle était.

## Événements

### physics2d:body-disabled

Le plugin émet ce hook après un pas qui a désactivé un corps. La charge est `{ entity, reason }`. `reason` vaut `non-finite`, `out-of-bounds` ou `velocity`. Le corps reste enregistré. Une requête ou `getPosition` répond encore. Un corps dynamique et un corps mis en quarantaine par Rapier sont tous les deux inclus (`record_rapier_quarantine` dans `crates/gwen-core/src/physics2d/world.rs`).

```ts check
import type { GwenEngine } from "@gwenjs/core";
import "@gwenjs/physics2d";

export function watchDisabledBodies(engine: GwenEngine): void {
  engine.hooks.hook("physics2d:body-disabled", ({ entity, reason }) => {
    // reason is "non-finite", "out-of-bounds", or "velocity"
    void entity;
    void reason;
  });
}
```

`non-finite` signifie qu'une translation ou une vitesse linéaire dynamique n'est pas finie, ou que Rapier a mis le corps en quarantaine, y compris une cible cinématique non finie. `out-of-bounds` signifie qu'une position dynamique sort de ±1e7. `velocity` signifie qu'une position dynamique après le plafond de vitesse sortirait de ±1e7.

Le plafond par défaut de 20000 unités monde par seconde (400 × `pixelsPerMeter`) ralentit un corps dynamique plus rapide. Un delta de pas au-dessus de 1 s est refusé avec `PHYSICS2D:INVALID_STEP_DELTA`.

### onContact(handler)

**Signature:**
```ts check
import type { EntityId } from "@gwenjs/core";
import { onContact } from "@gwenjs/physics2d";
import type { Contact2D } from "@gwenjs/physics2d";

const sig: (handler: (other: EntityId, contact: Contact2D) => void) => void = onContact;
void sig;
```

**Description.** `handler(other, contact)` s'exécute quand un contact solide de l'acteur commence, une fois par paire de colliders, quel que soit le côté de l'acteur. Appelez-le dans un acteur. Ailleurs il lève `CORE:OUTSIDE_ACTOR_CONTEXT` : un système ou une scène utilise `onAnyContact((a, b, contact) => {})`.

- `contact` est un seul objet réutilisé : `self` et `otherCollider` (ids de collider), `otherGroup` (le groupe qu'a `otherCollider` maintenant, `undefined` sans groupe), puis `normalX` et `normalY`, la normale unitaire vers l'acteur. Sur un sol, `normalY` est négatif, car y descend. Lisez-le pendant l'appel : en dev, une lecture plus tard lève `PHYSICS:CONTACT_EXPIRED`.
- Une fin ne l'appelle pas : utilisez `onContactEnd((other) => {})`. Une paire avec un capteur n'appelle ni l'un ni l'autre : utilisez `onEnter` et `onExit` de la poignée du collider.
- Un chunk de tilemap n'a pas d'entité : `onContact` ne s'exécute pas pour lui, `touching` le compte.
- Un acteur relâché n'entend rien avant sa prochaine vie.

`physics:collision` et `getCollisionContacts()` donnent chaque début et chaque fin comme un `CollisionContact`.

`coalesceEvents` est actif par défaut. En un pas de physique, les événements d'une paire de colliders sont fusionnés : le premier est gardé, et le dernier quand il est de l'autre sorte. Ainsi `end, start, end` donne `end`. `onContact` s'exécute aux débuts qui restent, et `onContactEnd` aux fins. `coalesceEvents: false` donne chaque traversée.

Avec `coalesceEvents: false`, un corps très rapide qui traverse un capteur peut démarrer ou terminer la même paire plus d'une fois en un pas. `dedupeContactsByPair`, de `@gwenjs/physics2d/helpers/contact`, garde le premier événement de chaque sorte : `end, start, end` donne `end, start`. Ce helper 2D compare seulement les ids de collider : deux paires de corps avec les mêmes ids comptent pour une seule paire. Servez-vous-en pour réagir une fois par paire, jamais pour savoir si deux corps se touchent encore. Pour le savoir, lisez le dernier événement de cette paire dans la liste complète (`getCollisionContacts()`). Chaque contact de cette liste porte `entityA` et `entityB` : une paire y est faite des deux entités et des deux ids de collider.

**Paramètres:**
| Paramètre | Type | Description |
|---|---|---|
| handler | `(other: EntityId, contact: Contact2D) => void` | Appelé avec l'autre entité et le contact vu depuis l'acteur. |

**Retourne:** `void`

**Exemple:**
```ts check
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { onContact } from "@gwenjs/physics2d";

export const PlayerActor = defineActor(definePrefab([]), () => {
  onContact((other, contact) => {
    if (contact.normalY < -0.7) console.log("landed on", other);
  });
});
```

### CollisionContact

`CollisionContact` vient de `@gwenjs/physics-core`. Champs : `entityA`, `entityB`, `aColliderId` et `bColliderId` optionnels, et `started`.

## Service de physique

### usePhysics2D()

**Signature:**
```ts check
import { usePhysics2D } from "@gwenjs/physics2d";
import type { Physics2DAPI } from "@gwenjs/physics2d";

const sig: () => Physics2DAPI = usePhysics2D;
void sig;
```

**Description.** Retourne le service de physique pour interroger et manipuler les corps.

**Retourne:** `Physics2DAPI` — API d'exécution de physique.

**Exemple:**
```ts check
import type { EntityId } from "@gwenjs/core";
import { usePhysics2D } from "@gwenjs/physics2d";

export function push(entityId: EntityId): void {
  const physics = usePhysics2D();
  physics.applyImpulse(entityId, 10, 0);
}
```

### Physics2DAPI

**Membres :**

| Membre | Signature | Description |
|---|---|---|
| `pixelsPerMeter` | `readonly number` | Unités monde dans un mètre de ce monde. Voir [Unités du monde](#world-units) |
| `isDebugEnabled` | `() => boolean` | Dit si l'option `debug` du plugin est active |
| `applyImpulse` | `(entityId: EntityId, x: number, y: number) => void` | Applique une impulsion linéaire instantanée. Lève `PHYSICS2D:BODY_NOT_FOUND` si une entité vivante n'a pas de corps |
| `setLinearVelocity` | `(entityId: EntityId, vx: number, vy: number) => void` | Remplace la vélocité linéaire (unités monde par seconde). Lève `PHYSICS2D:BODY_NOT_FOUND` si une entité vivante n'a pas de corps |
| `setLinearDamping` | `(entityId: EntityId, damping: number) => void` | Change l'amortissement linéaire à l'exécution (≥ 0). Lève `PHYSICS2D:BODY_NOT_FOUND` si une entité vivante n'a pas de corps |
| `getLinearVelocity` | `(entityId: EntityId, out?: Physics2DVelocity) => Physics2DVelocity \| null` | Lit la vélocité linéaire actuelle. Avec `out`, le remplit et le renvoie : aucune allocation. Sans lui, renvoie un nouvel objet. `null` sans corps, `out` inchangé |
| `addRigidBody` | `(entityId: EntityId, type: BodyKind, x: number, y: number, opts?) => number`, ou `(entityId: EntityId, type: BodyKind, x?: undefined, y?: undefined, opts?) => number` sans `x`, `y` | Ajoute un corps. Avec `x` et `y`, il démarre là. Sans eux, il démarre à la pose du transform |
| `addBoxCollider` | `(entityId: EntityId, hw: number, hh: number, opts?) => void` | Ajoute un collider boîte de demi-tailles `hw` et `hh` au corps d'une entité. `opts.group` est un groupe de `defineCollisions`. Lève `PHYSICS2D:BODY_NOT_FOUND` si une entité vivante n'a pas de corps. `opts.oneWay` fait une plate-forme à sens unique |
| `addBallCollider` | `(entityId: EntityId, radius: number, opts?) => void` | Ajoute un collider cercle au corps d'une entité. `opts.group` est un groupe de `defineCollisions`. Lève `PHYSICS2D:BODY_NOT_FOUND` si une entité vivante n'a pas de corps |
| `removeBody` | `(entityId: EntityId) => void` | Retire le corps d'une entité. Rien ne se passe si l'entité n'a pas de corps |
| `hasBody` | `(entityId: EntityId) => boolean` | `true` si l'entité a un corps dans ce monde. `false` pour une entité vivante sans corps et pour une entité morte, sans lever d'erreur. Utilisez-la pour éviter `PHYSICS2D:BODY_NOT_FOUND` |
| `getBodyKind` | `(entityId: EntityId) => BodyKind \| undefined` | Le type du corps de l'entité : `"fixed"`, `"dynamic"` ou `"kinematic"`. `undefined` pour une entité vivante sans corps. Lève `PHYSICS2D:STALE_ENTITY` pour une entité morte |
| `setKinematicPosition` | `(entityId: EntityId, x: number, y: number) => void` | Vise une position avec l'angle 0 pour un corps cinématique. Le corps l'atteint au pas suivant. Utilisez `setKinematicPositionWithAngle` pour choisir l'angle. Lève `PHYSICS2D:BODY_NOT_FOUND` si une entité vivante n'a pas de corps. Lève `PHYSICS2D:BODY_NOT_KINEMATIC` si le corps est fixe ou dynamique |
| `setKinematicPositionWithAngle` | `(entityId: EntityId, x: number, y: number, angle: number) => void` | Vise une position et un angle en radians pour un corps cinématique. Lève `PHYSICS2D:BODY_NOT_FOUND` si une entité vivante n'a pas de corps. Lève `PHYSICS2D:BODY_NOT_KINEMATIC` si le corps est fixe ou dynamique |
| `teleportBody` | `(entityId: EntityId, x: number, y: number) => void` | Déplace un corps tout de suite. Voir [teleport](#teleport) |
| `bulkStepKinematics` | `(slots: Uint32Array, vx: Float32Array, vy: Float32Array, dt: number) => number` | Vise plusieurs corps cinématiques, donnés par indice de slot d'entité, à leur position plus leur vitesse multipliée par `dt`, en un seul appel. Ils l'atteignent au pas suivant. Garde chaque angle. Ignore un slot sans corps et un corps qui n'est pas cinématique. Renvoie le nombre de corps cinématiques visés |
| `getPosition` | `(entityId: EntityId, out?: Physics2DPose) => Physics2DPose \| null` | Lit la position et l'angle du corps. Avec `out`, le remplit et le renvoie : aucune allocation. Sans lui, renvoie un nouvel objet. `null` sans corps, `out` inchangé |
| `getCollisionEventsBatch` | `(opts?) => CollisionEventsBatch` | Récupère tous les événements de collision de cette frame |
| `getCollisionContacts` | `(opts?) => ReadonlyArray<ResolvedCollisionContact>` | Lit les paires de contact actives |
| `getSensorState` | `(entityId: EntityId, sensorId: number) => SensorState` | Lit l'état de chevauchement d'un sensor |
| `updateSensorState` | `(entityId: EntityId, sensorId: number, started: boolean) => void` | Compte un début (`started: true`) ou une fin (`false`) de chevauchement pour un sensor, sur l'état que `getSensorState` lit. Il n'émet ni callback de sensor ni hook |
| `queryRadius` | `(x, y, radius, opts?) => EntityId[]` | Renvoie toutes les entités dont un collider coupe un cercle |
| `queryRect` | `(x, y, hw, hh, opts?) => EntityId[]` | Renvoie toutes les entités dont un collider coupe un rectangle aligné sur les axes |
| `pointQuery` | `(x, y, opts?) => EntityId[]` | Renvoie toutes les entités dont un collider contient un point |
| `findPath` | `(from: { x: number; y: number }, to: { x: number; y: number }, opts?: FindPathOptions) => Array<{ x: number; y: number }>` | Trouve un chemin à 4 voisins sur une grille, en unités monde. Voir [findPath](#find-path) |
| `loadTilemapPhysicsChunk` | `(chunk: TilemapPhysicsChunk, x: number, y: number, opts?) => void` | Charge un chunk de tilemap pré-calculé au décalage `x`, `y`. `opts.group` est le groupe de chaque collider qui n'en a pas. Un chunk n'est connu que par sa `key` : avec la même `key` et le même `checksum` il est gardé, avec un autre `checksum` il est remplacé. Deux maps sans `name` partagent leurs clés et prennent la place l'une de l'autre : donnez un `name` à chacune. Une build de développement écrit [`PHYSICS2D:TILEMAP_KEY_SHARED`](/fr/api/errors#physics2d-tilemap-key-shared) une fois par monde pour une clé chargée à un autre `x` ou `y`. Deux maps sans `name` au même endroit ne donnent aucun avertissement : c'est le même appel qu'un remplacement |
| `unloadTilemapPhysicsChunk` | `(key: string) => void` | Décharge le chunk chargé sous `key`. Une clé inconnue ne fait rien |
| `patchTilemapPhysicsChunk` | `(chunk: TilemapPhysicsChunk, x: number, y: number, opts?) => void` | Décharge le chunk de même `key`, puis charge `chunk` avec `opts`, son `group` compris. À ne pas confondre avec la fonction `patchTilemapPhysicsChunk(opts)` de la section Support Tilemap, qui ne fait que pré-calculer un chunk |

:::tip
La plupart des manipulations de corps (forces, vélocités, impulsions) se font via le handle retourné par `useDynamicBody()` — pas directement via `usePhysics2D()`. L'API service est principalement utilisée pour le polling des événements de collision et les requêtes spatiales.
:::

**Exemple:**
```ts check
import type { EntityId } from "@gwenjs/core";
import { onUpdate } from "@gwenjs/core/system";
import { usePhysics2D } from "@gwenjs/physics2d";

export function launch(entityId: EntityId): void {
  const physics = usePhysics2D();
  physics.applyImpulse(entityId, 0, 500);
  onUpdate(() => {
    const batch = physics.getCollisionEventsBatch();
    void batch;
  });
}
```

### Requêtes spatiales

`queryRadius`, `queryRect` et `pointQuery` renvoient toutes les entités qui chevauchent la forme donnée. Les trois acceptent un `QueryFilter` optionnel pour restreindre par groupe de collision.

`queryRadius`, `queryRect` et `pointQuery` prennent `groups` : un `PhysicsGroup` de `defineCollisions` ou une liste de ces groupes. `[]` ne voit rien. Un collider sans `group` est dans tous les groupes : une requête qui nomme un groupe le voit. Aucune requête ne prend `layer` ni `mask` : chacun est une erreur de type. Une requête prend les groupes de n'importe quelle table.

```ts check
import { defineCollisions, usePhysics2D } from "@gwenjs/physics2d";

const Groups = defineCollisions({ enemy: [], player: [], item: [] });

export function look(x: number, y: number): void {
  const physics = usePhysics2D();
  const nearby = physics.queryRadius(x, y, 250, { groups: Groups.enemy });
  const inZone = physics.queryRect(x, y, 100, 50, { groups: [Groups.player, Groups.item] });
  const underCursor = physics.pointQuery(x, y);
  void nearby;
  void inZone;
  void underCursor;
}
```

### castRay(physics, options, out?) {#cast-ray}

L'impact le plus proche d'un rayon. À appeler quand la réponse est voulue tout de suite. C'est une fonction, pas une méthode du service : un jeu qui ne lance aucun rayon ne l'embarque pas.

```ts check
import { castRay, defineCollisions, usePhysics2D } from "@gwenjs/physics2d";

const Groups = defineCollisions({ wall: [] });

export function lineOfSight(x: number, y: number): boolean {
  const physics = usePhysics2D();
  const hit = castRay(physics, {
    origin: { x, y },
    direction: { x: 1, y: 0 },
    maxDist: 500,
    groups: Groups.wall,
  });
  return !hit.hit;
}
```

| Option | Type | Défaut | Description |
|---|---|---|---|
| `origin` | `Vec2` | requis | Départ du rayon, en unités monde. |
| `direction` | `Vec2` | requis | Direction du rayon. Elle n'a pas à être unitaire. |
| `maxDist` | `number` | `100 * pixelsPerMeter` | Distance la plus longue, en unités monde. |
| `groups` | `PhysicsGroup` ou liste de ces groupes | tous les colliders | Les groupes que le rayon voit. |
| `ignore` | `EntityId` | aucun | Une entité dont le corps est traversé. Une entité morte, ou sans corps, n'écarte rien. |
| `solid` | `boolean` | `true` | `true` : un rayon parti de l'intérieur d'une forme la touche à la distance 0. `false` : il touche la face opposée. |

**Réponse :**

| Champ | Type | Description |
|---|---|---|
| `hit` | `boolean` | `true` quand le rayon a touché un collider. |
| `entity` | `EntityId \| undefined` | L'entité touchée. `undefined` sans impact, sur un chunk de tilemap, qui n'est pas une entité, et sur un corps ajouté depuis le dernier pas. |
| `colliderId` | `number \| undefined` | Le `colliderId` du collider touché, `undefined` s'il n'en a pas. |
| `distance` | `number` | Distance depuis l'origine, en unités monde. |
| `normal` | `Vec2` | Normale sortante de la surface touchée. |
| `point` | `Vec2` | Le point touché, en unités monde. |

- Sans impact : `hit: false`, les deux identifiants `undefined`, une distance de 0 et des vecteurs à 0. Jamais `null`, jamais d'erreur.
- Un capteur est touché comme tout collider. `groups` permet d'écarter les capteurs.
- Le rayon voit le monde du dernier pas de physique.
- Un rayon parti de l'intérieur d'une forme solide touche à la distance 0, avec une normale de `(0, 0)`.
- Avec `out`, l'appel remplit et rend cet objet, `normal` et `point` compris, et n'en crée aucun.
- Une origine, une direction ou un `maxDist` invalide lève [`PHYSICS2D:INVALID_QUERY`](/fr/api/errors#physics2d-invalid-query).

### castShape(physics, options, out?) {#cast-shape}

L'impact le plus proche d'une forme qui avance dans une direction : elle trouve ce qu'un rayon frôle sans toucher. Comme `castRay`, c'est une fonction, avec la même réponse et le même `out`.

```ts check
import { castShape, defineCollisions, usePhysics2D } from "@gwenjs/physics2d";

const Groups = defineCollisions({ wall: [] });

export function roomAhead(x: number, y: number): number {
  const physics = usePhysics2D();
  const hit = castShape(physics, {
    shape: { type: "box", w: 16, h: 32 },
    origin: { x, y },
    direction: { x: 1, y: 0 },
    maxDist: 8,
    groups: Groups.wall,
  });
  return hit.hit ? hit.distance : 8;
}
```

Elle prend les options de `castRay` sauf `solid`, et en plus :

| Option | Type | Défaut | Description |
|---|---|---|---|
| `shape` | `QueryShape` | requis | `{ type: "box", w, h }`, `{ type: "sphere", radius }` ou `{ type: "capsule", radius, height }`, en unités monde. `height` est la hauteur totale : sous `2 * radius`, la forme est une boule. |
| `angle` | `number` | `0` | Rotation de la forme, en radians. |

- Une forme qui recouvre ou touche un collider au départ le touche à la distance 0, quelle que soit la direction, avec une normale de `(0, 0)` et `origin` comme point.
- `distance` est le chemin parcouru par `origin`. `point` et `normal` sont sur le collider touché.
- La réponse nomme un seul collider. [`useOverlap`](#use-overlap) liste tout ce qu'une forme recouvre ou touche.
- Une taille négative, ou qui n'est pas un nombre, lève [`PHYSICS2D:INVALID_COLLIDER`](/fr/api/errors#physics2d-invalid-collider). Une origine, un angle, une direction ou un `maxDist` invalide lève [`PHYSICS2D:INVALID_QUERY`](/fr/api/errors#physics2d-invalid-query).

### useRaycast(options) {#use-raycast}

Un rayon lancé après chaque pas de physique : `onUpdate` lit la réponse de sa propre frame. Il prend les options de `castRay`, avec `origin` sous forme de fonction, qui vaut l'origine du monde par défaut. Il rend un handle en lecture seule avec les champs de la réponse ci-dessus, et `dispose()`.

```ts check
import { onUpdate } from "@gwenjs/core/system";
import { useRaycast } from "@gwenjs/physics2d";

export function watchGround(at: { x: number; y: number }): void {
  const ground = useRaycast({ origin: () => at, direction: { x: 0, y: 1 }, maxDist: 20 });
  onUpdate(() => {
    if (ground.hit) console.log(ground.entity, ground.distance, ground.normal.y);
  });
}
```

- `groups`, `maxDist` et `solid` sont lus à l'appel. `origin`, `direction` et `ignore` sont lus à chaque lancer.
- Un capteur est touché comme tout collider. `groups` permet d'écarter les capteurs. Une frame sans pas (`dt` 0, simulation retenue) ne lance rien et garde la dernière réponse. Les vecteurs `normal` et `point` sont réutilisés : ce sont les mêmes objets à chaque pas. Copiez une valeur que vous gardez.
- Le rayon s'arrête quand sa portée se termine (acteur, système, plugin), au retrait du plugin physique, à `dispose()` ou à l'arrêt du moteur. Le handle lit alors une absence d'impact. Dans `engine.run()` il n'y a pas de portée : appelez `dispose()`. Un acteur d'un pool, une fois relâché, lit une absence d'impact jusqu'au premier lancer de sa vie suivante.
- Un lancer qui échoue pendant une frame est signalé sur `engine:error`, et le handle lit une absence d'impact. Une origine ou une direction invalide donne [`PHYSICS2D:INVALID_QUERY`](/fr/api/errors#physics2d-invalid-query).

### useShapeCast(options) {#use-shape-cast}

Une forme lancée après chaque pas de physique : `useRaycast` pour une forme. Il prend les options de `castShape`, avec `origin` et `angle` sous forme de fonctions, qui valent l'origine du monde et 0 par défaut. Il rend un handle en lecture seule avec les champs de la réponse ci-dessus, et `dispose()`.

```ts check
import { onUpdate } from "@gwenjs/core/system";
import type { EntityId } from "@gwenjs/core";
import { defineCollisions, useShapeCast } from "@gwenjs/physics2d";

const Groups = defineCollisions({ ground: [] });

export function watchAhead(at: { x: number; y: number }, self: EntityId): void {
  const ahead = useShapeCast({
    shape: { type: "capsule", radius: 8, height: 32 },
    origin: () => at,
    direction: { x: 1, y: 0 },
    maxDist: 16,
    groups: Groups.ground,
    ignore: self,
  });
  onUpdate(() => {
    if (ahead.hit) console.log(ahead.entity, ahead.distance, ahead.normal, ahead.point);
  });
}
```

- `groups` et `maxDist` sont lus à l'appel. `shape`, `origin`, `angle`, `direction` et `ignore` sont lus à chaque lancer.
- Il lance, garde sa réponse et s'arrête comme [`useRaycast`](#use-raycast).
- Un lancer qui échoue pendant une frame est signalé sur `engine:error`, et le handle lit une absence d'impact. Une taille invalide donne [`PHYSICS2D:INVALID_COLLIDER`](/fr/api/errors#physics2d-invalid-collider), une origine, un angle ou une direction invalide [`PHYSICS2D:INVALID_QUERY`](/fr/api/errors#physics2d-invalid-query).

### useOverlap(options) {#use-overlap}

Les entités qu'une forme recouvre ou touche, listées après chaque pas de physique : `onUpdate` lit la liste de sa propre frame. Il renvoie un handle en lecture seule avec `count`, `entities` et `dispose()`.

```ts check
import { onUpdate } from "@gwenjs/core/system";
import type { EntityId } from "@gwenjs/core";
import { defineCollisions, useOverlap } from "@gwenjs/physics2d";

const Groups = defineCollisions({ enemy: [] });

export function watchZone(at: { x: number; y: number }, self: EntityId): void {
  const zone = useOverlap({
    shape: { type: "sphere", radius: 40 },
    origin: () => at,
    groups: Groups.enemy,
    ignore: self,
    maxResults: 4,
  });
  onUpdate(() => {
    for (const id of zone.entities) console.log(zone.count, id);
  });
}
```

| Option | Type | Défaut | Description |
|---|---|---|---|
| `shape` | `QueryShape` | requis | Comme pour [`castShape`](#cast-shape). |
| `origin` | `() => Vec2` | requis | Centre de la forme, en unités du monde. |
| `angle` | `() => number` | 0 | Rotation de la forme, en radians. |
| `groups` | `PhysicsGroup` ou liste de ces groupes | tous les colliders | Les groupes que la zone voit. |
| `ignore` | `EntityId` | aucune | Une entité qui n'est pas listée, l'acteur lui-même par exemple. Une entité morte, ou sans corps, n'écarte rien. |
| `maxResults` | `number` | 16 | Nombre maximal d'entités listées, un entier à partir de 0. Plus de 16 vaut 16. |

- `entities` est un seul tableau, réécrit à chaque pas, et `count` est sa longueur. Lisez-le par le handle, et copiez les identifiants que vous gardez. Une entité y figure une fois, un chunk de tilemap jamais. Un capteur est listé comme tout collider. Un corps ajouté depuis le dernier pas n'est pas listé, et ne prend aucune place de `maxResults`.
- Quand il y a plus de `maxResults` entités, celles qui sont gardées, et leur ordre, ne sont pas spécifiés.
- `groups` et `maxResults` sont lus à l'appel. `shape`, `origin`, `angle` et `ignore` sont lus à chaque pas.
- Il tourne, garde sa liste et s'arrête comme [`useRaycast`](#use-raycast) : une fois arrêté, la liste est vide.
- Une requête qui échoue pendant une frame est signalée sur `engine:error`, et la liste est vide. Une taille invalide donne [`PHYSICS2D:INVALID_COLLIDER`](/fr/api/errors#physics2d-invalid-collider), une origine ou un angle invalide [`PHYSICS2D:INVALID_QUERY`](/fr/api/errors#physics2d-invalid-query).

### findPath(from, to, opts?) {#find-path}

**Signature :**
```ts check
import { usePhysics2D } from "@gwenjs/physics2d";

type Point = { x: number; y: number };

const physics = usePhysics2D();
const sig: (from: Point, to: Point, opts?: { cellSize?: number }) => Point[] = physics.findPath;
void sig;
```

**Description.** `findPath` renvoie un chemin à 4 voisins sur une grille. `from`, `to` et chaque point renvoyé sont en unités monde : un point se dessine ou se suit tel quel. La grille est faite de cellules carrées de `cellSize` unités monde de large, ancrées à l'origine. Un point va dans la cellule `round(coord / cellSize)` (une valeur à mi-chemin s'arrondit en s'éloignant de zéro), et chaque point renvoyé vaut `cell * cellSize`. `cellSize` vaut `pixelsPerMeter` par défaut : à 50, une ligne de 250 unités monde donne six points espacés de 50.

- Les bornes se comptent en cellules, pas en unités monde : au plus 255 cellules de distance de Manhattan (256 points) et au plus 16777215 cellules pour une coordonnée. Un `cellSize` plus petit couvre moins d'unités monde.
- Une grille dont les tuiles couvrent `[0, cellSize)` est décalée d'une demi-cellule : retirez une demi-cellule de `from` et `to`, et ajoutez une demi-cellule à chaque point renvoyé.
- `cellSize` est lu comme un `f32`. Une valeur qui n'est pas finie, pas strictement supérieure à 0, ou qui s'arrondit à 0 ou à l'infini en `f32`, lève [`PHYSICS2D:INVALID_PATH_REQUEST`](/fr/api/errors#physics2d-invalid-path-request), comme une coordonnée qui n'est pas finie ou sort des bornes. Le monde continue de fonctionner après un refus.

**Exemple :**
```ts check
import { usePhysics2D } from "@gwenjs/physics2d";

const physics = usePhysics2D();

// Default cell: pixelsPerMeter. At 50, the points are 0, 50, 100, 150, 200 and 250.
const line = physics.findPath({ x: 0, y: 0 }, { x: 250, y: 0 });

// A grid of 32 world units: every point is a multiple of 32.
const fine = physics.findPath({ x: 0, y: 0 }, { x: 96, y: 64 }, { cellSize: 32 });
```

### setLinearDamping

Règle l'amortissement linéaire d'un corps dynamique déjà créé, sans le retirer ni le recréer. Utile au passage glace / eau. Elle lève `PHYSICS2D:BODY_NOT_FOUND` si une entité vivante n'a pas de corps.

```ts check
import type { EntityId } from "@gwenjs/core";
import { usePhysics2D } from "@gwenjs/physics2d";

export function setSurface(entityId: EntityId, inWater: boolean): void {
  const physics = usePhysics2D();
  physics.setLinearDamping(entityId, inWater ? 4.0 : 0.0);
}
```

### Plates-formes à sens unique

`oneWay` est un champ de `ColliderOptions`. `addBoxCollider` le lit et le passe au collider boîte. `useBoxCollider` l'accepte aussi. Une plateforme à sens unique ne retient les corps que par le dessus, le côté opposé à la gravité. Si la plateforme est tournée, ce côté tourne avec elle. L'angle de l'autre corps ne compte pas.

```ts check
import type { EntityId } from "@gwenjs/core";
import { usePhysics2D } from "@gwenjs/physics2d";

export function addPlatform(entityId: EntityId): void {
  const physics = usePhysics2D();
  physics.addBoxCollider(entityId, 2, 0.1, { oneWay: true });
}
```

## Systèmes

### createPhysicsKinematicSyncSystem(options)

**Signature :**
```ts check
import type { GwenPlugin } from "@gwenjs/core";
import type { PhysicsKinematicSyncSystemOptions } from "@gwenjs/physics2d";

declare function createPhysicsKinematicSyncSystem(
  options?: PhysicsKinematicSyncSystemOptions,
): GwenPlugin;
```

**Description.** Renvoie l'objet plugin de `definePlugin`. À chaque frame il copie la position ECS dans le corps cinématique. Il ignore une entité sans corps. Il ignore aussi un corps qui n'est pas cinématique (fixe ou dynamique). Il lit les colonnes `x` et `y` du composant de position, donc il n'alloue rien par corps dans une frame sans création ni destruction. Un composant dont `x` ou `y` n'est pas un champ `f32`, `f64`, `i32` ou `u32` (une chaîne, un entier 64 bits, un booléen ou un vecteur) ne déplace aucun corps. `positionComponent` est requis à l'exécution. Sans lui, l'appel lève `Physics2DErrorCodes.POSITION_COMPONENT_REQUIRED`. Le paramètre est typé optionnel. Il écrit la valeur de `Position` telle quelle, en unités monde. `pixelsPerMeter` n'est plus une option : réglez-le sur `Physics2DPlugin`.

`Physics2DPlugin` doit être installé d'abord. Sinon `engine.use` rejette `CORE:PLUGIN_DEPENDENCY_MISSING`.

**Retourne :** `GwenPlugin`

**Exemple:**
```ts check
import { defineComponent, Types } from "@gwenjs/core";
import type { GwenEngine, GwenPlugin } from "@gwenjs/core";
import { Physics2DPlugin, createPhysicsKinematicSyncSystem } from "@gwenjs/physics2d";

const Position = defineComponent({
  name: "DocsPhysics2dSyncPos",
  schema: { x: Types.f32, y: Types.f32 },
  defaults: { x: 0, y: 0 },
});

export async function install(engine: GwenEngine): Promise<void> {
  await engine.use(Physics2DPlugin({ gravity: { x: 0, y: 0 } }));
  const sync: GwenPlugin = createPhysicsKinematicSyncSystem({ positionComponent: Position });
  await engine.use(sync);
}
```

### createPlatformerGroundedSystem(opts)

**Signature :**
```ts check
import type { EntityId } from "@gwenjs/core";
import type {
  Physics2DAPI,
  PlatformerGroundedSystemOptions,
  SensorState,
} from "@gwenjs/physics2d";

declare function createPlatformerGroundedSystem(
  options: PlatformerGroundedSystemOptions & { physics: Physics2DAPI },
): { isGrounded(entityId: EntityId): boolean; getSensorState(entityId: EntityId): SensorState };
```

**Description.** Ce n'est pas une définition de système. Il lit le capteur de pied via `physics.getSensorState`. `sensorId` est obligatoire : passez le `colliderId` de la boîte capteur du pied. Il n'y a ni `groundLayer` ni `raycastDistance`.

**Retourne :** `{ isGrounded, getSensorState }`

**Exemple :**
```ts check
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import {
  createPlatformerGroundedSystem,
  useBoxCollider,
  useCapsuleCollider,
  useDynamicBody,
  usePhysics2D,
} from "@gwenjs/physics2d";

export const PlayerActor = defineActor(definePrefab([]), () => {
  useDynamicBody({ fixedRotation: true });
  useCapsuleCollider({ radius: 8, height: 32, friction: 0 });
  const foot = useBoxCollider({ w: 12, h: 4, offsetY: 18, sensor: true });
  const physics = usePhysics2D();
  const grounded = createPlatformerGroundedSystem({ physics, sensorId: foot.colliderId });
  void grounded;
});
```

## Support Tilemap

### buildTilemapPhysicsChunks(opts)

**Signature :**
```ts check
import type {
  BuildTilemapPhysicsChunksInput,
  TilemapPhysicsChunkMap,
} from "@gwenjs/physics2d/tilemap";

declare function buildTilemapPhysicsChunks(
  input: BuildTilemapPhysicsChunksInput,
): TilemapPhysicsChunkMap;
```

**Description.** Cuit une grille de tuiles en chunks physiques. Champs : `tiles`, `mapWidthTiles`, `mapHeightTiles`, et en option `chunkSizeTiles`, `tileSizePx`, `isSolidTile` et `name`. Il ne prend ni `tilemap`, ni `tileSize`, ni `solidTiles`.

La `key` d'un chunk est `"<chunkX>:<chunkY>"`, par exemple `"0:0"`. Avec un `name`, c'est `"<name>/0:0"`, et la map porte le `name`. Un `name` vide ne compte pas. Deux maps sans `name`, chargées à la main, prennent la place l'une de l'autre : donnez un `name` à chacune.

**Retourne :** `TilemapPhysicsChunkMap`

### patchTilemapPhysicsChunk(opts)

**Signature :**
```ts check
import type {
  PatchTilemapPhysicsChunkInput,
  TilemapPhysicsChunkMap,
} from "@gwenjs/physics2d/tilemap";

declare function patchTilemapPhysicsChunk(
  input: PatchTilemapPhysicsChunkInput,
): TilemapPhysicsChunkMap;
```

**Description.** Reconstruit un chunk. Champs : `source` (`BuildTilemapPhysicsChunksInput`), `chunkX`, `chunkY` et `previous` (`TilemapPhysicsChunkMap`). Le chunk prend le `name` de `previous`, pas celui de `source` : sa `key` reste celle de ses voisins.

**Retourne :** `TilemapPhysicsChunkMap`

## Intégration Vite

`physics2dVitePlugin` est supprimé. Le module `@gwenjs/physics2d` ajoute son propre plugin Vite. Une config Vite manuelle exige le module physics et `gwen()` de `@gwenjs/vite`.

## Comportement Rapier 0.36

Rapier limite la vitesse linéaire après chaque sous-pas du solveur. Le plafond par défaut est 400 × `pixelsPerMeter` unités monde par seconde (20000 à 50). `maxLinearVelocity` règle le plafond de GWEN et ce plafond Rapier (`set_max_linear_velocity` dans `crates/gwen-core/src/physics2d/world.rs` et `crates/gwen-core/src/physics3d/world.rs`). Un nouveau monde 2D part de 400 fois son unité de longueur, un monde 3D de 400 (`DEFAULT_MAX_LINEAR_VELOCITY` dans `crates/gwen-core/src/physics2d/world.rs` et `crates/gwen-core/src/physics3d/world.rs`). Une valeur non finie, nulle ou négative est refusée et les deux plafonds restent.

Un corps s'endort après une demi-seconde sous le seuil de sommeil (`default_time_until_sleep` dans `rapier3d-0.36.1/src/dynamics/rigid_body_components.rs`, le test `a_resting_box_sleeps_after_half_a_second` dans `crates/gwen-core/tests/physics3d_rapier_036.rs`). Une île s'endort une fois que chaque corps qui la compose est éligible (le test `an_island_sleeps_only_when_every_body_is_eligible` dans `crates/gwen-core/tests/physics3d_rapier_036.rs`).

Avec un sous-pas de CCD, une boîte dynamique rapide ne traverse pas un mur fixe mince, même si son propre drapeau CCD est éteint (le test `low_preset_does_not_tunnel_a_fast_box` dans `crates/gwen-core/tests/physics2d_rapier_036.rs`). Le préréglage Low garde ce sous-pas (`solver_config` dans `crates/gwen-core/src/physics_common/quality.rs`). Zéro sous-pas coupe cette CCD, et la même boîte traverse le mur (le test `ccd_off_with_zero_substeps_tunnels` dans `crates/gwen-core/src/physics2d/world.rs`).

Des itérations de solveur en plus ajoutent des sous-pas pour toute l'île qui contient le corps. En 2D, `additionalSolverIterations` est stocké à 16 au plus (`additionalSolverIterations` dans `packages/physics2d/src/types/api.ts`, `MAX_BODY_ADDITIONAL_SOLVER_ITERATIONS` dans `crates/gwen-core/src/physics2d/world.rs`). En 3D, `set_body_solver_iterations` utilise le même plafond 0–16 (`MAX_BODY_ADDITIONAL_SOLVER_ITERATIONS` et `set_body_solver_iterations` dans `crates/gwen-core/src/physics3d/world.rs`). 0 n'ajoute aucun sous-pas. 17 et au-dessus sont stockés comme 16. Le plugin physics3d invoque `physics3d_set_body_solver_iterations` seulement quand le nombre choisi est supérieur à 0 (`QUALITY_ITER_MAP` dans `packages/physics3d/src/plugin/body-management.ts`).

## Définitions de type

### BoxColliderOptions

`BoxColliderOptions<"2d">` est `w`, `h`, `offsetX?`, `offsetY?`, `sensor?`, `friction?`, `restitution?`, `oneWay?`, `group?`. Il n'y a pas de champ `width`. `d`, `isSensor` et `material` n'existent que sur la forme 3D.

### SphereColliderOptions

`SphereColliderOptions<"2d">` est le même filtre plus `radius`, `offsetX?` et `offsetY?`.

### CapsuleColliderOptions

`CapsuleColliderOptions<"2d">` est le même filtre plus `radius`, `height`, `offsetX?` et `offsetY?`.

### DynamicBodyOptions<"2d">

Champs : `mass?`, `linearDamping?`, `angularDamping?`, `fixedRotation?`, `gravityScale?`.

### KinematicBodyOptions<"2d">

Utilisez `KinematicBodyOptions<"2d">`. Champs : `initialPosition?` (`Vec2`), `initialRotation?` (radians), `fixedRotation?`. Le type est déclaré une fois, dans `@gwenjs/physics-core`.

### StaticBodyOptions<"2d">

Aucun champ : posez un `group` sur chaque collider. Un capteur est `sensor: true` sur la forme.

### ColliderOptions

Les options de `addBoxCollider` et `addBallCollider` : `restitution?`, `friction?`, `isSensor?`, `density?`, `group?`, `colliderId?`, `offsetX?`, `offsetY?` et `oneWay?`. Un capteur du service ou d'un prefab sans `density` ne pèse rien à côté d'une forme qui pèse.

### QueryFilter

Filtre optionnel accepté par `queryRadius`, `queryRect` et `pointQuery`. Son seul champ est `groups`.

```ts check
import type { Physics2DAPI } from "@gwenjs/physics2d";

export type QueryFilter = NonNullable<Parameters<Physics2DAPI["queryRadius"]>[3]>;
```

Quand `groups` est omis, la requête voit tous les colliders.

