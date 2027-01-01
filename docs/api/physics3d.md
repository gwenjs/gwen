---
title: "@gwenjs/physics3d"
description: "API reference for @gwenjs/physics3d."
---

# @gwenjs/physics3d

`pnpm add @gwenjs/physics3d`

3D physics engine module powered by Rapier3D. Provides rigid body dynamics, collision detection, sensor events, collision groups, and BVH-accelerated mesh colliders.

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

## Module Configuration

Register the module in `gwen.config.ts`:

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

| Field | Type | Default | Description |
|---|---|---|---|
| `gravity` | `Partial<Vec3>` | `{ x: 0, y: -9.81, z: 0 }` | World gravity vector. A missing component uses the default component (x 0, y -9.81, z 0) (`readGravityAxis` in `packages/physics3d/src/config.ts`). |
| `maxEntities` | `number` | `10_000` | Maximum number of physics entities |
| `qualityPreset` | `QualityPreset` | `'medium'` | Solver quality: `'low'`, `'medium'`, `'high'`, or `'esport'` |
| `debug` | `boolean` | `false` | Enable runtime physics debug logs |
| `coalesceEvents` | `boolean` | `true` | Merges the events of one pair of colliders in one physics step: the first, and the last one when it is of the other kind. `false` gives each crossing |
| `maxLinearVelocity` | `number` | `400` | Linear speed cap (m/s). Also Rapier's per-substep cap. A faster dynamic body is scaled and stays enabled |
| `vite` | `object` | — | Build-time Vite plugin options (see below) |
| `vite.bvhPrebake` | `boolean` | `false` | Pre-bake BVH for `useMeshCollider('./x.glb')` and `preloadMeshCollider('./x.glb')` at build time |

The `layers` field was removed. Any value of it but `undefined` is refused at path `layers`, by the build and by `engine.use`. Declare the groups with `defineCollisions` and give each collider its `group`. `linkGroups(a, b)` links two groups of tables you do not own: call it before the bodies are made, or call `setGroup` with the same group on a collider made before. See [`@gwenjs/physics-core`](/api/physics-core#collision-groups).

## Rapier 0.36

Rapier clamps linear speed after each solver substep. The default cap is 400 m/s. `maxLinearVelocity` sets GWEN's cap and that Rapier cap (`set_max_linear_velocity` in `crates/gwen-core/src/physics2d/world.rs` and `crates/gwen-core/src/physics3d/world.rs`). A new 2D world starts at 400 times its length unit (20000 at the default 50), a new 3D world at 400 (`DEFAULT_MAX_LINEAR_VELOCITY` in `crates/gwen-core/src/physics2d/world.rs` and `crates/gwen-core/src/physics3d/world.rs`). A value that is not finite, or that is zero or negative, is refused and both caps stay.

A body falls asleep after half a second below the sleep threshold (`default_time_until_sleep` in `rapier3d-0.36.1/src/dynamics/rigid_body_components.rs`, test `a_resting_box_sleeps_after_half_a_second` in `crates/gwen-core/tests/physics3d_rapier_036.rs`). An island sleeps once every body in it is eligible (test `an_island_sleeps_only_when_every_body_is_eligible` in `crates/gwen-core/tests/physics3d_rapier_036.rs`).

With one CCD substep, a fast dynamic box does not pass through a thin fixed wall even when its own CCD flag is off (test `low_preset_does_not_tunnel_a_fast_box` in `crates/gwen-core/tests/physics2d_rapier_036.rs`). The Low preset keeps that one substep (`solver_config` in `crates/gwen-core/src/physics_common/quality.rs`). Zero substeps turns this CCD off, and the same box passes the wall (test `ccd_off_with_zero_substeps_tunnels` in `crates/gwen-core/src/physics2d/world.rs`).

Extra solver iterations add substeps for the whole island that contains the body. In 2D, `additionalSolverIterations` is stored at 16 or below (`additionalSolverIterations` in `packages/physics2d/src/types/api.ts`, `MAX_BODY_ADDITIONAL_SOLVER_ITERATIONS` in `crates/gwen-core/src/physics2d/world.rs`). In 3D, `set_body_solver_iterations` uses the same cap of 0–16 (`MAX_BODY_ADDITIONAL_SOLVER_ITERATIONS` and `set_body_solver_iterations` in `crates/gwen-core/src/physics3d/world.rs`). 0 adds no extra substeps. 17 and above are stored as 16. The physics3d plugin invokes `physics3d_set_body_solver_iterations` only when the mapped count is above 0 (`QUALITY_ITER_MAP` in `packages/physics3d/src/plugin/body-management.ts`).

## Composables

All composables are imported from `@gwenjs/physics3d` and must be called inside `defineActor`.

### Bodies

An actor holds one body: a second body composable throws `PHYSICS3D:BODY_ALREADY_EXISTS`. The body is built when the factory ends, or at a first use of it. A pool reuse keeps the same 3D body: joints, character controller and shapes added by the service stay. 2D builds a new one: what the service added is gone.

#### useDynamicBody(options?)

```ts check
import type { DynamicBodyOptions, DynamicBodyHandle } from '@gwenjs/physics3d'

declare function useDynamicBody(options?: DynamicBodyOptions<"3d">): DynamicBodyHandle
```

Adds a dynamic body. Copied fields: `mass?`, `gravityScale?`, `linearDamping?`, `angularDamping?`, `ccdEnabled?`, `initialPosition?`, `initialRotation?`, `initialLinearVelocity?`, `initialAngularVelocity?`, `fixedRotation?`, `quality?`. A body has no `layer` and no `mask`: put a `group` on each collider. `material` and `isSensor` are on the type and are not applied. There is no `restitution` field. `mass` is the total mass of the body, 1 kg with none, shapes added by the service included: the `density` of a shape has no effect on it. Before, each shape added its density x volume: to keep that weight, give `mass` = old mass (1 with none) + density x volume of each shape. A body made by `createBody` of the service still adds them.

A sensor of an actor changes nothing to how its body moves. Only sensors count: a body with no other shape keeps their weight. A sensor from the service does the same. To give it a weight on a body of `physics.createBody`, set `density` on a box, sphere, capsule, convex or compound sensor, a number in kg/m³.

`density` is an option of `useBoxCollider`, `useSphereCollider`, `useCapsuleCollider`, `useConvexCollider` and each shape of `useCompoundCollider`. On an actor, a `density` above 0 only says that the zone counts, for the centre and the turn: each shape counts the same per volume. The weight stays the `mass` of the body, 1 kg with none, so `0.1` and `5` give the same. A zone at 0 changes nothing. The number is in kg/m³ only for the colliders of the service. A `density` that does nothing logs `PHYSICS3D:DENSITY_IGNORED` in dev.

A fast body already stops on static bodies. `ccdEnabled: true` also stops it on kinematic and dynamic bodies, not on another body that has it.

**Returns:** `DynamicBodyHandle`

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

Adds a fixed body. `StaticBodyOptions<"3d">` lists `isSensor` and `material`, which are not applied. A body has no `layer` and no `mask`: put a `group` on each collider, the heightfield included. The handle has `bodyId`, `active`, `enable()` and `disable()`.

```ts check
import { defineActor, definePrefab } from '@gwenjs/core/actor'
import { useStaticBody, useMeshCollider } from '@gwenjs/physics3d'

const TerrainPrefab = definePrefab([])

// The path form needs vite.bvhPrebake: true. Without it the call throws PHYSICS3D:INVALID_SHAPE.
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

Adds a kinematic body. Fields: `initialPosition?`, `initialRotation?`, `fixedRotation?`. Gravity does not move it.

**Returns:** `KinematicBodyHandle`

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

Makes the actor a character: its kinematic body, driven by `move(velocity, dt)` over slopes, steps and moving platforms. Options: `stepHeight` (0.35 m), `slopeLimit` (45, degrees), `skinWidth` (0.02 m), `snapToGround` (0.2 m), `slideOnSteepSlopes` and `applyImpulsesToDynamic` (true). The handle reads `grounded`, `groundNormal` and `groundEntity`. `teleport(x, y, z)` puts the hero at a place at once. `face(x, z)` turns it around Y so that its front, +Z, looks along `(x, z)`, after the next physics step. `onMeet(cb)` adds a callback that `move()` calls with `(other, contact)` for each solid body the hero newly meets. A world holds 32. Guide: [Character controller](/physics/character-controller).

### Colliders

A box, a sphere, a capsule, a mesh, a convex and a compound go on the one body of the actor, in any order with the body composable, several shapes on one body. Alone, a shape makes a static body at the actor's node. A heightfield does the same. A compound is a short form of several shape calls, in the order of its list; an empty list adds nothing. The `colliderId` of a shape is its index in the actor.

`useMeshCollider` takes `sensor` (was `isSensor`) and no `oneWay`. The mesh is built after the factory, so `status` is `'loading'` there. `ready` settles once: it resolves when the mesh is first in the world, after the build of the body for a small mesh, after the load for a baked file or a mesh of 500 triangles or more. It rejects when the mesh or a material set during the load is refused, when the load fails, when the actor ends first, or when the engine ends during a load. It stays pending after `remove()` or `abort()`, and when the engine ends while the body is off.

#### useBoxCollider(options)

```ts check
import type { BoxColliderOptions, BoxColliderHandle } from '@gwenjs/physics3d'

declare function useBoxCollider(options: BoxColliderOptions<"3d">): BoxColliderHandle
```

Puts a box on the body of the actor. `w`, `h` and `d` are full sizes. `d` defaults to `w`. The stored half sizes are those sizes divided by 2. Optional: `offsetX`, `offsetY`, `offsetZ`, `sensor`, `oneWay`, `group`, `material`, `friction`, `restitution`. An explicit `friction` or `restitution` overrides that field of the `material` preset, `0` included. `oneWay?: boolean` — A one-way platform holds bodies on its upper side only, the side against gravity. A turned platform turns that side. The angle of the other body does not matter.

```ts check
import { useBoxCollider, useHeightfieldCollider } from '@gwenjs/physics3d'

// Several shapes and no body composable: one static body.
useHeightfieldCollider({ heights: new Float32Array(16), rows: 4, cols: 4, scaleX: 32, scaleZ: 32 })
useBoxCollider({ w: 1, h: 2, d: 1 })
```

#### useSphereCollider(options)

```ts check
import type { SphereColliderOptions, SphereColliderHandle } from '@gwenjs/physics3d'

declare function useSphereCollider(options: SphereColliderOptions<"3d">): SphereColliderHandle
```

Puts a sphere on the body of the actor. Fields: `radius`, optional `offsetX`, `offsetY`, `offsetZ`, `sensor`, `oneWay`, `group`, `material`, `friction`, `restitution`. An explicit `friction` or `restitution` overrides that field of the `material` preset, `0` included.

```ts check
import { useSphereCollider } from '@gwenjs/physics3d'

useSphereCollider({ radius: 0.5 })
```

#### useCapsuleCollider(options)

```ts check
import type { CapsuleColliderOptions, CapsuleColliderHandle } from '@gwenjs/physics3d'

declare function useCapsuleCollider(options: CapsuleColliderOptions<"3d">): CapsuleColliderHandle
```

Puts a capsule on the body of the actor. `height` is the length of the cylinder, without the two round ends; the 2D capsule takes the total height. The stored half-height is `height / 2`. `axis` is `'x'`, `'y'` (default) or `'z'`. Other optional fields, `sensor`, `oneWay` and `group` included, match the sphere. An explicit `friction` or `restitution` overrides that field of the `material` preset, `0` included.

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

// GlbPath: a string literal, relative, ending in .glb
// type GlbPath = `./${string}.glb` | `../${string}.glb`
// BakedMeshColliderOptions: the options above without vertices and indices
// GlbMeshColliderOptions: BakedMeshColliderOptions plus
// mesh?: string (the name of the mesh to bake, read at build time: a string literal in an inline object)
```

Adds a trimesh (arbitrary polygon mesh) collider. Intended for static geometry only. Takes explicit vertex/index data, a relative `.glb` path, or a handle from `preloadMeshCollider(url)` as first argument. The path form needs `vite.bvhPrebake: true`: the build bakes the file and rewrites the call, keeping the other options. `mesh` names the mesh to bake: the mesh of that name, or a mesh whose name ends in `_col`, `_collision` or `_phys`. Omit `mesh` and the build bakes the first triangle mesh of the file. The build rewrites a call only when the path is a string literal or an identifier bound by `const` to one visible at the call (the same or an enclosing scope of the same module; a name also declared with `var`, `enum`, `namespace` or `import name =` is not followed; for example `const path = "./terrain.glb"`: the declaration stays, only the argument changes), the options (if any) are an inline object literal with no spread and no computed key, and `mesh` (if any) is a string literal written once. A path that reaches the runtime without being rewritten throws `PHYSICS3D:INVALID_SHAPE`, with a fix line in dev: the option is off, the path is held in anything but such a `const` (a `let`, a parameter, an import, a destructured name, a template, another identifier), the options are a variable (`const opts: GlbMeshColliderOptions = { friction: 1 }`), the options hold a spread or a computed key, or `mesh` is not a string literal or is repeated. A path in a `let` or `string`-typed variable does not type-check. A `const` binding of a literal path type-checks and the build follows it. A typed options variable type-checks too, but the build does not rewrite it, so write the options in the call. Optional: `offsetX`, `offsetY`, `offsetZ`, `sensor`, `group`, `material`, `friction`, `restitution`. An explicit `friction` or `restitution` overrides that field of the `material` preset, `0` included. The handle form takes the handle `preloadMeshCollider(url)` returned, and the same options without `mesh`: the mesh was chosen when the file was baked. `rebuild()` keeps them.

```ts check
import { preloadMeshCollider, useMeshCollider } from '@gwenjs/physics3d'

const terrainBvh = preloadMeshCollider('./terrain.glb')
const myFloat32Array = new Float32Array(9)
const myUint32Array = new Uint32Array(3)

// Path-based (triggers BVH pre-bake when vite.bvhPrebake is true)
useMeshCollider('./terrain.glb')

// Preloaded handle (see preloadMeshCollider below)
useMeshCollider(terrainBvh, { friction: 0.8 })

// Manual vertex data
useMeshCollider({ vertices: myFloat32Array, indices: myUint32Array, friction: 0.5, restitution: 0.7 })
```

#### preloadMeshCollider(path | url)

```ts check
import type { GlbPath, PreloadedBvhHandle } from '@gwenjs/physics3d'

declare function preloadMeshCollider(path: GlbPath, options?: { mesh?: string }): PreloadedBvhHandle
declare function preloadMeshCollider(url: string): PreloadedBvhHandle

// PreloadedBvhHandle:
//   status: 'loading' | 'ready' | 'error'
//   url: string
//   ready: Promise<void>
```

Starts the fetch of a baked BVH file before the actor that needs it spawns. Pass the handle to `useMeshCollider(handle, options?)`: the collider reads the file from the same per-engine cache, so it costs no second fetch. Two forms. The path form takes a relative `.glb` path (`GlbPath`) written as a string literal or held in a `const` binding of one visible at the call (the same or an enclosing scope of the same module; a name also declared with `var`, `enum`, `namespace` or `import name =` is not followed), and `mesh` as its only option (same meaning as in `useMeshCollider`). It needs `vite.bvhPrebake: true`: the build bakes the file and rewrites the call to the url form, `preloadMeshCollider(import.meta.env.BASE_URL + "bvh-<hash>.bin")`, the same url `useMeshCollider` gets, so both share one fetch. The url form takes a `.bin` BVH file that you serve, fetched as written (`base` is not added), and takes no options. A `.glb` path that reaches the runtime, whether the build did not rewrite it (the option is off, the path is held in anything but a `const` string binding, the options are a variable, hold a spread or a computed key, hold more than `mesh`, or give `mesh` as something other than a string literal written once) or you wrote a url whose path ends with `.glb`, throws `PHYSICS3D:INVALID_SHAPE`, with a fix line in dev. That check runs first: it needs no engine and starts no fetch. The call needs a current engine (`engine.run`, or an actor, system or scene factory); outside one it throws `GwenContextError` `CORE:OUTSIDE_ENGINE_CONTEXT`. `ready` always resolves: a failed fetch sets `status` to `'error'`.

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

Adds a convex hull collider from a vertex cloud (`useConvexCollider` in `packages/physics3d/src/composables/use-convex-collider.ts`). Faster than a trimesh; suitable for dynamic bodies. `useConvexCollider` and each shape of `useCompoundCollider` take `sensor` (was `isSensor`). It goes on the actor body in any order, takes `sensor` (was `isSensor`), and copies the vertices at the call. A refused hull throws when the body is built, and the actor keeps no body. A `.glb` path is not accepted. An explicit `friction` or `restitution` overrides that field of the `material` preset, `0` included.

```ts check
import { useConvexCollider } from '@gwenjs/physics3d'

useConvexCollider({ vertices: new Float32Array(12) })
```

#### Trigger zones {#trigger-zones}

Every collider handle of an actor, sensor or solid, says who touches it. `touching` is how many others touch it after the last step. `onEnter(fn)` runs `fn(other)` when the entity `other` starts to touch it, `onExit(fn)` when it touches it no more, also when it dies. An entity with several colliders counts once. The functions run after `physics:collision` and `onContact`, and stay for every life of a pooled actor. After `remove()`, a release or a despawn, `touching` is 0 and they do not run. A throw in one does what a throw in `onContact` does. `useCompoundCollider` also returns `colliders`: the handle of each shape, in the order of `colliderIds`.

```ts check
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { useBoxCollider } from "@gwenjs/physics3d";

export const PlateActor = defineActor(definePrefab([]), () => {
  const plate = useBoxCollider({ w: 2, h: 0.5, d: 2, sensor: true });
  plate.onEnter((other) => console.log("enter", other));
  plate.onExit(() => console.log("left on it", plate.touching));
});
```

### Events

`onContact` follows the life of its actor. `onAnyContact` returns a function that removes its callback.

#### onContact(callback)

```ts check
import type { Contact3D } from '@gwenjs/physics3d'
import type { EntityId } from '@gwenjs/schema'

declare function onContact(callback: (other: EntityId, contact: Contact3D) => void): void
```

`callback(other, contact)` runs when a solid contact of the actor starts, once per collider pair, whichever side the actor is on. Call it in an actor. Anywhere else it throws `CORE:OUTSIDE_ACTOR_CONTEXT`: a system or a scene uses `onAnyContact((a, b, contact) => {})`.

- `contact` is one reused object: `self` and `otherCollider` (collider ids), `otherGroup` (the group `otherCollider` has now, `undefined` with none), then `normalX`, `normalY` and `normalZ`, the unit normal toward the actor. On a floor `normalY` is above 0. Read it during the call: a dev build throws `PHYSICS:CONTACT_EXPIRED` later.
- An end does not call it: use `onContactEnd((other) => {})`. A sensor pair calls neither: use `onEnter` and `onExit` of the collider handle.
- A tilemap chunk has no entity: `onContact` does not run for it, `touching` counts it.
- A released actor hears nothing until its next life.

`physics:collision` and `getCollisionContacts()` give each start and end as a `CollisionContact`.

`coalesceEvents` is on by default. In one physics step, the events of one pair of colliders are merged: the first one is kept, and the last one when it is of the other kind. So `end, start, end` gives `end`. `onContact` runs at the starts that are left, and `onContactEnd` at the ends. `coalesceEvents: false` gives each crossing.

With `coalesceEvents: false`, a very fast body that crosses a sensor can start or end the same pair more than once in one step. `dedupeContactsByPair`, from `@gwenjs/physics3d`, keeps the first event of each kind: `end, start, end` gives `end, start`. This 3D helper compares both entities and both collider ids. Use it to react once per pair, never to know whether two bodies still touch. Only the last event of that pair in the full list (`getCollisionContacts()`) tells that. Read that list after the physics step: inside a collision or sensor handler it is empty.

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

## Physics Service

### usePhysics3D()

```ts check
import type { Physics3DAPI } from '@gwenjs/physics3d'

declare function usePhysics3D(): Physics3DAPI
```

Returns the runtime physics API for imperative operations. Call inside `defineSystem` or `defineActor`.

```ts check
import { usePhysics3D } from '@gwenjs/physics3d'
import type { EntityId } from '@gwenjs/schema'

declare const entityId: EntityId

const physics = usePhysics3D()
physics.applyImpulse(entityId, { x: 0, y: 500, z: 0 })
```

### Physics3DAPI Methods

| Method | Signature | Description |
|---|---|---|
| `applyImpulse` | `(entityId: EntityId, impulse: Partial<Vec3>) => boolean` | Apply an instantaneous linear impulse (N·s) |
| `applyAngularImpulse` | `(entityId: EntityId, impulse: Partial<Vec3>) => boolean` | Apply an instantaneous angular impulse |
| `addForce` | `(entityId: EntityId, force: Partial<Vec3>) => void` | Accumulate a continuous force for this step (N) |
| `addTorque` | `(entityId: EntityId, torque: Partial<Vec3>) => void` | Accumulate a continuous torque for this step (N·m) |
| `addForceAtPoint` | `(entityId: EntityId, force: Partial<Vec3>, point: Partial<Vec3>) => void` | Accumulate a force at a world-space point for this step (N) |
| `applyTorque` | `(entityId: EntityId, torque: Partial<Vec3>) => boolean` | Apply a torque for this step (N·m). `false` for a fixed body or no body |
| `setLinearVelocity` | `(entityId: EntityId, velocity: Partial<Vec3>) => boolean` | Override linear velocity (m/s) |
| `getLinearVelocity` | `(entityId: EntityId) => Vec3 \| undefined` | Read current linear velocity |
| `setAngularVelocity` | `(entityId: EntityId, velocity: Partial<Vec3>) => boolean` | Override angular velocity (rad/s) |
| `getAngularVelocity` | `(entityId: EntityId) => Vec3 \| undefined` | Read current angular velocity |
| `setGravityScale` | `(entityId: EntityId, scale: number) => void` | Override per-body gravity scale (`0` disables, `1` is normal) |
| `getGravityScale` | `(entityId: EntityId) => number` | Read current gravity scale for a body |
| `setKinematicPosition` | `(entityId: EntityId, position: Vec3, rotation?: Quat) => boolean` | Aim a kinematic body at a position. The body reaches it at the next step. Returns `false` when the entity has no body. Throws `PHYSICS3D:BODY_NOT_KINEMATIC` when the body is fixed or dynamic |
| `castRay` | `(origin: Vec3, direction: Vec3, maxDist: number, opts?) => RayHit \| null` | Cast a ray, returns nearest hit or `null` |

A force or a torque of the service (`addForce`, `addTorque`, `addForceAtPoint`, `applyTorque`) holds for one physics step. A frame runs zero, one or several steps. To hold a push, call the composable `applyForce` or `applyTorque` in `onUpdate`. A sleeping body wakes. A disabled body takes none.

```ts check
import { usePhysics3D } from '@gwenjs/physics3d'
import type { EntityId } from '@gwenjs/schema'

declare const entityId: EntityId

const physics = usePhysics3D()

// Jump
physics.applyImpulse(entityId, { x: 0, y: 300, z: 0 })

// Ground check
const hit = physics.castRay(
  { x: 0, y: 1, z: 0 },
  { x: 0, y: -1, z: 0 },
  1.1,
)
const isGrounded = hit !== null
```

The direction of a cast (`castRay`, `castShape`, `useRaycast`, `useShapeCast`) can have any length but zero: only its direction counts. `distance` and `maxDist` are in metres.

For a shape cast, `witnessA` is on the collider that was hit, in world space: the same as `point`. `witnessB` is on the moving shape, in its local space (before its rotation and position).

`castRay`, `castShape`, `overlapShape`, `useRaycast`, `useShapeCast` and `useOverlap` also take two filters:

- `groups`: the groups the query sees, as a `PhysicsGroup` or a list of them. `[]` is every collider.
- `ignore`: an entity whose body is skipped. A dead one, or one with no body, skips nothing.

A collider with no `group` is in every group: a query that names a group sees it.

No query takes `layer` or `mask`: both are type errors. With both `groups` and `mask`, `groups` is used, as a `mask` is never read. A composable reads `groups` once, at its call, and `ignore` at each step.

`projectPoint` takes `groups` too, and no `ignore`.

```ts check
import { defineCollisions, usePhysics3D, useRaycast } from '@gwenjs/physics3d'
import type { EntityId } from '@gwenjs/schema'

declare const self: EntityId
const Groups = defineCollisions({ ground: [] })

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

## Events

### physics3d:body-disabled

The plugin emits this hook after a step that disabled a body. The payload is `{ entity, reason }`. `reason` is `non-finite`, `out-of-bounds`, or `velocity`. The body stays registered. A query or `getBodyState` still answers. A dynamic body and a body Rapier quarantines are both included (`record_rapier_quarantine` in `crates/gwen-core/src/physics3d/world.rs`).

```ts check
import type { GwenEngine } from '@gwenjs/core'

declare const engine: GwenEngine

engine.hooks.hook("physics3d:body-disabled", ({ entity, reason }) => {
  // reason is "non-finite", "out-of-bounds", or "velocity"
  void entity;
  void reason;
});
```

`non-finite` means a dynamic translation or linear velocity is not finite, or Rapier quarantined the body, including a kinematic target that is not finite. `out-of-bounds` means a dynamic position sits outside ±1e7. `velocity` means a dynamic position after the clamp would pass ±1e7.

The default cap of 400 m/s slows a faster dynamic body. A step delta above 1 s is refused with `PHYSICS3D:INVALID_STEP_DELTA`.

## Errors

A rejected `@gwenjs/physics3d` WASM call throws a `GwenWasmError`. `code` starts with `PHYSICS3D:` or is `CORE:INVALID_SHARED_BUFFER`, and `exportName` is the WASM export. `cause` is the original error. A trap throws `GwenWasmPanicError` and poisons the bridge. These errors are not emitted on the [error bus](/advanced/error-bus).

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
    // A joint value was NaN or infinite
  }
}
```

| Code | Raised when |
|---|---|
| `NOT_INITIALIZED` | An export touches the world before it is initialized |
| `BODY_NOT_FOUND` | No rigid body is registered for the slot |
| `BODY_ALREADY_EXISTS` | The slot already has a body. The first body is kept |
| `INVALID_BODY_KIND` | Body kind is not 0 (fixed), 1 (dynamic) or 2 (kinematic) |
| `BUFFER_LENGTH_MISMATCH` | Parallel buffers of a bulk call differ in length |
| `COLLIDER_NOT_FOUND` | No collider is registered for the slot and collider id |
| `COLLIDER_ALREADY_EXISTS` | The collider id is already registered for the slot |
| `INVALID_SHAPE` | Shape data cannot build a collider (mesh index out of range, heightfield too small or wrong sample count, convex hull with fewer than 4 points or degenerate) |
| `INVALID_MESH_BUFFER` | A mesh positions or indices length is not a multiple of 3 |
| `INVALID_COMPOUND` | A compound buffer length is not a multiple of 12, or a part has an unknown shape |
| `BVH_LOAD_FAILED` | A baked BVH is too short, has a bad header, was baked for another Rapier version, or does not decode to a valid mesh |
| `INVALID_COLLIDER` | A size, radius, offset, density, material number or skin width is NaN, infinite, negative or too large, or a shape kind is unknown |
| `JOINT_NOT_FOUND` | No joint is registered for the joint id |
| `INVALID_JOINT` | A joint anchor, axis, spring value, motor value or limit is NaN or infinite |
| `CHARACTER_CONTROLLER_NOT_FOUND` | No character controller is registered for the slot |
| `CHARACTER_CONTROLLER_LIMIT_REACHED` | All 32 character controller slots are in use |
| `NAVGRID_NOT_INITIALIZED` | A path query ran before the navigation grid was uploaded |
| `INVALID_NAVGRID` | A grid dimension is zero, the cell count overflows, the grid is above 64 cubed, or the number of cell bytes differs from the cell count |
| `INVALID_PATH_REQUEST` | A path coordinate is not finite or is past the accepted bound, or the cell size or origin puts a waypoint past f32 |
| `INVALID_QUERY` | A ray or point coordinate is not finite or sits outside ±1e7, a direction is not finite or is zero, or a max distance is not finite or is negative |
| `INVALID_STEP_DELTA` | A step `delta` is not finite or sits outside 0 to 1. The world is unchanged |

`findPath3D` is the one exception: with no navigation grid uploaded it returns an empty array of `PathWaypoint3D` instead of throwing `NAVGRID_NOT_INITIALIZED`.

A bulk read whose output pointer is not a live shared buffer throws `CORE:INVALID_SHARED_BUFFER`.

## Vite Integration

### physics3dVitePlugin(options?)

```ts check
import type { Plugin as VitePlugin } from 'vite'
import type { GwenPhysics3DPluginOptions } from '@gwenjs/physics3d/module'

declare function physics3dVitePlugin(options?: GwenPhysics3DPluginOptions): VitePlugin
// import { physics3dVitePlugin } from '@gwenjs/physics3d/module'
```

Build-time Vite plugin. It is **auto-registered** by the `@gwenjs/physics3d` module — no manual registration is needed in most projects. Configure it via the `vite` key in the module options.

```ts check
interface GwenPhysics3DPluginOptions {
  bvhPrebake?: boolean // default: false — pre-bake BVH for mesh collider paths
}
```

The plugin does one build-time job. The physics3d module registers no layer inlining unit. A manual Vite config needs the physics module and `gwen()` in the Vite config.

**BVH pre-baking** (opt-in) — `useMeshCollider('./terrain.glb')` (a `../` path too, or `useMeshCollider(path)` with `const path = './terrain.glb'` in scope) is rewritten to `useMeshCollider({ __bvhUrl: import.meta.env.BASE_URL + "bvh-<hash>.bin" })`. The other keys of the second argument are kept; `mesh` is consumed. The build emits that file at the root of the output directory, and `import.meta.env.BASE_URL` is Vite's resolved `base`, so the url honours `base`. Dev serves the same bytes from memory. The module registers the unit `physics3d:bvh-prebake` when `vite.bvhPrebake` is true. An absent file or a failed bake throws `PHYSICS3D:BVH_PREBAKE_FAILED`. The package ships the bake tool in its `dist`, and the build loads it at the first bake: there is nothing to build. A tool that cannot start throws `PHYSICS3D:BVH_PREBAKE_FAILED` too: the message says so and `cause` holds the load error. Install `@gwenjs/physics3d` again. A failed start is not kept, so the next bake tries again. A call the transform does not rewrite (the option is off, a path held in anything but a literal or a `const` string binding, variable options, a spread, a computed key, a `mesh` that is not a string literal or is repeated) stays in the code and throws when it runs, as described under `useMeshCollider`. `useConvexCollider` is not rewritten.

:::tip BVH pre-bake workflow
Enable `bvhPrebake: true` (via `vite.bvhPrebake` in module config) for large terrain meshes. The BVH is compiled once at build time and served as a binary asset, so raycast initialisation at runtime is nearly instant — no per-frame BVH rebuild cost.
:::

### gwenPhysics3DOptimizerPlugin(options?)

```ts check
import type { Plugin as VitePlugin } from 'vite'
import type { GwenPhysics3DOptimizerOptions } from '@gwenjs/physics3d/module'

declare function gwenPhysics3DOptimizerPlugin(options?: GwenPhysics3DOptimizerOptions): VitePlugin
// import { gwenPhysics3DOptimizerPlugin } from '@gwenjs/physics3d/module'
```

Opt-in Vite plugin named `gwen:physics3d-optimizer`. It warns when `physics.castRay`, `physics.castShape` or `physics.overlapShape` is called inside `onUpdate`, `onBeforeUpdate` or `onAfterUpdate`, and points to `useRaycast`, `useShapeCast` or `useOverlap`. It never changes the source. It is not registered by the module: add it to the Vite config. It moved from `@gwenjs/vite` (see its Migration section).

```ts check
interface GwenPhysics3DOptimizerOptions {
  mode?: 'warn' // default: 'warn'
  debug?: boolean // default: false — also log each warning to the console
  extensions?: string[] // default: ['.ts', '.tsx']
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

A module that names one of the three methods and has a syntax error fails the build with `VITE:TRANSFORM_PARSE_FAILED`.

## Type Definitions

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
  coalesceEvents?: boolean // merges per pair of colliders and per step; false: each crossing
  maxLinearVelocity?: number
  vite?: {
    bvhPrebake?: boolean
  }
}
```

Throughout this page, vector and rotation shapes are `Vec3` and `Quat` from `@gwenjs/math`, and entity ids are `EntityId` from `@gwenjs/schema`.

### QualityPreset

```ts check
type QualityPreset = 'low' | 'medium' | 'high' | 'esport'
```

### `DynamicBodyOptions<"3d">`

Fields copied onto the body: `mass?`, `gravityScale?`, `linearDamping?`, `angularDamping?`, `ccdEnabled?`, `initialPosition?` (`Partial<Vec3>`), `initialRotation?` (`Partial<Quat>`), `initialLinearVelocity?`, `initialAngularVelocity?`, `fixedRotation?`, `quality?` (`QualityPreset`). A body has no `layer` and no `mask`: put a `group` on each collider. `material` and `isSensor` are on the type and are not applied. There is no `restitution` field.

### ColliderHandle3D

No composable returns `ColliderHandle3D`; the type stays exported: `colliderId` and `remove()`. `useHeightfieldCollider` returns a `HeightfieldColliderHandle3D`: a `BodyCollider` with `update()`. `update(heights)` copies the heights, keeps `colliderId`, `enabled`, the material and the filter, and does nothing after `remove()`. With no body in the world (in the factory, or while off) the heights are not checked: the next build throws `PHYSICS3D:INVALID_SHAPE` or `INVALID_COLLIDER`. In the world, refused heights throw the same codes and the collider is out of the world until a good `update()`, or a next build with the last good heights. `useMeshCollider` returns a `MeshColliderHandle3D`: a `BodyCollider` with `status`, `ready`, `abort()` and `rebuild()`. `useCompoundCollider` returns a `CompoundColliderHandle3D`: `colliderIds` and `remove()`, plus `colliders`.

`useBoxCollider`, `useSphereCollider`, `useCapsuleCollider` and `useConvexCollider` return `BoxColliderHandle`, `SphereColliderHandle`, `CapsuleColliderHandle` and `ConvexColliderHandle3D`. Each of those names is `BodyCollider`: `colliderId`, `isSensor`, `enabled`, `setMaterial`, `setGroup`, `remove()`, `touching`, `onEnter`, `onExit`.
