---
title: Physics 3D Composables
description: Composable-first API for 3D rigid body physics in GWEN using Rapier3D.
---

# Physics 3D Composables

**Package:** `@gwenjs/physics3d`

Physics 3D composables add rigid body dynamics and collision to actors in three-dimensional space. Like 2D, they're called inside `defineActor()` and work with the scene graph. 3D physics includes advanced features like raycasts, shape casts, and mesh colliders for complex environments.

```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { useCapsuleCollider, useDynamicBody } from "@gwenjs/physics3d";
import type { CapsuleColliderHandle, DynamicBodyHandle } from "@gwenjs/physics3d";

const Position = defineComponent({
  name: "DocsPhysics3dComposablePos",
  schema: { x: Types.f32, y: Types.f32, z: Types.f32 },
  defaults: { x: 0, y: 0, z: 0 },
});

const HeroPrefab = definePrefab([{ def: Position, defaults: { x: 0, y: 0, z: 0 } }]);

export const HeroActor = defineActor(HeroPrefab, () => {
  const body: DynamicBodyHandle = useDynamicBody({ mass: 1, fixedRotation: true });
  const capsule: CapsuleColliderHandle = useCapsuleCollider({ radius: 0.4, height: 1.2 });
  void body;
  void capsule;
});
```

## The Basics

Declare 3D physics inside `defineActor()` — once per actor type:

```ts
import { defineActor, definePrefab } from '@gwenjs/core/actor'
import { onUpdate } from '@gwenjs/core/system'
import { onContact, useDynamicBody, useSphereCollider } from '@gwenjs/physics3d'

const BallPrefab = definePrefab([{ def: Position, defaults: { x: 0, y: 0, z: 0 } }])

export const BallActor = defineActor(BallPrefab, () => {
  const body = useDynamicBody({ mass: 2, ccdEnabled: true })
  useSphereCollider({ radius: 0.5 })

  onContact((other) => {
    console.log('Contact', other)
  })

  onUpdate(() => {
    // Update ball logic each frame
  })
})
```

The plugin automatically:
- Registers the body with the 3D physics simulation
- Syncs collider shapes and transforms
- Dispatches collision events
- Cleans up when the actor is despawned

`maxLinearVelocity` (default `400` m/s) sets GWEN's scale cap and Rapier's per-substep cap. A faster dynamic body is scaled and stays enabled. After a step that disables a body, the plugin emits `physics3d:body-disabled` with `{ entity, reason }`. That includes a dynamic body past the world and a body Rapier quarantines (`record_rapier_quarantine` in `crates/gwen-core/src/physics3d/world.rs`). `reason` is `non-finite`, `out-of-bounds`, or `velocity`. A step delta above 1 s is refused with `PHYSICS3D:INVALID_STEP_DELTA`. A query coordinate outside ±1e7 is refused with `PHYSICS3D:INVALID_QUERY`.

## Rapier 0.36

Rapier clamps linear speed after each solver substep. The default cap is 400 m/s. `maxLinearVelocity` sets GWEN's cap and that Rapier cap (`set_max_linear_velocity` in `crates/gwen-core/src/physics2d/world.rs` and `crates/gwen-core/src/physics3d/world.rs`). A new 2D world starts at 400 times its length unit (20000 at the default 50), a new 3D world at 400 (`DEFAULT_MAX_LINEAR_VELOCITY` in `crates/gwen-core/src/physics2d/world.rs` and `crates/gwen-core/src/physics3d/world.rs`). A value that is not finite, or that is zero or negative, is refused and both caps stay.

A body falls asleep after half a second below the sleep threshold (`default_time_until_sleep` in `rapier3d-0.36.1/src/dynamics/rigid_body_components.rs`, test `a_resting_box_sleeps_after_half_a_second` in `crates/gwen-core/tests/physics3d_rapier_036.rs`). An island sleeps once every body in it is eligible (test `an_island_sleeps_only_when_every_body_is_eligible` in `crates/gwen-core/tests/physics3d_rapier_036.rs`).

With one CCD substep, a fast dynamic box does not pass through a thin fixed wall even when its own CCD flag is off (test `low_preset_does_not_tunnel_a_fast_box` in `crates/gwen-core/tests/physics2d_rapier_036.rs`). The Low preset keeps that one substep (`solver_config` in `crates/gwen-core/src/physics_common/quality.rs`). Zero substeps turns this CCD off, and the same box passes the wall (test `ccd_off_with_zero_substeps_tunnels` in `crates/gwen-core/src/physics2d/world.rs`).

Extra solver iterations add substeps for the whole island that contains the body. In 2D, `additionalSolverIterations` is stored at 16 or below (`additionalSolverIterations` in `packages/physics2d/src/types/api.ts`, `MAX_BODY_ADDITIONAL_SOLVER_ITERATIONS` in `crates/gwen-core/src/physics2d/world.rs`). In 3D, `set_body_solver_iterations` uses the same cap of 0–16 (`MAX_BODY_ADDITIONAL_SOLVER_ITERATIONS` and `set_body_solver_iterations` in `crates/gwen-core/src/physics3d/world.rs`). 0 adds no extra substeps. 17 and above are stored as 16. The physics3d plugin invokes `physics3d_set_body_solver_iterations` only when the mapped count is above 0 (`QUALITY_ITER_MAP` in `packages/physics3d/src/plugin/body-management.ts`).

## Bodies

Each actor needs exactly one body composable:

| Composable | Use case |
|---|---|
| `useDynamicBody(opts?)` | Fully simulated: gravity, forces, collisions. Characters, vehicles, interactive objects. |
| `useKinematicBody(opts?)` | Manually driven: moves on command, doesn't respond to forces. Elevators, sliding doors, moving platforms. |
| `useStaticBody()` | Never moves: terrain, walls, immovable structures. |

A second body composable throws `PHYSICS3D:BODY_ALREADY_EXISTS`. The body is built when the factory ends, or at a first use of it. A pool reuse keeps the same 3D body: joints, character controller and shapes added by the service stay. 2D builds a new one: what the service added is gone.

`mass` is the total mass of a dynamic body, 1 kg with none, whatever shapes it holds: the `density` of a shape has no effect on it. Before, each shape added its density x volume: to keep that weight, give `mass` = old mass (1 with none) + density x volume of each shape. A body made by `physics.createBody` still adds them.

A sensor of an actor changes nothing to how its body moves: no weight, no centre, no turn. Only sensors count: a body with no other shape keeps their weight. A sensor from the service does the same. To give it a weight on a body of `physics.createBody`, set `density` on a box, sphere, capsule, convex or compound sensor, a number in kg/m³. For a zone of an actor with a `density`, see [Give a zone a weight](#zone-weight).

A body starts at the pose of the actor's 3D node, or at its `initialPosition` and `initialRotation` when you give them. A pool acquire puts it at the node pose again, and a reused `dynamic` or `kinematic` body starts still.

After each step, a `dynamic` and a `kinematic` body write the position and the rotation of the actor's 3D node, so the actor is drawn where its body is. Under a parent, the node gets the local pose that puts it there; a parent with a scale of 0 on an axis leaves the node as it is. A static body writes nothing. To move an actor, move its body: a node written by hand under a `kinematic` body is overwritten at the next step, which it was not before. `disable()` then `enable()` puts a `dynamic` body back at the node, not at its `initialPosition`; a static and a `kinematic` body keep their start pose.

`moveTo` of a kinematic body takes world numbers, under a parent too.

```ts
// Falling crate in 3D
const CrateActor = defineActor(CratePrefab, () => {
  useDynamicBody({ mass: 10, linearDamping: 0.2 })
  useBoxCollider({ w: 1, h: 1, d: 1 })
})

// Elevator moving on a track
const ElevatorActor = defineActor(ElevatorPrefab, () => {
  const body = useKinematicBody()
  useBoxCollider({ w: 4, h: 0.5, d: 4 })

  let elapsed = 0
  onUpdate((dt) => {
    elapsed += dt
    const y = Math.sin(elapsed) * 5
    body.moveTo(0, y, 0)
  })
})

// Terrain (terrain can use mesh colliders for efficiency)
const TerrainActor = defineActor(TerrainPrefab, () => {
  useStaticBody()
  useMeshCollider({ vertices: terrainVerts, indices: terrainIndices })
})
```

## Colliders

A box, a sphere, a capsule, a mesh, a convex and a compound go on the one body of the actor, in any order with the body composable, several shapes on one body. Alone, a shape makes a static body at the actor's node. A heightfield does the same. A compound is a short form of several shape calls, in the order of its list; an empty list adds nothing. The `colliderId` of a shape is its index in the actor.

`useMeshCollider` takes `sensor` (was `isSensor`) and no `oneWay`. The mesh is built after the factory, so `status` is `'loading'` there. `ready` settles once: it resolves when the mesh is first in the world, after the build of the body for a small mesh, after the load for a baked file or a mesh of 500 triangles or more. It rejects when the mesh or a material set during the load is refused, when the load fails, when the actor ends first, or when the engine ends during a load. It stays pending after `remove()` or `abort()`, and when the engine ends while the body is off.

Add collision shapes with collider composables. An actor can have multiple colliders:

| Composable | Shape | Best For |
|---|---|---|
| `useBoxCollider(opts)` | Axis-aligned box | Crates, buildings, simple structures |
| `useSphereCollider(opts)` | Sphere | Balls, explosions, round objects |
| `useCapsuleCollider(opts)` | Capsule (rounded cylinder) | Characters, smooth movement |
| `useConvexCollider(opts)` | Convex hull of vertices | Irregular shapes (rocks, asteroids) |
| `useCompoundCollider(opts)` | Multiple shapes combined | Complex objects (robots, vehicles) |
| `useMeshCollider(opts)` | Triangle mesh (concave) | Terrain, environment (static bodies only) |
| `useHeightfieldCollider(opts)` | Height grid | Terrain from heightmaps |

```ts
// Character with capsule
const CharacterActor = defineActor(CharacterPrefab, () => {
  useDynamicBody({ mass: 1 })
  useCapsuleCollider({ radius: 0.4, height: 1.8 })
})

// Asteroid with convex hull
const AsteroidActor = defineActor(AsteroidPrefab, () => {
  useDynamicBody({ mass: 5 })
  useConvexCollider({
    vertices: asteroidVertices,
  })
})

// Robot with compound collider (head + body + legs)
const RobotActor = defineActor(RobotPrefab, () => {
  useDynamicBody({ mass: 50 })
  useCompoundCollider({
    shapes: [
      { type: "box", halfX: 0.5, halfY: 1, halfZ: 0.5, offsetY: 0.5 },
      { type: "sphere", radius: 0.5, offsetY: 2 },
      { type: "capsule", radius: 0.2, halfHeight: 0.5, offsetY: -0.5 },
    ]
  })
})

// Terrain with mesh collider (BVH baked at build time: needs vite.bvhPrebake: true)
const TerrainActor = defineActor(TerrainPrefab, () => {
  useStaticBody()
  const mesh = useMeshCollider('./terrain.glb')
  mesh.ready.then(
    () => console.log('Terrain collider loaded'),
    (err) => console.error(err), // A failed load rejects with PHYSICS3D:BVH_LOAD_FAILED and sets mesh.status to 'error'
  )
})
```

### Collider Options

No collider takes a scale, neither of the actor nor of its parent, not even a mesh collider. The drawn mesh (the picture) takes it. Multiply the sizes instead. The place does follow the parent.

**`BoxColliderOptions<"3d">`, `SphereColliderOptions<"3d">` and `CapsuleColliderOptions<"3d">` accept:**
- `offsetX?: number`, `offsetY?: number`, `offsetZ?: number` — Local position offset
- `sensor?: boolean` — Events only, holds nothing (was `isSensor`)
- `oneWay?: boolean` — A one-way platform holds bodies on its upper side only, the side against gravity. A turned platform turns that side. The angle of the other body does not matter.
- `group?: PhysicsGroup` — A group from `defineCollisions`, see [Collision groups](#collision-groups).
- `material?: string` — Preset name: `default`, `ice`, `rubber`, or `metal`. An unknown name throws `PHYSICS3D:UNKNOWN_MATERIAL`. Resolved on the WASM backend only.
- `friction?: number` — Surface friction, 0 or more. An explicit number replaces the preset friction.
- `restitution?: number` — Bounciness, `0` for none, for example `0.7`. An explicit number replaces the preset restitution.

An explicit `friction` or `restitution` overrides that one field of the `material` preset, `0` included. The other field keeps the preset value. `{ material: 'rubber', friction: 0 }` slides like ice and still bounces like rubber. The `density` of a preset is not applied to them: see [Give a zone a weight](#zone-weight).

`useConvexCollider` and each shape of `useCompoundCollider` take `sensor` (was `isSensor`).

**Convex** accepts `sensor`, `group`, `material`, `friction`, and `restitution` with the same meaning. It has no position offset and no `oneWay`. The vertices are copied at the call.

**Heightfield** accepts `group`, `material`, `friction`, and `restitution` with the same meaning. It has no `sensor`, no `oneWay` and no position offset. The heights are copied at the call.

`useHeightfieldCollider` returns a `HeightfieldColliderHandle3D`: a `BodyCollider` with `update()`. `update(heights)` copies the heights, keeps `colliderId`, `enabled`, the material and the filter, and does nothing after `remove()`. With no body in the world (in the factory, or while off) the heights are not checked: the next build throws `PHYSICS3D:INVALID_SHAPE` or `INVALID_COLLIDER`. In the world, refused heights throw the same codes and the collider is out of the world until a good `update()`, or a next build with the last good heights.

```ts
// Several shapes and no body composable: one static body.
useHeightfieldCollider({ heights: new Float32Array(16), rows: 4, cols: 4, scaleX: 32, scaleZ: 32 })
useBoxCollider({ w: 1, h: 4, d: 32, offsetX: 16 })
```

**Mesh** accepts `offsetX`, `offsetY`, `offsetZ`, `sensor`, `group`, `material`, `friction`, and `restitution` with the same meaning. An explicit `friction` or `restitution` overrides that one field of the `material` preset, `0` included. The preset density is not applied to a mesh.

**Compound** accepts `group` with the same meaning, shared by every shape. It has no `material`. Each shape in `shapes` has its own offset, `sensor`, `friction`, and `restitution`. A compound with no `group` touches every group.

**Box collider:**
- `w: number` — Width (X)
- `h: number` — Height (Y)
- `d?: number` — Depth (Z). Defaults to `w`

**Sphere & Capsule:**
- `radius: number` — Radius

**Capsule:**
- `height: number` — Length of the cylinder, without the two round ends; the 2D capsule takes the total height. The stored half-height is `height / 2`.
- `axis?: 'x' | 'y' | 'z'` — Axis of the capsule. Default `'y'`.

**Convex collider:**
- `vertices: Float32Array` — Vertex positions [x, y, z, x, y, z, ...]

**Mesh collider (concave):**
- `vertices?: Float32Array` — Vertex positions
- `indices?: Uint32Array` — Triangle indices
- `__bvhUrl?: string` — URL to pre-baked BVH, set by the build from a `.glb` path (async, recommended). Do not write it by hand.
- Path form `useMeshCollider('./terrain.glb', options?)` takes the **Mesh** options listed here, without `vertices`, `indices` and `__bvhUrl`, plus `mesh?: string`, the name of the mesh to bake (omitted: the first triangle mesh of the file). It needs `vite.bvhPrebake: true`, a string literal path (or a `const` binding of one), options written as an object literal in the call, and a string literal for `mesh`. A call the build did not rewrite throws: see Mesh Colliders with BVH below.
- Handle form `useMeshCollider(handle, options?)` takes the handle `preloadMeshCollider(url)` returned and the same options without `mesh`: see Preloading Mesh Colliders below.
- `material?: string` — Preset name: `default`, `ice`, `rubber`, or `metal`. An unknown name throws `PHYSICS3D:UNKNOWN_MATERIAL`.
- `friction?: number` — Surface friction, 0 or more. An explicit number replaces the preset friction.
- `restitution?: number` — Bounciness, `0` for none, for example `0.7`. An explicit number replaces the preset restitution.

**Heightfield collider:**
- `heights: Float32Array` — Row-major flat array of `rows × cols` height values
- `rows: number` — Number of rows (Z axis), 2 or more
- `cols: number` — Number of columns (X axis), 2 or more
- `scaleX?: number` — World-space width of the heightfield in metres. Defaults to `1`
- `scaleY?: number` — World-space maximum height multiplier in metres. Defaults to `1`
- `scaleZ?: number` — World-space depth of the heightfield in metres. Defaults to `1`
- `group?: PhysicsGroup` — See [Collision groups](#collision-groups)

### Give a zone a weight {#zone-weight}

A sensor with no `density` weighs nothing: the body moves as it does without the zone. Give the sensor a `density` and it counts:

```ts check
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { useBoxCollider, useDynamicBody, useSphereCollider } from "@gwenjs/physics3d";

export const Magnet = defineActor(definePrefab([]), () => {
  useDynamicBody({ mass: 4 });
  useBoxCollider({ w: 1, h: 1 });
  useSphereCollider({ radius: 3, offsetX: 1, sensor: true, density: 0.1 });
});
```

- On an actor, a `density` above 0 only says that the zone counts, for the centre and the turn: each shape counts the same per volume. The weight stays the `mass` of the body, 1 kg with none, so `0.1` and `5` give the same. A zone at 0 changes nothing.
- The number is in kg/m³ only for the colliders of the service.
- A body with only zones with no `density` keeps their weight.
- `useBoxCollider`, `useSphereCollider`, `useCapsuleCollider`, `useConvexCollider` and each shape of `useCompoundCollider` take `density`. `useMeshCollider` and `useHeightfieldCollider` do not.
- A zone with a `density` that is NaN, infinite or negative throws `PHYSICS3D:INVALID_COLLIDER`.
- A `density` that does nothing logs `PHYSICS3D:DENSITY_IGNORED` in dev: on a solid of an actor, on a solid box, sphere, capsule or compound part of the service, on a mesh or a heightfield.

## Events

A solid kinematic body gets no event from another solid kinematic or static one; a sensor gets them.

### Contacts

In an actor, call `onContact((other, contact) => {})` at the start, and `onContactEnd((other) => {})` for the ends. `onContact` works only in an actor: elsewhere it throws `CORE:OUTSIDE_ACTOR_CONTEXT`. A system or a scene calls `onAnyContact((a, b, contact) => {})`. For zones, use `onEnter`, `onExit` and `touching`: see [Trigger zones](#trigger-zones).

`contact` holds the collider ids `self` and `otherCollider`, and a unit normal. It is reused: copy what you keep. A later read throws `PHYSICS:CONTACT_EXPIRED` in dev. The normal points toward the actor (in `onAnyContact`, toward `a`): on a floor `normalY` is above 0. `contact.otherGroup` is the group `otherCollider` has now: `contact.otherGroup === Groups.enemy` asks what was hit, see [Collision groups](#collision-groups). A sensor pair never calls `onContact`. A tilemap has no entity: `onContact` does not run for it, `touching` counts it.

Order: `physics:collision`, then `onContact` and `onAnyContact` of one pair, then those of the next pair, then `onEnter` / `onExit`.

```ts check
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { onContact, useBoxCollider, useDynamicBody } from "@gwenjs/physics3d";

export const Hero = defineActor(definePrefab([]), () => {
  useDynamicBody();
  useBoxCollider({ w: 1, h: 2, d: 1 });
  onContact((other, contact) => {
    // The hero fell on `other`, an enemy: up is `+y`.
    if (contact.normalY > 0.7) console.log("stomped", other);
  });
});
```

```ts check
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { useBoxCollider } from "@gwenjs/physics3d";

export const Coin = defineActor(definePrefab([]), () => {
  const coin = useBoxCollider({ w: 1, h: 1, d: 1, sensor: true });
  coin.onEnter((other) => console.log("taken by", other));
});
```

### Trigger zones

Each collider handle of an actor says who touches it. In `onEnter(fn)`, `other` is the entity that entered. `onExit(fn)` runs when an entity stops touching the collider, also when it dies. `touching` is how many others touch the collider now.

```ts check
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { useBoxCollider } from "@gwenjs/physics3d";

export const Door = defineActor(definePrefab([]), () => {
  const zone = useBoxCollider({ w: 2, h: 3, d: 1, sensor: true });
  zone.onEnter((other) => console.log("open for", other));
  zone.onExit(() => {
    if (zone.touching === 0) console.log("close");
  });
});
```

## Queries

Query the physics world through `usePhysics3D()`. Each call answers now, so call it every frame for a per-frame check. In local-simulation mode `castRay` and `castShape` return `null` and `overlapShape` returns `[]`.

::: tip Slot composables
`useRaycast`, `useShapeCast` and `useOverlap` return a handle that the physics step fills after each step with the answer of `castRay`, `castShape` and `overlapShape`. See [Per-step slots](#per-step-slots). In local-simulation mode the handle stays empty.
:::

The direction of a cast (`castRay`, `castShape`, `useRaycast`, `useShapeCast`) can have any length but zero: only its direction counts. `distance` and `maxDist` are in metres.

### Raycasts

Cast rays for hit detection (ground checks, line-of-sight, etc.):

```ts check
import { onUpdate } from '@gwenjs/core/system'
import { defineCollisions, usePhysics3D } from '@gwenjs/physics3d'

declare const player: { x: number; y: number; z: number }
// The ray starts inside the player: its collider takes `Groups.player`
const Groups = defineCollisions({ player: ['terrain'], terrain: [] })
const physics = usePhysics3D()

onUpdate(() => {
  const hit = physics.castRay(
    { x: player.x, y: player.y + 0.1, z: player.z },
    { x: 0, y: -1, z: 0 },
    0.5,
    { groups: [Groups.terrain] },
  )
  if (hit) {
    console.log('On ground, distance:', hit.distance)
    console.log('Hit point:', hit.point)
  }
})
```

`castRay(origin, direction, maxDist, opts?)` returns the nearest `RayHit` (`entity`, `distance`, `normal`, `point`) or `null`. `opts` takes `solid`, plus the [query filters](#query-filters).

### Shape Casts

Cast a shape (box, sphere, capsule) to check for collisions along a path:

```ts check
import { onUpdate } from '@gwenjs/core/system'
import { defineCollisions, usePhysics3D } from '@gwenjs/physics3d'

// The sphere starts on the player: its collider takes `Groups.player`
const Groups = defineCollisions({ player: ['terrain'], enemy: ['terrain'], terrain: [] })
const physics = usePhysics3D()

onUpdate(() => {
  const hit = physics.castShape(
    { x: 0, y: 1, z: 0 },
    { x: 0, y: 0, z: 0, w: 1 },
    { x: 1, y: 0, z: 0 },
    { type: 'sphere', radius: 0.5 },
    10,
    { groups: [Groups.terrain, Groups.enemy] },
  )
  if (hit) {
    console.log('Obstacle ahead at distance:', hit.distance)
  }
})
```

`castShape` returns the first `ShapeHit` or `null`. `witnessA` is on the collider that was hit, in world space: the same as `point`. `witnessB` is on the moving shape, in its local space (before its rotation and position).

### Overlaps

Check what's currently overlapping a shape:

```ts check
import { onUpdate } from '@gwenjs/core/system'
import { defineCollisions, usePhysics3D } from '@gwenjs/physics3d'

declare const explosionPos: { x: number; y: number; z: number }
// The walls take `Groups.terrain`: the query does not list it
const Groups = defineCollisions({ player: ['terrain'], enemy: ['terrain'], terrain: [] })
const physics = usePhysics3D()

onUpdate(() => {
  const inBlast = physics.overlapShape(
    explosionPos,
    { x: 0, y: 0, z: 0, w: 1 },
    { type: 'sphere', radius: 5 },
    { groups: [Groups.enemy, Groups.player] },
  )
  inBlast.forEach((entityId) => {
    console.log('Entity in blast radius:', entityId)
  })
})
```

### Per-step slots

`useRaycast`, `useShapeCast` and `useOverlap` register a query once. The plugin runs it after every physics step and writes the answer into the handle, so `onUpdate` only reads it:

```ts check
import { defineActor, definePrefab, useTransform3D } from '@gwenjs/core/actor'
import { onUpdate } from '@gwenjs/core/system'
import { useRaycast } from '@gwenjs/physics3d'

export const GroundSensor = defineActor(definePrefab([]), () => {
  const transform = useTransform3D()
  const origin = { x: 0, y: 0, z: 0 }
  const ground = useRaycast({
    origin: () => {
      origin.x = transform.world.x
      origin.y = transform.world.y + 0.1
      origin.z = transform.world.z
      return origin
    },
    direction: { x: 0, y: -1, z: 0 },
    maxDist: 0.5,
  })
  onUpdate(() => {
    if (ground.hit) console.log('On ground, distance:', ground.distance)
  })
})
```

The handle reports `hit`, `entity`, `distance`, `normal` and `point` (`useShapeCast` adds `witnessA` and `witnessB`; `useOverlap` reports `count` and `entities`). A miss, a destroyed hit entity, `dispose()` and the engine teardown reset it: `hit` is `false` and `count` is `0`. The vectors and the `entities` array are reused each step: copy what you keep. A slot made in an actor, a system or a plugin is released when that scope ends. Inside `engine.run()`, call `dispose()`. A refused query, or a callback that throws, is a miss for that step, and its error is reported on `engine.errors`.

### Query filters

`castRay`, `castShape`, `overlapShape`, `useRaycast`, `useShapeCast` and `useOverlap` also take two filters:

- `groups`: the groups the query sees, as a `PhysicsGroup` or a list. A collider is seen when its `group` is in it, or when it has none. `[]` is every group.
- `ignore`: an entity whose body is skipped. A dead one, or one with no body, skips nothing.

A composable reads `groups` once, at its call, and `ignore` at each step.

`projectPoint` takes `groups` too, and no `ignore`.

```ts check
import { defineCollisions, usePhysics3D, useRaycast } from '@gwenjs/physics3d'
import type { EntityId } from '@gwenjs/schema'

declare const self: EntityId

const Groups = defineCollisions({ player: ['ground'], ground: [] })

const at = { x: 0, y: 1, z: 0 }
const down = { x: 0, y: -1, z: 0 }

// A ray that passes through its own actor
const ground = useRaycast({
  origin: () => at,
  direction: down,
  maxDist: 2,
  groups: [Groups.ground],
  ignore: self,
})

// The same filters on a one-time query
const hit = usePhysics3D().castRay(at, down, 2, { groups: Groups.ground, ignore: self })
```

## Joints

Connect two bodies with physics constraints:

```ts check
import { useJoint } from "@gwenjs/physics3d";
import type { EntityId } from "@gwenjs/schema";

declare const frame: EntityId;
declare const panel: EntityId;

useJoint({
  bodyA: frame,
  bodyB: panel,
  type: "revolute", // fixed, revolute, prismatic, ball, spring
  anchorA: { x: 0, y: 1, z: 0 },
  anchorB: { x: 0, y: -1, z: 0 },
  limits: [-Math.PI / 2, Math.PI / 2],
});
```

Joint types:
- `'fixed'` — Rigid weld, no relative movement
- `'revolute'` — Hinge, rotation around one axis
- `'prismatic'` — Slider, motion along one axis
- `'ball'` — Free rotation around the anchor
- `'spring'` — Elastic link with a rest length

In an actor factory, the joint is made when the factory ends, so the bodies can be declared below `useJoint`. Elsewhere it is made at once, the `enter` and `exit` of a state too. The options are read at the call. `handle.id` is `0xffffffff` until the joint is made. In a factory, a refused joint makes the spawn throw.

`axis` sets the direction of a `revolute` or a `prismatic`. When `axis` is given, a missing field of `axis` is 0. With no `axis` or `{}`, it is the y axis. An axis of zeros is sent as it is: x for a slider, y for a hinge. A joint is lost after `disable()` then `enable()` of one of its bodies: make it again.

A joint with a NaN or infinite anchor, axis, spring, motor value or limit throws `PHYSICS3D:INVALID_JOINT`. See [Errors](/api/physics3d#errors).

### Motors

`setMotorVelocity(velocity, maxForce)` asks for a speed. `setMotorPosition(target, stiffness, damping)` pulls to a target.

| Argument | `revolute` (hinge) | `prismatic` (slider) |
|---|---|---|
| `velocity` | rad/s | m/s |
| `maxForce` | N·m | N |
| `target` | radians | metres |
| `stiffness` | 1/s² | 1/s² |
| `damping` | 1/s | 1/s |

A lift, on a vertical slider:

```ts check
// A lift: a platform on a vertical slider, over a static base.
import { useJoint } from "@gwenjs/physics3d";
import type { EntityId } from "@gwenjs/schema";

declare const base: EntityId;
declare const platform: EntityId; // A dynamic body of about 10 kg: 100 N.

const lift = useJoint({
  type: "prismatic",
  bodyA: base,
  bodyB: platform,
  anchorA: { y: 1 }, // The slider starts 1 m above the base.
  axis: { x: 0, y: 1, z: 0 },
  limits: [0, 3], // Metres.
});

// Up at 1 m/s, with up to 200 N: more than the weight.
lift.setMotorVelocity(1, 200);
```

The rules:

- A motor is for `revolute` and `prismatic`.
- `maxForce` is a real maximum: it must beat the weight of the load. A negative value counts as 0.
- `stiffness` and `damping` do not depend on the mass.
- The target of a hinge goes from -PI to PI.
- A speed of 0 holds a slider whose axis goes through the centre of its load. On a hinge with an arm, or a slider with its load beside the axis, it only brakes.
- To hold it, use `setMotorPosition(target, 10_000, 2_000)` (with an arm of 2 m, a hinge sags about 0.04 rad; a stiffness of 100 does not hold it) or `limits`, which hold exactly.
- A motor that pushes keeps its bodies awake: a driven door against its stop never sleeps.
- With a stiffness and a damping of 0, `setMotorPosition` brakes a hinge and does not push a slider.

## Collision groups

`defineCollisions` makes a table of groups. Each key is a group, and its list names the groups it touches. Every 3D collider takes a `group`; a compound takes one for all its shapes. The service calls `addCollider`, `addCompoundCollider`, `rebuildMeshCollider` and `bulkSpawnStaticBoxes` take it too.

```ts
import { defineCollisions } from '@gwenjs/physics3d'

export const Groups = defineCollisions({ player: ['ground'], enemy: ['ground'], ground: [] })

// In an actor
useBoxCollider({ w: 1, h: 2, group: Groups.player })
```

`setGroup(group)` on the handle of a collider composable changes who it touches, at any time. It replaces its `group`; on a compound, `colliders[i].setGroup` changes that shape only.
A contact with no link left ends at the next step. The group holds over `enabled`, `disable()`, `enable()` and a pool reuse; after `remove()` the call does nothing.

```ts check
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { defineCollisions, onContact, useBoxCollider } from "@gwenjs/physics3d";

const Groups = defineCollisions({ hero: ["ground", "enemy"], ghost: ["ground"], enemy: [], ground: [] });

export const HeroActor = defineActor(definePrefab([]), () => {
  const hero = useBoxCollider({ w: 1, h: 2, d: 1, group: Groups.hero });
  onContact((other, contact) => {
    if (contact.otherGroup === Groups.enemy) console.log("hit an enemy", other);
  });
  return { vanish: () => hero.setGroup(Groups.ghost) };
});
```

- One side of a link is enough: `ground` lists nothing and still holds `player`.
- A group touches itself only when it lists itself.
- Two groups with no link pass through each other, with no contact and no sensor event.
- A collider with no `group` touches every group.
- A table holds 32 groups at most.
- A world can use several tables. It holds 32 groups in all, and the 33rd is refused.

A query takes a group too, in `groups`, alone or in a list. It sees the colliders whose `group` is that one, whatever they touch, and those with no `group`, which are in every group.

```ts check
import { defineCollisions, usePhysics3D } from "@gwenjs/physics3d";

const Groups = defineCollisions({ player: ["ground"], enemy: ["ground"], ground: [] });

export function enemyAhead(at: { x: number; y: number; z: number }): boolean {
  const ahead = { x: 1, y: 0, z: 0 };
  return usePhysics3D().castRay(at, ahead, 10, { groups: [Groups.enemy] }) !== null;
}
```

### Mix the groups of a package and of your game

A package can give you its table, and a list of your table can name its groups. Here a crate of the game rests on the ground of a kit, and the hero and the enemies of the kit hit it:

```ts check
import { defineCollisions } from "@gwenjs/physics3d";

// `Kit` comes from a package: the game does not own this table.
const Kit = defineCollisions({ hero: ["ground", "enemy"], enemy: ["ground"], ground: [] });

export const Groups = defineCollisions({ crate: [Kit.hero, Kit.enemy, Kit.ground, "crate"] });
```

`linkGroups(a, b)` links two groups when the game owns neither table, such as the hero of one package and the enemy of another:

```ts check
import { defineCollisions, linkGroups } from "@gwenjs/physics3d";

// Two packages that do not know each other.
const Heroes = defineCollisions({ hero: ["ground"], ground: [] });
const Foes = defineCollisions({ enemy: ["ground"], ground: [] });

// At the top of a file, beside the table of your game.
linkGroups(Heroes.hero, Foes.enemy);
```

The rules:

- A link is not membership. A crate that lists `Kit.ground` only rests on it, but the hero of the kit passes through the crate, and a query on `Kit.ground` does not see it. The full table is `crate: [Kit.hero, Kit.enemy, Kit.ground, "crate"]`.
- A collider with no group meets every group. Give your crate a group, or it takes the coins.
- A world holds 32 groups, of any tables. The 33rd is refused.
- Call `linkGroups` before the bodies are made. A collider made before the call keeps what it had: `setGroup` with the same group refreshes it.

In a 3D world, a query with `groups: []` sees every collider. In a 2D world it sees none.

## In Practice

### 3D Character Controller

Use `useCharacterController`: it walks on slopes and steps, tells the ground and rides moving platforms. See [Character controller](/physics/character-controller).

### Mesh Colliders with BVH

For complex terrain, use pre-baked BVH for efficiency:

```ts
// gwen.config.ts — enable BVH pre-baking via the module vite sub-key
import { defineConfig } from '@gwenjs/app'
import physics3d from '@gwenjs/physics3d/module'

export default defineConfig({
  modules: [physics3d({ vite: { bvhPrebake: true } })],
})

// In actor — the Vite plugin rewrites the path to a pre-baked BVH handle at build time
const TerrainActor = defineActor(TerrainPrefab, () => {
  useStaticBody()
  useMeshCollider('./models/terrain.glb')  // path is replaced by the Vite plugin
})
```

The path must be a string literal in the call, or an identifier bound by `const` to one visible at the call (the same or an enclosing scope of the same module; a name also declared with `var`, `enum`, `namespace` or `import name =` is not followed), the options (if any) an object literal written in the call with no spread and no computed key, and `mesh` (if any) a string literal. Without `vite.bvhPrebake: true`, or with a path held in a `let`, a parameter or an import, a variable options object (`const opts: GlbMeshColliderOptions = { friction: 1 }`) or a `mesh` that is not a string literal, the path stays in the code and the call throws `PHYSICS3D:INVALID_SHAPE`.

## Deep Dive

### Body Options

**Dynamic body (`DynamicBodyOptions<"3d">`):**
- `mass?: number` — Total mass in kg, shapes included (default: 1)
- `gravityScale?: number` — Gravity multiplier (default: 1)
- `linearDamping?: number` — Velocity damping (default: 0)
- `angularDamping?: number` — Rotation damping (default: 0)
- `ccdEnabled?: boolean` — Continuous collision detection (default: false). A fast body already stops on static bodies; the option also stops it on kinematic and dynamic bodies, not on another body that has it.
- `fixedRotation?: boolean` — Lock rotation (default: false)
- `initialPosition?: Partial<Vec3>` — Starting position
- `initialRotation?: Partial<Quat>` — Starting rotation
- `initialLinearVelocity?: Partial<Vec3>` — Starting velocity
- `initialAngularVelocity?: Partial<Vec3>` — Starting angular velocity
- `quality?: QualityPreset` — `'low'`, `'medium'`, `'high'`, or `'esport'` (default: `'medium'`)
- `material?`, `isSensor?` — Not applied: set them on each shape

**Kinematic body (`KinematicBodyOptions<"3d">`):**
- `initialPosition?: Vec3`
- `initialRotation?: Quat`
- `fixedRotation?` — When true, angular velocity calls are ignored

`useStaticBody` accepts `StaticBodyOptions<"3d">`: `material` and `isSensor` are not applied. Put a `group` on each collider, the heightfield included.

### Applying Forces

Dynamic bodies have multiple ways to apply forces:

```ts
const body = useDynamicBody()

// Set velocity directly (m/s)
body.setVelocity(5, 0, 0)

// Apply impulse (N·s) — instantaneous velocity change
body.applyImpulse(0, 10, 0)

// Apply force (N) — newtons, applied as force × dt each frame. Call it every frame.
// A force applied in `onUpdate` is flushed on the next frame, after that frame's physics step.
body.applyForce(0, 20, 0)

// Apply torque (N·m) — call it in `onUpdate`; applied as torque × dt of that update.
body.applyTorque(1, 0, 0)

// Current velocity and angular velocity
const vel = body.velocity
const angVel = body.angularVelocity
```

### Preloading Mesh Colliders

For large mesh colliders, preload the BVH to avoid stutters during gameplay. With `vite.bvhPrebake: true`, pass a relative `.glb` path as a string literal: the build bakes the file and rewrites the call to the url of the baked `.bin` (`mesh` is the only option, as in `useMeshCollider`). Otherwise pass the url of a baked `.bin` file that you serve. A `.glb` path the build did not rewrite throws `PHYSICS3D:INVALID_SHAPE`.

```ts check
import type { GwenEngine } from '@gwenjs/core'
import { defineActor, definePrefab } from '@gwenjs/core/actor'
import { defineCollisions, preloadMeshCollider, useMeshCollider, useStaticBody } from '@gwenjs/physics3d'

declare const engine: GwenEngine

const Groups = defineCollisions({ player: ['ground'], ground: [] })

// The call needs a current engine. Outside one it throws
// GwenContextError CORE:OUTSIDE_ENGINE_CONTEXT.
// A .glb path is baked by the build (vite.bvhPrebake) and becomes the url of the .bin.
const terrainBvh = engine.run(() => preloadMeshCollider('./models/terrain.glb'))
// Or the url of a baked .bin that you serve:
const servedBvh = engine.run(() => preloadMeshCollider('/bvh/terrain.bin'))
await terrainBvh.ready

// Later, in an actor:
export const TerrainActor = defineActor(definePrefab([]), () => {
  useStaticBody()
  useMeshCollider(terrainBvh, { friction: 0.8, group: Groups.ground })  // No second fetch
})
```

## API Summary

### Composables

| Function | Returns | Purpose |
|---|---|---|
| `useStaticBody(opts?)` | `StaticBodyHandle` | Static (immovable) body. |
| `useDynamicBody(opts?)` | `DynamicBodyHandle` | Fully simulated body. |
| `useKinematicBody(opts?)` | `KinematicBodyHandle` | Manually driven body. |
| `useBoxCollider(opts)` | `BoxColliderHandle` | Box-shaped collider. |
| `useSphereCollider(opts)` | `SphereColliderHandle` | Sphere collider. |
| `useCapsuleCollider(opts)` | `CapsuleColliderHandle` | Capsule collider. |
| `useConvexCollider(opts)` | `ConvexColliderHandle3D` | Convex hull collider. |
| `useCompoundCollider(opts)` | `CompoundColliderHandle3D` | Multiple shapes combined. |
| `useMeshCollider(opts)` | `MeshColliderHandle3D` | Triangle mesh collider. |
| `useHeightfieldCollider(opts)` | `HeightfieldColliderHandle3D` | Heightfield collider. |
| `useRaycast(opts)` | `UseRaycastHandle` | Raycast slot. The physics step writes the handle after each step, with the answer of `castRay`. |
| `useShapeCast(opts)` | `UseShapeCastHandle` | Shape-cast slot. The physics step writes the handle after each step, with the answer of `castShape`. |
| `useOverlap(opts)` | `UseOverlapHandle` | Overlap slot. The physics step writes the handle after each step, with the answer of `overlapShape`. |
| `useJoint(opts)` | `UseJointHandle` | Physics constraint joint. |

### Event Handlers

| Function | Callback Signature | Purpose |
|---|---|---|
| `onContact(callback)` | `(other: EntityId, contact: Contact3D) => void` | In an actor, when a solid contact of the actor starts. |

### Body Handle Methods

**DynamicBodyHandle:**
- `get velocity(): Vec3` — Current linear velocity.
- `get angularVelocity(): Vec3` — Current angular velocity.
- `setVelocity(vx, vy, vz): void` — Set velocity.
- `applyForce(fx, fy, fz): void` — Newtons, applied as force × dt each frame. Call it every frame. A force applied in `onUpdate` is flushed on the next frame, after that frame's physics step.
- `applyImpulse(ix, iy, iz): void` — Apply instantaneous impulse.
- `applyTorque(tx, ty, tz): void` — Torque in N·m. Call it in `onUpdate`: it is applied as torque × dt of that update.
- `enable(): void` — Re-enable if disabled.
- `disable(): void` — Remove from simulation.
- `get active(): boolean` — Whether body is active.
- `get bodyId(): number` — Unique identifier.

**KinematicBodyHandle:** Similar, but without force/impulse/torque methods. `moveTo` aims at a pose: it is there after the next step. To put it there at once, use `usePhysics3D().setBodyState(id, { position })`.

### Types

- `Vec3` — `{ x: number, y: number, z: number }`
- `CollisionContact` — `{ entityA: bigint, entityB: bigint, aColliderId?: number, bColliderId?: number, started: boolean }`
- Various collider handles with `colliderId`, `isSensor`, `remove()`, etc.
- `UseRaycastHandle` — Hit properties and `dispose()`
- `UseShapeCastHandle` — Similar to raycast
- `UseOverlapHandle` — `entities: bigint[]`
- `UseJointHandle` — `dispose(): void`
