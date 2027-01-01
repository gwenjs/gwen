---
title: "@gwenjs/physics2d"
description: "API reference for @gwenjs/physics2d."
---

# @gwenjs/physics2d

`pnpm add @gwenjs/physics2d`

2D physics engine plugin powered by Rapier2D. Provides rigid body dynamics, colliders, and sensors for 2D games.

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

## Plugin Setup

### Physics2DPlugin()

`Physics2DPlugin` is the value `createPhysicsPlugin` builds for `@gwenjs/physics2d` and the service key `physics2d`. Options are `Physics2DConfig`. See [Plugin](./physics-core#plugin).

The `layers` option was removed. Any value of it but `undefined` fails the build, and `engine.use(Physics2DPlugin(...))` rejects `CORE:PLUGIN_OPTIONS_INVALID` at path `layers`. Declare the groups with `defineCollisions` and give each collider its `group`. See [Collision groups](./physics-core#collision-groups).

**Example:**
```ts check
import { defineConfig } from "@gwenjs/app";

export default defineConfig({
  plugins: [
    { src: "@gwenjs/physics2d", export: "Physics2DPlugin", options: { gravity: { y: +490.5 } } },
  ],
});
```

### World units {#world-units}

`physics2d` takes and returns world units (pixels at zoom 1), not metres. `pixelsPerMeter` is the number of world units in one metre. It is set per world, the default is 50, and `usePhysics2D().pixelsPerMeter` reads it (read-only). It is also Rapier's length unit (`physics_init` in `packages/physics2d/src/plugin/index.ts`). Defaults follow it: gravity `+490.5` (9.81 × `pixelsPerMeter`) and `maxLinearVelocity` `20000` (400 × `pixelsPerMeter`). A body has no default shape.

In dev, `suspectWarnings` controls four warnings. Two of them catch a metre value. `PHYSICS2D:SUSPECT_COLLIDER_SIZE` fires when the smallest dimension of a collider (the smaller box side, or a ball's diameter) is under `0.04 * pixelsPerMeter` (2 at 50) or over `200 * pixelsPerMeter`. `PHYSICS2D:SUSPECT_GRAVITY` fires at init when the gravity magnitude is not 0 and is under `2 * pixelsPerMeter`. Each of these two logs once per engine. The third, `PHYSICS2D:TRANSFORM_OWNED_BY_BODY`, is not about units: it logs once per body when other code writes the transform of that body (see [Pose and ownership](#pose-and-ownership)). The fourth, `PHYSICS2D:TILEMAP_KEY_SHARED`, is not about units either: it logs once per world when `loadTilemapPhysicsChunk` gets a loaded key at another place. Production logs nothing. `suspectWarnings: false` turns all four off for that world. A value that is not a boolean is refused in development builds only, because production never reads the option. Measured on the real WASM at 60 Hz (`SUSPECT_COLLIDER_MIN_METRES` in `packages/physics2d/src/plugin/collider-management.ts`): a 3-box stack of 0.04 m boxes errs by about 10 % of the half-extent and one of 0.02 m by about 20 %. Two probes disagree on the upper side (no jitter up to 10000 m in one, jitter at 1000 m in the other), so 200 is the design value, kept on purpose. Under the bound the fix is to multiply by `pixelsPerMeter` or set `pixelsPerMeter: 1`; over it, raise `pixelsPerMeter` or shrink the collider.

**Migrating from metres.**
1. Easiest: set `physics2d: { pixelsPerMeter: 1 }`. The old numbers keep their meaning.
2. Proper: stay at 50 and multiply every length by 50: `w`, `h`, offsets, radii, `setVelocity`, impulses, `initialLinearVelocity`, `initialPosition`, tile and chunk sizes, `maxLinearVelocity`, and `gravity` (9.81 becomes +490.5, or omit it).
3. Remove `pixelsPerMeter` from each `createPhysicsKinematicSyncSystem(...)` call (it throws `PHYSICS2D:INVALID_OPTION`), and the removed `PIXELS_PER_METER` import. Read `usePhysics2D().pixelsPerMeter`.
4. Delete your own `* 50` and `/ 50` between physics and the DOM: positions are already pixels.
5. Fix the cause of a `PHYSICS2D:SUSPECT_*` warning. `suspectWarnings: false` only hides it.

## Body and shapes {#body-and-shapes}

- An actor has at most one body composable, and none means static. A second one throws `PHYSICS2D:BODY_ALREADY_EXISTS`.
- That body takes any number of shapes, in any order.
- A body with no shape touches nothing.
- A given `mass` is the total mass of the body.

A dynamic body with a capsule and a foot sensor box:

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

A kinematic lift with a one-way box:

```ts check
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { useBoxCollider, useKinematicBody } from "@gwenjs/physics2d";

export const Lift = defineActor(definePrefab([]), () => {
  const lift = useKinematicBody();
  useBoxCollider({ w: 96, h: 12, oneWay: true });
  void lift;
});
```

A sensor box alone, static:

```ts check
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { useBoxCollider } from "@gwenjs/physics2d";

export const Zone = defineActor(definePrefab([]), () => {
  useBoxCollider({ w: 200, h: 200, sensor: true });
});
```

## Composables

Use these inside `defineActor` to add physics components to entities.

### useDynamicBody(options?)

**Signature:**
```ts check
import { useDynamicBody } from "@gwenjs/physics2d";
import type { DynamicBodyHandle, DynamicBodyOptions } from "@gwenjs/physics2d";

interface Signature {
  useDynamicBody(options?: DynamicBodyOptions<"2d">): DynamicBodyHandle;
}

const sig: Signature = { useDynamicBody };
void sig;
```

**Description.** Declares the dynamic body of the actor. It has no shape of its own: add `useBoxCollider`, `useSphereCollider` or `useCapsuleCollider`. With none, a dev build warns `PHYSICS2D:BODY_WITHOUT_COLLIDER`. Fields: `mass?`, `linearDamping?`, `angularDamping?`, `fixedRotation?`, `gravityScale?`. A body has no `layer` and no `mask`: put a `group` on each collider. Without `mass`, the density of the shapes decides; a sensor with no `density` [weighs nothing](/physics/physics2d-composables#zone-weight). The body starts at the pose of the actor's transform (see [Pose and ownership](#pose-and-ownership)).

**Returns:** `DynamicBodyHandle` (`bodyId`, `active`, `velocity`, `applyForce`, `applyImpulse`, `setVelocity`, `enable`, `disable`, `teleport`). While the body is disabled, `applyImpulse` and `setVelocity` do nothing. `applyForce` does nothing either, and a frame whose `dt` is not finite or not above zero drops the force.

**Example:**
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

**Signature:**
```ts check
import { useKinematicBody } from "@gwenjs/physics2d";
import type { KinematicBodyHandle, KinematicBodyOptions } from "@gwenjs/physics2d";

const sig: (options?: KinematicBodyOptions<"2d">) => KinematicBodyHandle = useKinematicBody;
void sig;
```

**Description.** Adds a kinematic body. Fields: `initialPosition?`, `initialRotation?`, `fixedRotation?`. Gravity does not move it. Drive it with `setVelocity` or `moveTo`. Without `initialPosition` the body starts at the pose of the actor's transform. With it, that position wins, at the angle `initialRotation`, 0 without one.

The body is built when the factory returns, or at a first `moveTo`, `teleport` or `bodyId` there. A pool release freezes it until the next acquire. While it is disabled or released, `active` is `false` and `moveTo` and `teleport` do nothing. With no collider, a dev build warns `PHYSICS2D:BODY_WITHOUT_COLLIDER`.

**Returns:** `KinematicBodyHandle` (`bodyId`, `active`, `moveTo`, `setVelocity`, `setAngularVelocity`, `velocity`, `angularVelocity`, `enable`, `disable`, `teleport`)

### useCharacterController(options?)

`useCharacterController(options?: CharacterControllerOpts): UseCharacterControllerHandle`

Makes the actor a character: its kinematic body, driven by `move(velocity, dt)` over slopes and steps. Options: `slopeLimit` (45, degrees), `stepHeight` (0.35 times `pixelsPerMeter`) and `snapToGround` (0.2 times `pixelsPerMeter`), in world units. The handle reads `grounded`, `groundNormal` and `groundEntity`. `teleport(x, y)` puts the hero at a place at once. `onMeet(cb)` adds a callback that `move()` calls with `(other, contact)` for each solid body the hero newly meets. Guide: [Character controller](/physics/character-controller).

### useJoint(options)

`useJoint(options: UseJointOpts): UseJointHandle`

Joins the bodies of two entities: `type` is `fixed`, `revolute` (hinge), `prismatic` (slider), `distance` (rope) or `spring`. The handle reads `id` and has `setMotorVelocity`, `setMotorPosition`, `setEnabled` and `dispose`. A dead entity, an entity with no body or a refused number throws `PHYSICS2D:STALE_ENTITY`, `PHYSICS2D:BODY_NOT_FOUND` or `PHYSICS2D:INVALID_QUERY`. Guide: [Joints](/physics/physics2d-composables#joints).

### useGravity(options?)

`useGravity(options?: GravityOptions): UseGravityHandle`

Gives the world the gravity of a scene, from its `onEnter` until it is left, then gives it back. `options` is `{ x?: number; y?: number }` in world units per second squared; an axis left out is the one of `gravity` in the config. `set(options)` on the handle gives a whole new value: the world has it at once while this call holds the gravity, else it is kept for later. After the scene or the plugin is gone, it does nothing. A change wakes the sleeping bodies. The scene entered last wins, and of two calls in one scene the last one.

Outside a `defineScene` factory it throws `CORE:OUTSIDE_SCENE_CONTEXT`. A number that is not finite, or too large for 32 bits, throws `PHYSICS2D:INVALID_GRAVITY` at the call, and nothing changes. A dev build does not warn `PHYSICS2D:SUSPECT_GRAVITY` for it. Guide: [One level with its own gravity](/physics/physics2d-composables#one-level-with-its-own-gravity).

### useStaticBody(options?)

**Signature:**
```ts check
import { useStaticBody } from "@gwenjs/physics2d";
import type { StaticBodyHandle, StaticBodyOptions } from "@gwenjs/physics2d";

interface Signature {
  useStaticBody(options?: StaticBodyOptions<"2d">): StaticBodyHandle;
}

const sig: Signature = { useStaticBody };
void sig;
```

**Description.** Declares the static body of the actor. It has no shape of its own: add `useBoxCollider`, `useSphereCollider` or `useCapsuleCollider`. It has no option: a body has no `layer` and no `mask`, so put a `group` on each collider. With no shape, a dev build warns `PHYSICS2D:BODY_WITHOUT_COLLIDER`. While the body is disabled or released, `active` is `false` and `teleport` does nothing. The body starts at the pose of the actor's transform.

**Returns:** `StaticBodyHandle` (`bodyId`, `active`, `enable`, `disable`, `teleport`)

**Example:**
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

A collider takes its `group` from a `defineCollisions` table. `linkGroups(a, b)` links two groups of tables you do not own: call it before the bodies are made, or call `setGroup` with the same group on a collider made before. See [`@gwenjs/physics-core`](/api/physics-core#collision-groups).

### useBoxCollider(options)

**Signature:**
```ts check
import { useBoxCollider } from "@gwenjs/physics2d";
import type { BoxColliderHandle, BoxColliderOptions } from "@gwenjs/physics2d";

const sig: (options: BoxColliderOptions<"2d">) => BoxColliderHandle = useBoxCollider;
void sig;
```

**Description.** Adds a box to the body of the actor. `w` and `h` are full sizes. The collider half-extents are `w / 2` and `h / 2`. Optional fields: `offsetX`, `offsetY`, `sensor`, `friction` (default 0.5), `restitution` (default 0), `oneWay`, `group`, `density`. There is no `isSensor` and no `material`. `offsetX` and `offsetY` move the collider from the body. They do not move the body.

**Returns:** `BoxColliderHandle` (`colliderId`, `isSensor`, `enabled`, `setMaterial`, `setGroup`, `remove`, `touching`, `onEnter`, `onExit`)

**Example:**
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

**Signature:**
```ts check
import { useSphereCollider } from "@gwenjs/physics2d";
import type { SphereColliderHandle, SphereColliderOptions } from "@gwenjs/physics2d";

const sig: (options: SphereColliderOptions<"2d">) => SphereColliderHandle = useSphereCollider;
void sig;
```

**Description.** Adds a circle to the body of the actor. Fields: `radius`, and the optional `offsetX`, `offsetY`, `sensor`, `friction` (default 0.5), `restitution` (default 0), `oneWay`, `group`, `density`. It is solid by default. There is no `isSensor` and no `material`.

**Returns:** `SphereColliderHandle` (`colliderId`, `isSensor`, `enabled`, `setMaterial`, `setGroup`, `remove`, `touching`, `onEnter`, `onExit`). `colliderId` is the id that collision and sensor events report.

### useCapsuleCollider(options)

**Signature:**
```ts check
import { useCapsuleCollider } from "@gwenjs/physics2d";
import type { CapsuleColliderHandle, CapsuleColliderOptions } from "@gwenjs/physics2d";

const sig: (options: CapsuleColliderOptions<"2d">) => CapsuleColliderHandle = useCapsuleCollider;
void sig;
```

**Description.** Adds a vertical capsule, with round ends, to the body of the actor. `height` is the total height, from end to end. Under `2 * radius`, the collider is a ball of radius `radius`. In 3D, `height` is the cylinder length. Fields: `radius`, `height`, and the optional `offsetX`, `offsetY`, `sensor`, `friction`, `restitution`, `oneWay`, `group`, `density`.

**Returns:** `CapsuleColliderHandle` (`colliderId`, `isSensor`, `enabled`, `setMaterial`, `setGroup`, `remove`, `touching`, `onEnter`, `onExit`)

### usePolygonCollider(options)

**Signature:**
```ts check
import { usePolygonCollider } from "@gwenjs/physics2d";
import type { PolygonColliderHandle, PolygonColliderOptions } from "@gwenjs/physics2d";

const sig: (options: PolygonColliderOptions) => PolygonColliderHandle = usePolygonCollider;
void sig;
```

**Description.** Adds a convex polygon to the body of the actor. `points` is a list of `{ x, y }` in world units, relative to the actor, and `offsetX` and `offsetY` move them. A polygon has 3 points or more, in either direction, and closes by itself. It is convex: a concave one is refused, not repaired. Split it in several polygons. The other options are those of `useSphereCollider` without `radius`: `offsetX`, `offsetY`, `sensor`, `friction` (default 0.5), `restitution` (default 0), `oneWay`, `group`, `density`. Bad points throw `PHYSICS2D:INVALID_BODY_RECORD` when the body is built, with the rule in the message.

**Returns:** `PolygonColliderHandle` (`colliderId`, `isSensor`, `enabled`, `setMaterial`, `setGroup`, `remove`, `touching`, `onEnter`, `onExit`)

**Example:** a slope.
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

**Signature:**
```ts check
import { usePolylineCollider } from "@gwenjs/physics2d";
import type { PolylineColliderHandle, PolylineColliderOptions } from "@gwenjs/physics2d";

const sig: (options: PolylineColliderOptions) => PolylineColliderHandle = usePolylineCollider;
void sig;
```

**Description.** Adds a polyline, the segments between its points, to the body of the actor. `points` is a list of `{ x, y }` in world units, relative to the actor, and `offsetX` and `offsetY` move them. A polyline needs 2 different points. It is open and two-sided. It has no mass, a `density` gives it none: use it for the ground of a static or kinematic body. The other options are those of `useSphereCollider` without `radius`, `group` included. Bad points throw `PHYSICS2D:INVALID_BODY_RECORD` when the body is built, with the rule in the message.

A body slides over the joints of a polyline. A one-way polyline works as a one-way box, and a capsule that jumps exactly through one of its joints can end on top.

**Returns:** `PolylineColliderHandle` (`colliderId`, `isSensor`, `enabled`, `setMaterial`, `setGroup`, `remove`, `touching`, `onEnter`, `onExit`)

**Example:** a hill.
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

### Trigger zones {#trigger-zones}

Every collider handle of an actor, sensor or solid, says who touches it. `touching` is how many others touch it after the last step. `onEnter(fn)` runs `fn(other)` when the entity `other` starts to touch it, `onExit(fn)` when it touches it no more, also when it dies. An entity with several colliders counts once. The functions run after `physics:collision` and `onContact`, and stay for every life of a pooled actor. After `remove()`, a release or a despawn, `touching` is 0 and they do not run. A throw in one does what a throw in `onContact` does. All the tilemap chunks count as one in `touching` and call no function: `touching > 0` says that a foot is on the ground.

Solid colliders of a hero, of a kinematic body and of a static body say nothing to each other: not by `onContact`, not by `onEnter`, not in `touching`. The hero hears of the two others by `onMeet`. It is the same in 2D and 3D.

A kinematic block that comes at a hero that stands still pushes it in 2D and in 3D, when the hero calls `move()` at velocity 0 each frame. With no `move()` call, it is not pushed.

```ts check
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { useBoxCollider } from "@gwenjs/physics2d";

export const PlateActor = defineActor(definePrefab([]), () => {
  const plate = useBoxCollider({ w: 64, h: 16, sensor: true });
  plate.onEnter((other) => console.log("enter", other));
  plate.onExit(() => console.log("left on it", plate.touching));
});
```

## Pose and ownership {#pose-and-ownership}

A 2D body and the transform of its actor hold one pose. The body takes its start pose from the transform. After the start, a `dynamic` or `kinematic` body is the only writer of that pose.

### Start pose {#start-pose}

`useDynamicBody`, `useStaticBody`, `useKinematicBody`, `useBoxCollider`, `useSphereCollider`, `useCapsuleCollider`, `usePolygonCollider` and `usePolylineCollider` start the body at the world pose of the actor's transform: position and rotation. The pose is read at the first physics step, not when the composable runs, so a transform set after the factory counts, `placeActor({ at })` for one. `getPosition` returns it before that step. A body on a child entity starts at its world pose, computed from its parents. `disable()` then `enable()` puts the body back at the pose of the transform.

An explicit position wins. `useKinematicBody({ initialPosition })` starts there, the transform follows the body from the first step, and `enable()` goes back to that position. `initialRotation` with no `initialPosition` is aimed in the first frame after the body is created or enabled, from the position the body has then. `usePhysics2D().addRigidBody(entityId, type, x, y)` with both coordinates is explicit too. `addRigidBody(entityId, type)` takes the pose from the transform. A call with one coordinate is a type error.

`offsetX` and `offsetY` of the collider composables move the collider from the body, in world units. They do not move the body, which starts at the pose of the transform. To migrate, stop passing the position of the actor as `offsetX` and `offsetY`, and place the actor with `placeActor({ at })`.

### Ownership {#ownership}

After every step the pose of a `dynamic` or `kinematic` body is written to its transform: position and rotation. A child gets the local pose that keeps the world pose of the body. A write to that transform (`setPosition`, `translate`, `rotateTo`, `rotate` or `teleport` of `useTransform()`) is overwritten at the next step, in dev and in production. Without an explicit position, a write before the first step is the start pose. In a dev build a later write logs `PHYSICS2D:TRANSFORM_OWNED_BY_BODY`, once per body. `suspectWarnings: false` turns that warning off. See [the errors page](/api/errors#physics2d-transform-owned-by-body).

A `fixed` body does not follow its transform, and the body does not overwrite it. A write to the transform of a fixed body stays, and the body stays where it was: the two disagree. The dev warning reports that too. Move a fixed body with `teleport`.

A body never reads or writes the scale of its own node.

### teleport(x, y) {#teleport}

**Signature:**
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

**Description.** `teleport(x, y)` moves a body to a world position, in world units. It exists on `StaticBodyHandle`, `DynamicBodyHandle` and `KinematicBodyHandle`. `usePhysics2D().teleportBody(entityId, x, y)` does the same for an entity id. It is the way to move a body: a write to its transform is overwritten.

- The body and its transform are at the new place when the call returns. The collider and the scene queries follow at the next step.
- Rotation and linear velocity are kept.
- The history of the transform is marked, so a renderer does not interpolate across the jump.
- Before the first step it sets the start pose.
- On a `kinematic` body it is instant. `moveTo(x, y, angle)` aims the body for the next step and sets its angle, which defaults to 0. With `fixedRotation`, the angle is always 0. `teleport` leaves the angle alone and drops a `moveTo` or a velocity step set earlier in the same frame.
- On a disabled body the handle method does nothing.
- An `x` or a `y` that is not finite, or is above 1e7 in absolute value, throws `PHYSICS2D:INVALID_POSITION`, and the body stays. A despawned actor throws `PHYSICS2D:STALE_ENTITY`. `teleportBody` throws `PHYSICS2D:BODY_NOT_FOUND` for a live entity with no body, before it checks the position.

`useTransform().teleport(x, y)` is for an entity with no body: it sets the local position, and the next rendered sample jumps to the new position with no interpolation. On the transform of a body it is a write like `setPosition`, and the next step overwrites it.

**Example:**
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

### Limits {#pose-limits}

A parent with a non-uniform or mirrored scale is not accounted for in the rotation of a child body. The world rotation of a parent is the angle of its matrix, so at the start and in the write-back the child rotation can come out negated (`crates/gwen-core/src/physics2d/pose.rs#follow`). Keep the scale of the parents of a body uniform and positive. A body on a root entity is not affected. In the write-back, a parent whose matrix has no inverse (scale 0) leaves the local pose of the child as it was.

## Events

### physics2d:body-disabled

The plugin emits this hook after a step that disabled a body. The payload is `{ entity, reason }`. `reason` is `non-finite`, `out-of-bounds`, or `velocity`. The body stays registered. A query or `getPosition` still answers. A dynamic body and a body Rapier quarantines are both included (`record_rapier_quarantine` in `crates/gwen-core/src/physics2d/world.rs`).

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

`non-finite` means a dynamic translation or linear velocity is not finite, or Rapier quarantined the body, including a kinematic target that is not finite. `out-of-bounds` means a dynamic position sits outside ±1e7. `velocity` means a dynamic position after the clamp would pass ±1e7.

The default cap of 20000 world units per second (400 × `pixelsPerMeter`) slows a faster dynamic body. A step delta above 1 s is refused with `PHYSICS2D:INVALID_STEP_DELTA`.

### onContact(handler)

**Signature:**
```ts check
import type { EntityId } from "@gwenjs/core";
import { onContact } from "@gwenjs/physics2d";
import type { Contact2D } from "@gwenjs/physics2d";

const sig: (handler: (other: EntityId, contact: Contact2D) => void) => void = onContact;
void sig;
```

**Description.** `handler(other, contact)` runs when a solid contact of the actor starts, once per collider pair, whichever side the actor is on. Call it in an actor. Anywhere else it throws `CORE:OUTSIDE_ACTOR_CONTEXT`: a system or a scene uses `onAnyContact((a, b, contact) => {})`.

- `contact` is one reused object: `self` and `otherCollider` (collider ids), `otherGroup` (the group `otherCollider` has now, `undefined` with none), then `normalX` and `normalY`, the unit normal toward the actor. On a floor `normalY` is below 0, as y goes down. Read it during the call: a dev build throws `PHYSICS:CONTACT_EXPIRED` later.
- An end does not call it: use `onContactEnd((other) => {})`. A sensor pair calls neither: use `onEnter` and `onExit` of the collider handle.
- A tilemap chunk has no entity: `onContact` does not run for it, `touching` counts it.
- A released actor hears nothing until its next life.

`physics:collision` and `getCollisionContacts()` give each start and end as a `CollisionContact`.

`coalesceEvents` is on by default. In one physics step, the events of one pair of colliders are merged: the first one is kept, and the last one when it is of the other kind. So `end, start, end` gives `end`. `onContact` runs at the starts that are left, and `onContactEnd` at the ends. `coalesceEvents: false` gives each crossing.

With `coalesceEvents: false`, a very fast body that crosses a sensor can start or end the same pair more than once in one step. `dedupeContactsByPair`, from `@gwenjs/physics2d/helpers/contact`, keeps the first event of each kind: `end, start, end` gives `end, start`. This 2D helper compares collider ids only, so two pairs of bodies with the same ids count as one pair. Use it to react once per pair, never to know whether two bodies still touch. Only the last event of that pair in the full list (`getCollisionContacts()`) tells that. Each contact of that list holds `entityA` and `entityB`: there, a pair is both entities and both collider ids.

**Parameters:**
| Param | Type | Description |
|---|---|---|
| handler | `(other: EntityId, contact: Contact2D) => void` | Called with the other entity and the contact seen from the actor. |

**Returns:** `void`

**Example:**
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

`CollisionContact` comes from `@gwenjs/physics-core`. Fields: `entityA`, `entityB`, optional `aColliderId` and `bColliderId`, and `started`.

## Physics Service

### usePhysics2D()

**Signature:**
```ts check
import { usePhysics2D } from "@gwenjs/physics2d";
import type { Physics2DAPI } from "@gwenjs/physics2d";

const sig: () => Physics2DAPI = usePhysics2D;
void sig;
```

**Description.** Returns the physics service for querying and manipulating bodies.

**Returns:** `Physics2DAPI` — physics runtime API.

**Example:**
```ts check
import type { EntityId } from "@gwenjs/core";
import { usePhysics2D } from "@gwenjs/physics2d";

export function push(entityId: EntityId): void {
  const physics = usePhysics2D();
  physics.applyImpulse(entityId, 10, 0);
}
```

### Physics2DAPI

**Members:**

| Member | Signature | Description |
|---|---|---|
| `pixelsPerMeter` | `readonly number` | World units in one metre of this world. See [World units](#world-units) |
| `isDebugEnabled` | `() => boolean` | Whether the `debug` option of the plugin is on |
| `applyImpulse` | `(entityId: EntityId, x: number, y: number) => void` | Apply an instantaneous linear impulse. Throws `PHYSICS2D:BODY_NOT_FOUND` when a live entity has no body |
| `setLinearVelocity` | `(entityId: EntityId, vx: number, vy: number) => void` | Override linear velocity (world units per second). Throws `PHYSICS2D:BODY_NOT_FOUND` when a live entity has no body |
| `setLinearDamping` | `(entityId: EntityId, damping: number) => void` | Update linear damping coefficient at runtime (≥ 0). Throws `PHYSICS2D:BODY_NOT_FOUND` when a live entity has no body |
| `getLinearVelocity` | `(entityId: EntityId, out?: Physics2DVelocity) => Physics2DVelocity \| null` | Read current linear velocity. With `out`, fills and returns it: no allocation. Without it, returns a new object. `null` without a body, `out` unchanged |
| `addRigidBody` | `(entityId: EntityId, type: BodyKind, x: number, y: number, opts?) => number`, or `(entityId: EntityId, type: BodyKind, x?: undefined, y?: undefined, opts?) => number` with no `x`, `y` | Add a body. With `x` and `y` it starts there. Without them it starts at the pose of the transform |
| `addBoxCollider` | `(entityId: EntityId, hw: number, hh: number, opts?) => void` | Add a box collider of half-sizes `hw` and `hh` to the body of an entity. `opts.group` is a group of `defineCollisions`. Throws `PHYSICS2D:BODY_NOT_FOUND` when a live entity has no body. `opts.oneWay` makes a one-way platform |
| `addBallCollider` | `(entityId: EntityId, radius: number, opts?) => void` | Add a circle collider to the body of an entity. `opts.group` is a group of `defineCollisions`. Throws `PHYSICS2D:BODY_NOT_FOUND` when a live entity has no body |
| `removeBody` | `(entityId: EntityId) => void` | Remove the body of an entity. Nothing happens when the entity owns no body |
| `hasBody` | `(entityId: EntityId) => boolean` | `true` when the entity owns a body in this world. `false` for a live entity with no body and for a dead entity, with no throw. Use it to avoid `PHYSICS2D:BODY_NOT_FOUND` |
| `getBodyKind` | `(entityId: EntityId) => BodyKind \| undefined` | The kind of the body the entity owns: `"fixed"`, `"dynamic"` or `"kinematic"`. `undefined` for a live entity with no body. Throws `PHYSICS2D:STALE_ENTITY` for a dead entity |
| `setKinematicPosition` | `(entityId: EntityId, x: number, y: number) => void` | Aim a kinematic body at a position with angle 0. The body reaches it at the next step. Use `setKinematicPositionWithAngle` to choose the angle. Throws `PHYSICS2D:BODY_NOT_FOUND` when a live entity has no body. Throws `PHYSICS2D:BODY_NOT_KINEMATIC` when the body is fixed or dynamic |
| `setKinematicPositionWithAngle` | `(entityId: EntityId, x: number, y: number, angle: number) => void` | Aim a kinematic body at a position and an angle in radians. Throws `PHYSICS2D:BODY_NOT_FOUND` when a live entity has no body. Throws `PHYSICS2D:BODY_NOT_KINEMATIC` when the body is fixed or dynamic |
| `teleportBody` | `(entityId: EntityId, x: number, y: number) => void` | Move a body at once. See [teleport](#teleport) |
| `bulkStepKinematics` | `(slots: Uint32Array, vx: Float32Array, vy: Float32Array, dt: number) => number` | Aim many kinematic bodies, given by entity slot index, at their position plus velocity times `dt`, in one call. They reach it at the next step. Keeps each angle. Skips a slot with no body and a body that is not kinematic. Returns the number of kinematic bodies aimed |
| `getPosition` | `(entityId: EntityId, out?: Physics2DPose) => Physics2DPose \| null` | Read body position and angle. With `out`, fills and returns it: no allocation. Without it, returns a new object. `null` without a body, `out` unchanged |
| `getCollisionEventsBatch` | `(opts?) => CollisionEventsBatch` | Pull all collision events for this frame |
| `getCollisionContacts` | `(opts?) => ReadonlyArray<ResolvedCollisionContact>` | Read active contact pairs |
| `getSensorState` | `(entityId: EntityId, sensorId: number) => SensorState` | Read sensor overlap state |
| `updateSensorState` | `(entityId: EntityId, sensorId: number, started: boolean) => void` | Count one overlap start (`started: true`) or end (`false`) for a sensor, on the state `getSensorState` reads. It emits no sensor callback and no hook |
| `queryRadius` | `(x, y, radius, opts?) => EntityId[]` | Return all entities whose colliders intersect a circle |
| `queryRect` | `(x, y, hw, hh, opts?) => EntityId[]` | Return all entities whose colliders intersect an AABB |
| `pointQuery` | `(x, y, opts?) => EntityId[]` | Return all entities whose colliders contain a point |
| `findPath` | `(from: { x: number; y: number }, to: { x: number; y: number }, opts?: FindPathOptions) => Array<{ x: number; y: number }>` | Find a 4-connected grid path in world units. See [findPath](#find-path) |
| `loadTilemapPhysicsChunk` | `(chunk: TilemapPhysicsChunk, x: number, y: number, opts?) => void` | Load a baked tilemap chunk at the offset `x`, `y`. `opts.group` is the group of each collider with none of its own. A chunk is known by its `key` alone: with the same `key` and `checksum` it is kept, with another `checksum` it is replaced. Two maps with no `name` share their keys and take the place of each other: give each a `name`. A dev build logs [`PHYSICS2D:TILEMAP_KEY_SHARED`](/api/errors#physics2d-tilemap-key-shared) once per world for a loaded key at another `x` or `y`. Two maps with no `name` at the same place give no warning: it is the same call as a replacement |
| `unloadTilemapPhysicsChunk` | `(key: string) => void` | Unload the chunk loaded under `key`. An unknown key does nothing |
| `patchTilemapPhysicsChunk` | `(chunk: TilemapPhysicsChunk, x: number, y: number, opts?) => void` | Unload the chunk with the same `key`, then load `chunk` with `opts`, its `group` included. Not to be confused with the `patchTilemapPhysicsChunk(opts)` function of Tilemap Support, which only bakes a chunk |

:::tip
Most body manipulation (forces, velocities, impulses) is done through the handle returned by `useDynamicBody()` — not through `usePhysics2D()` directly. The service API is primarily used for collision event polling and spatial queries.
:::

**Example:**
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

### Spatial queries

`queryRadius`, `queryRect`, and `pointQuery` return all entities overlapping the given shape. All three accept an optional `QueryFilter` to restrict results by collision group.

`queryRadius`, `queryRect` and `pointQuery` take `groups`: a `PhysicsGroup` of `defineCollisions` or a list of them. `[]` is none. A collider with no `group` is in every group: a query that names a group sees it. No query takes `layer` or `mask`: each is a type error. A query takes the groups of any table.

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

The closest hit of one ray. Call it when you need an answer now. It is a function, not a method of the service: a game that casts no ray does not ship it.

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

| Option | Type | Default | Description |
|---|---|---|---|
| `origin` | `Vec2` | required | Start of the ray, in world units. |
| `direction` | `Vec2` | required | Direction of the ray. It does not have to be a unit vector. |
| `maxDist` | `number` | `100 * pixelsPerMeter` | Longest distance, in world units. |
| `groups` | `PhysicsGroup` or a list of them | every collider | The groups the ray sees. |
| `ignore` | `EntityId` | none | An entity whose body the ray passes through. A dead entity, or one with no body, skips nothing. |
| `solid` | `boolean` | `true` | `true`: a ray that starts inside a shape hits it at distance 0. `false`: it hits the far side. |

**Answer:**

| Field | Type | Description |
|---|---|---|
| `hit` | `boolean` | `true` when the ray hit a collider. |
| `entity` | `EntityId \| undefined` | The entity hit. `undefined` on a miss, on a tilemap chunk, which is no entity, and on a body added since the last step. |
| `colliderId` | `number \| undefined` | The `colliderId` of the collider hit, `undefined` when it has none. |
| `distance` | `number` | Distance from the origin, in world units. |
| `normal` | `Vec2` | Outward normal of the surface hit. |
| `point` | `Vec2` | The point hit, in world units. |

- A miss gives `hit: false`, both ids `undefined`, a distance of 0 and vectors of 0. It is never `null` and never an error.
- A sensor is hit like any collider. Leave sensors out with `groups`.
- The ray sees the world of the last physics step.
- A ray that starts inside a solid shape hits at distance 0, with a normal of `(0, 0)`.
- With `out`, the call fills and returns that object, `normal` and `point` included, and makes no new one.
- A bad origin, direction or `maxDist` throws [`PHYSICS2D:INVALID_QUERY`](/api/errors#physics2d-invalid-query).

### castShape(physics, options, out?) {#cast-shape}

The closest hit of a shape that moves along a direction: it finds what a ray passes beside. Like `castRay`, it is a function, and the answer and `out` are the same.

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

It takes the options of `castRay` but `solid`, plus:

| Option | Type | Default | Description |
|---|---|---|---|
| `shape` | `QueryShape` | required | `{ type: "box", w, h }`, `{ type: "sphere", radius }` or `{ type: "capsule", radius, height }`, in world units. `height` is the total height: under `2 * radius` the shape is a ball. |
| `angle` | `number` | `0` | Turn of the shape, in radians. |

- A shape that overlaps or touches a collider at the start hits it at distance 0, whatever the direction, with a normal of `(0, 0)` and `origin` as point.
- `distance` is how far `origin` moves. `point` and `normal` are on the collider hit.
- The answer names one collider. [`useOverlap`](#use-overlap) lists all that a shape overlaps or touches.
- A negative size, or one that is not a number, throws [`PHYSICS2D:INVALID_COLLIDER`](/api/errors#physics2d-invalid-collider). A bad origin, angle, direction or `maxDist` throws [`PHYSICS2D:INVALID_QUERY`](/api/errors#physics2d-invalid-query).

### useRaycast(options) {#use-raycast}

A ray cast after each physics step, so `onUpdate` reads the answer of its own frame. It takes the options of `castRay`, with `origin` as a function that defaults to the world origin. It returns a read-only handle with the fields of the answer above, and `dispose()`.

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

- `groups`, `maxDist` and `solid` are read at the call. `origin`, `direction` and `ignore` are read at each cast.
- A sensor is hit like any collider. Leave sensors out with `groups`. A frame with no step (`dt` 0, a held simulation) casts nothing and keeps the last answer. The `normal` and `point` vectors are reused: they are the same objects at each step. Copy a value you keep.
- The ray stops when its scope ends (actor, system, plugin), when the physics plugin is unused, at `dispose()` or when the engine stops. The handle then reads a miss. Inside `engine.run()` there is no scope: call `dispose()`. A released pooled actor reads a miss until its next life casts.
- A cast that fails during a frame is reported on `engine:error`, and the handle reads a miss. A bad origin or direction gives [`PHYSICS2D:INVALID_QUERY`](/api/errors#physics2d-invalid-query).

### useShapeCast(options) {#use-shape-cast}

A shape cast after each physics step: `useRaycast` for a shape. It takes the options of `castShape`, with `origin` and `angle` as functions that default to the world origin and 0. It returns a read-only handle with the fields of the answer above, and `dispose()`.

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

- `groups` and `maxDist` are read at the call. `shape`, `origin`, `angle`, `direction` and `ignore` are read at each cast.
- It casts, keeps its answer and stops as [`useRaycast`](#use-raycast) does.
- A cast that fails during a frame is reported on `engine:error`, and the handle reads a miss. A bad size gives [`PHYSICS2D:INVALID_COLLIDER`](/api/errors#physics2d-invalid-collider), a bad origin, angle or direction [`PHYSICS2D:INVALID_QUERY`](/api/errors#physics2d-invalid-query).

### useOverlap(options) {#use-overlap}

The entities that a shape overlaps or touches, listed after each physics step, so `onUpdate` reads the list of its own frame. It returns a read-only handle with `count`, `entities` and `dispose()`.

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

| Option | Type | Default | Description |
|---|---|---|---|
| `shape` | `QueryShape` | required | As for [`castShape`](#cast-shape). |
| `origin` | `() => Vec2` | required | Centre of the shape, in world units. |
| `angle` | `() => number` | 0 | Turn of the shape, in radians. |
| `groups` | `PhysicsGroup` or a list of them | every collider | The groups the overlap sees. |
| `ignore` | `EntityId` | none | An entity that is not listed, the actor itself for example. A dead entity, or one with no body, skips nothing. |
| `maxResults` | `number` | 16 | Most entities listed, a whole number from 0. More than 16 is 16. |

- `entities` is one array, written again at each step, and `count` is its length. Read it through the handle, and copy the ids you keep. An entity is there once, a tilemap chunk never. A sensor is listed like any collider. A body added since the last step is not listed, and takes no place of `maxResults`.
- Which entities are kept when there are more than `maxResults`, and their order, are not specified.
- `groups` and `maxResults` are read at the call. `shape`, `origin`, `angle` and `ignore` are read at each step.
- It runs, keeps its list and stops as [`useRaycast`](#use-raycast) does: once stopped, the list is empty.
- A query that fails during a frame is reported on `engine:error`, and the list is empty. A bad size gives [`PHYSICS2D:INVALID_COLLIDER`](/api/errors#physics2d-invalid-collider), a bad origin or angle [`PHYSICS2D:INVALID_QUERY`](/api/errors#physics2d-invalid-query).

### findPath(from, to, opts?) {#find-path}

**Signature:**
```ts check
import { usePhysics2D } from "@gwenjs/physics2d";

type Point = { x: number; y: number };

const physics = usePhysics2D();
const sig: (from: Point, to: Point, opts?: { cellSize?: number }) => Point[] = physics.findPath;
void sig;
```

**Description.** `findPath` returns a 4-connected path on a grid. `from`, `to` and every returned point are world units, so a point can be drawn or followed as it is. The grid is made of square cells `cellSize` world units wide, anchored at the origin. A point goes to the cell `round(coord / cellSize)` (ties away from zero), and each returned point is `cell * cellSize`. `cellSize` defaults to `pixelsPerMeter`: at the default 50, a line of 250 world units is six points, 50 apart.

- The bounds are counted in cells, not in world units: at most 255 cells of Manhattan distance (256 points) and at most 16777215 cells for a coordinate. A smaller `cellSize` reaches fewer world units.
- A grid whose tiles span `[0, cellSize)` is shifted by half a cell: subtract half a cell from `from` and `to`, and add half a cell to each returned point.
- `cellSize` is read as an `f32`. A value that is not finite, not above 0, or that rounds to 0 or to infinity as an `f32`, throws [`PHYSICS2D:INVALID_PATH_REQUEST`](/api/errors#physics2d-invalid-path-request), like a coordinate that is not finite or is out of bounds. The world keeps working after a refusal.

**Example:**
```ts check
import { usePhysics2D } from "@gwenjs/physics2d";

const physics = usePhysics2D();

// Default cell: pixelsPerMeter. At 50, the points are 0, 50, 100, 150, 200 and 250.
const line = physics.findPath({ x: 0, y: 0 }, { x: 250, y: 0 });

// A grid of 32 world units: every point is a multiple of 32.
const fine = physics.findPath({ x: 0, y: 0 }, { x: 96, y: 64 }, { cellSize: 32 });
```

### setLinearDamping

Adjust linear damping on a live dynamic body without removing and re-adding it. Useful for ice/water surface transitions. It throws `PHYSICS2D:BODY_NOT_FOUND` when a live entity has no body.

```ts check
import type { EntityId } from "@gwenjs/core";
import { usePhysics2D } from "@gwenjs/physics2d";

export function setSurface(entityId: EntityId, inWater: boolean): void {
  const physics = usePhysics2D();
  physics.setLinearDamping(entityId, inWater ? 4.0 : 0.0);
}
```

### One-way platforms

`oneWay` is a field of `ColliderOptions`. `addBoxCollider` reads it and passes it to the box collider. `useBoxCollider` accepts it too. A one-way platform holds bodies on its upper side only, the side against gravity. A turned platform turns that side. The angle of the other body does not matter.

```ts check
import type { EntityId } from "@gwenjs/core";
import { usePhysics2D } from "@gwenjs/physics2d";

export function addPlatform(entityId: EntityId): void {
  const physics = usePhysics2D();
  physics.addBoxCollider(entityId, 2, 0.1, { oneWay: true });
}
```

## Systems

### createPhysicsKinematicSyncSystem(options)

**Signature:**
```ts check
import type { GwenPlugin } from "@gwenjs/core";
import type { PhysicsKinematicSyncSystemOptions } from "@gwenjs/physics2d";

declare function createPhysicsKinematicSyncSystem(
  options?: PhysicsKinematicSyncSystemOptions,
): GwenPlugin;
```

**Description.** Returns the plugin object from `definePlugin`. Each frame it copies the ECS position into the kinematic body. It skips an entity that has no body. It also skips a body that is not kinematic (fixed or dynamic). It reads the `x` and `y` columns of the position component, so it allocates nothing per body in a frame where no body was spawned or despawned. A component whose `x` or `y` is not an `f32`, `f64`, `i32` or `u32` field (a string, a 64-bit integer, a bool or a vector) moves no body. `positionComponent` is required at runtime. Without it the call throws `Physics2DErrorCodes.POSITION_COMPONENT_REQUIRED`. The parameter is typed optional. It writes the `Position` value as it is, in world units. `pixelsPerMeter` is no longer an option: set it on `Physics2DPlugin`.

`Physics2DPlugin` must be installed first. Otherwise `engine.use` rejects `CORE:PLUGIN_DEPENDENCY_MISSING`.

**Returns:** `GwenPlugin`

**Example:**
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

**Signature:**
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

**Description.** Not a system definition. It reads the foot sensor through `physics.getSensorState`. `sensorId` is required: pass the `colliderId` of the foot sensor box. There is no `groundLayer` and no `raycastDistance`.

**Returns:** `{ isGrounded, getSensorState }`

**Example:**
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

## Tilemap Support

### buildTilemapPhysicsChunks(opts)

**Signature:**
```ts check
import type {
  BuildTilemapPhysicsChunksInput,
  TilemapPhysicsChunkMap,
} from "@gwenjs/physics2d/tilemap";

declare function buildTilemapPhysicsChunks(
  input: BuildTilemapPhysicsChunksInput,
): TilemapPhysicsChunkMap;
```

**Description.** Bakes a tile grid into physics chunks. Fields: `tiles`, `mapWidthTiles`, `mapHeightTiles`, optional `chunkSizeTiles`, `tileSizePx`, `isSolidTile`, and `name`. It does not take `tilemap`, `tileSize`, or `solidTiles`.

The `key` of a chunk is `"<chunkX>:<chunkY>"`, such as `"0:0"`. With a `name` it is `"<name>/0:0"`, and the map carries the `name`. An empty `name` is no name. Two maps with no `name`, loaded by hand, take the place of each other: give each a `name`.

**Returns:** `TilemapPhysicsChunkMap`

### patchTilemapPhysicsChunk(opts)

**Signature:**
```ts check
import type {
  PatchTilemapPhysicsChunkInput,
  TilemapPhysicsChunkMap,
} from "@gwenjs/physics2d/tilemap";

declare function patchTilemapPhysicsChunk(
  input: PatchTilemapPhysicsChunkInput,
): TilemapPhysicsChunkMap;
```

**Description.** Rebuilds one chunk. Fields: `source` (`BuildTilemapPhysicsChunksInput`), `chunkX`, `chunkY`, and `previous` (`TilemapPhysicsChunkMap`). The chunk takes the `name` of `previous`, not the one of `source`, so its `key` stays the one of its neighbours.

**Returns:** `TilemapPhysicsChunkMap`

## Vite Integration

`physics2dVitePlugin` is removed. The `@gwenjs/physics2d` module adds its own Vite plugin. A manual Vite config needs the physics module and `gwen()` from `@gwenjs/vite`.

## Rapier 0.36

Rapier clamps linear speed after each solver substep. The default cap is 400 × `pixelsPerMeter` world units per second (20000 at 50). `maxLinearVelocity` sets GWEN's cap and that Rapier cap (`set_max_linear_velocity` in `crates/gwen-core/src/physics2d/world.rs` and `crates/gwen-core/src/physics3d/world.rs`). A new 2D world starts at 400 times its length unit, a 3D world at 400 (`DEFAULT_MAX_LINEAR_VELOCITY` in `crates/gwen-core/src/physics2d/world.rs` and `crates/gwen-core/src/physics3d/world.rs`). A value that is not finite, or that is zero or negative, is refused and both caps stay.

A body falls asleep after half a second below the sleep threshold (`default_time_until_sleep` in `rapier3d-0.36.1/src/dynamics/rigid_body_components.rs`, test `a_resting_box_sleeps_after_half_a_second` in `crates/gwen-core/tests/physics3d_rapier_036.rs`). An island sleeps once every body in it is eligible (test `an_island_sleeps_only_when_every_body_is_eligible` in `crates/gwen-core/tests/physics3d_rapier_036.rs`).

With one CCD substep, a fast dynamic box does not pass through a thin fixed wall even when its own CCD flag is off (test `low_preset_does_not_tunnel_a_fast_box` in `crates/gwen-core/tests/physics2d_rapier_036.rs`). The Low preset keeps that one substep (`solver_config` in `crates/gwen-core/src/physics_common/quality.rs`). Zero substeps turns this CCD off, and the same box passes the wall (test `ccd_off_with_zero_substeps_tunnels` in `crates/gwen-core/src/physics2d/world.rs`).

Extra solver iterations add substeps for the whole island that contains the body. In 2D, `additionalSolverIterations` is stored at 16 or below (`additionalSolverIterations` in `packages/physics2d/src/types/api.ts`, `MAX_BODY_ADDITIONAL_SOLVER_ITERATIONS` in `crates/gwen-core/src/physics2d/world.rs`). In 3D, `set_body_solver_iterations` uses the same cap of 0–16 (`MAX_BODY_ADDITIONAL_SOLVER_ITERATIONS` and `set_body_solver_iterations` in `crates/gwen-core/src/physics3d/world.rs`). 0 adds no extra substeps. 17 and above are stored as 16. The physics3d plugin invokes `physics3d_set_body_solver_iterations` only when the mapped count is above 0 (`QUALITY_ITER_MAP` in `packages/physics3d/src/plugin/body-management.ts`).

## Type Definitions

### BoxColliderOptions

`BoxColliderOptions<"2d">` is `w`, `h`, `offsetX?`, `offsetY?`, `sensor?`, `friction?`, `restitution?`, `oneWay?`, `group?`. There is no `width` field. `d`, `isSensor` and `material` exist only on the 3D form.

### SphereColliderOptions

`SphereColliderOptions<"2d">` is the same filter plus `radius`, `offsetX?` and `offsetY?`.

### CapsuleColliderOptions

`CapsuleColliderOptions<"2d">` is the same filter plus `radius`, `height`, `offsetX?` and `offsetY?`.

### DynamicBodyOptions<"2d">

Fields: `mass?`, `linearDamping?`, `angularDamping?`, `fixedRotation?`, `gravityScale?`.

### KinematicBodyOptions<"2d">

Use `KinematicBodyOptions<"2d">`. Fields: `initialPosition?` (`Vec2`), `initialRotation?` (radians), `fixedRotation?`. The type is declared once, in `@gwenjs/physics-core`.

### StaticBodyOptions<"2d">

No field: put a `group` on each collider. A sensor is `sensor: true` on the shape.

### ColliderOptions

The options of `addBoxCollider` and `addBallCollider`: `restitution?`, `friction?`, `isSensor?`, `density?`, `group?`, `colliderId?`, `offsetX?`, `offsetY?` and `oneWay?`. A sensor of the service or of a prefab with no `density` weighs nothing beside a shape that weighs.

### QueryFilter

Optional filter accepted by `queryRadius`, `queryRect`, and `pointQuery`. Its one field is `groups`.

```ts check
import type { Physics2DAPI } from "@gwenjs/physics2d";

export type QueryFilter = NonNullable<Parameters<Physics2DAPI["queryRadius"]>[3]>;
```

When `groups` is omitted, the query sees every collider.
