---
title: "@gwenjs/physics-core"
description: Shared physics types, collision groups and collision-event readers for both dimensions.
---

# @gwenjs/physics-core

`pnpm add @gwenjs/physics-core`

One declaration of a collider option, a sensor state and a collision group. `@gwenjs/physics2d` and `@gwenjs/physics3d` adapt this package. They do not declare those shapes again.

```ts check
import { defineCollisions } from '@gwenjs/physics-core'
import type { KinematicBodyOptions } from '@gwenjs/physics-core'

const Groups = defineCollisions({
  player: ['ground', 'enemy'],
  enemy: ['ground'],
  ground: [],
})
const name: string = Groups.player.name
// A table of your game links to a group of another table, given as a value.
const Game = defineCollisions({ crate: [Groups.ground, 'crate'] })

const pose: KinematicBodyOptions<'2d'> = {
  initialPosition: { x: 0, y: 2 },
  initialRotation: 0,
}
```

`StaticBodyOptions<D>` and `DynamicBodyOptions<D>` are declared here, with `D` either `'2d'` or `'3d'`. The 3D collider options (`BoxColliderOptions<'3d'>`, `SphereColliderOptions<'3d'>`, `CapsuleColliderOptions<'3d'>`) also carry `friction` and `restitution`. The 2D `BoxColliderOptions<'2d'>`, `SphereColliderOptions<'2d'>` and `CapsuleColliderOptions<'2d'>` carry `sensor`, `friction`, `restitution` and `oneWay`, and have no `isSensor` and no `material`. `@gwenjs/physics2d` re-exports the two body types and does not declare them: write `StaticBodyOptions<'2d'>` and `DynamicBodyOptions<'2d'>`.

## Collision groups

`defineCollisions` takes a table: each key is a group, its list names the groups it touches. The example at the top of the page builds two.

- `Groups.player` is a frozen `PhysicsGroup`, a value you pass to a collider or a query. It shows `name` only.
- A list holds keys of its own table, and groups of other tables, given as values. A name of another table given as text is a type error.
- One side of a link is enough, and it changes nothing in the other table. A group touches itself only when it lists itself.
- A link is not membership. A `crate` that lists `Kit.ground` rests on that ground, but the hero of the kit passes through the crate, and a query on `Kit.ground` does not see it.
- A collider with no group meets every group, one with an empty list included.
- `linkGroups(a, b)` links two groups of tables you do not own, so that they touch. `@gwenjs/physics2d` and `@gwenjs/physics3d` export it. Call it before the bodies are made: a collider made before keeps what it had, until `setGroup` with the same group. A second call adds nothing, `linkGroups(a, a)` makes a group touch itself, and a value that is not a group throws `PHYSICS:INVALID_COLLISION_GROUPS`.
- In dev, with the module of `@gwenjs/physics2d` or `@gwenjs/physics3d`, a `linkGroups` call you remove takes its link with it, without a page load. A link that a table lists, or that another file makes, stays. A production build ships none of this. Four limits:
  - One side of a link is enough and a collider keeps its filter: a body made later still meets a collider made while the link existed, until `setGroup` with the same group on that collider, or until the collider is made again.
  - The link belongs to the file that writes `linkGroups`. A file that no longer runs (deleted, or its import removed) keeps its links until the page is loaded again.
  - A call inside a function is lost when its file reloads, until the function runs again.
  - A call written in a `.vue` or `.svelte` file keeps its link until the page is loaded again: only JavaScript and TypeScript files are followed.
- A name that is not a key is a type error. It throws `PHYSICS:INVALID_COLLISION_GROUPS` at run time, as a table of more than 32 groups does.

A world holds 32 groups, of any tables:

- A group takes its place at its first use in the world, by a collider or a query. A collider also gives one to the groups its group lists.
- The 33rd group throws `PHYSICS:INVALID_COLLISION_GROUPS`, which names the 32 others. A call refused for any reason takes no place, save a mesh whose load (download or worker build) fails later. Each world counts apart.
- In a dev build, a module run again by a hot reload keeps the places of its groups: a group is known by its file, the rank of the call in the file and its name. A production build knows the object. A runtime without `Error.captureStackTrace` does not keep the groups.
- A `useRaycast`, `useShapeCast` or `useOverlap` whose setup succeeded keeps its places, even if a later frame is refused.

`getColliderGroup(engine, entityId, colliderId)` returns the group that collider of `entityId` has now in `engine`, or `undefined` with none. A dimension that makes a contact of its own reads `otherGroup` with it: `onMeet` of the 2D and 3D characters does. `createMeets(ownership, size, contactOf)` is for a dimension too: it keeps who a character was told it met, and calls its callbacks. A game calls `onMeet`.

## Stale entity

`PhysicsStaleEntityError` is the one class a physics call throws when its entity is not alive. It carries `code`, `entityId` and `operation`, and its message is `<operation> rejected a stale entity.` The dimension gives the code. Physics2D throws it with code `PHYSICS2D:STALE_ENTITY`, Physics3D with `PHYSICS3D:STALE_ENTITY`. Read `code` to tell the dimension.

`guardOwner(ownership, engine, id, operation, ErrorClass)` returns the slot of the body `id` owns, returns `undefined` for a live entity with no body, and throws `new ErrorClass(id, operation)` when the entity is dead. Slot 0 is a valid slot: test the result against `undefined`. `isStaleEntity(engine, id)` is false when `engine` is `null`. `ownsBody` and `ownerOf` read the owner record (`BodyOwnership`).

## Events

`readCollisionEvents` fills a caller-owned pool. It writes every field of an entry at each read and deletes none: an absent one is `undefined`. Test `event.sensor !== undefined`, not `"sensor" in event`.

In every layout, bit 3 (value 8) of `flags` says the pair is a sensor pair, on a start and on an end: the event then has `sensor: true`; otherwise `sensor` is `undefined`.

Stride 16: flags `u32` at +8, collider ids `u16` at +12 and +14. An id of `0xffff` is absent.

Stride 44 is the live 2D layout: collider ids `u32` at +8 and +12, flags `u8` at +16, then the normal as two `f32` at +20 and +24, the side `u8` at +17, the point as two `f32` at +28 and the velocity as two `f32` at +36. An id of `0xffffffff` is absent. The event's `normal` is `{ x, y, z }` with `z` 0, in world space, from A to B. It is all zero for a sensor pair and an ended contact. The reader makes the object once per pool entry and writes it again on the next read. Stride 28 is the start of the same record, without side, point and velocity, and stays readable.

With stride 44 or 60 the event also has `hit`, a `PackedHit` seen from A: `side`, the side of A that B is on, `otherSide`, the side of B that A is on, the normal from A to B (for a sensor pair too, read from the boxes), the point in world units and the velocity of B minus that of A at it, in world units per second. In 2D, the side codes are 1 top, 2 bottom, 3 left and 4 right. In 2D, top is +Y with a negative `gravity.y`, else -Y. The side of a sensor pair is read from the boxes of the step that starts it: when one box holds the other on each axis, it depends on the frame. In 2D, with level middles on both axes it follows the larger velocity, vertical on a tie. `normalZ`, `pointZ` and `velocityZ` are 0 in 2D. All of `hit` is zero for an ended contact. The reader makes it once per pool entry too. A layout without it gives `hit: undefined`.

Stride 20 is the same record without the normal. A layout with no normal gives `normal: undefined`.

Stride 60 with `flagsAt: 8` is the live 3D layout: flags `u32` at +8, collider ids `u32` at +12 and +16, the normal as three `f32` at +20, the point as three `f32` at +32, the velocity as three `f32` at +44, then `side` and `otherSide` as `u8` at +56 and +57. An id of `0xffffffff` is absent. The event's `normal` follows the same rules as in 2D, and it has `hit` too.

In 3D, `hit.side` is in the frame of A's body and `hit.otherSide` in the one of B's, so two bodies turned apart need not read opposite sides. The codes are 1 top (+Y), 2 bottom, 3 left (+X), 4 right, 5 front (+Z) and 6 back. Gravity does not swap top and bottom. The normal, the point and the velocity are in the world. A sensor pair is read from the boxes of both shapes in the frame of each body, and from the surface it meets when one is a mesh or a heightfield. With level middles it goes against the larger velocity, Y then Z then X on a tie; at rest A reads top and B bottom. In the local mode of the 3D adapter, without WASM, `normal` and `hit` are all zero.

Stride 32 with `flagsAt: 8` is the start of the same record, up to the normal: it stays readable, and gives `hit: undefined`.

Stride 20 with `flagsAt: 8` is the 3D record without the normal.

A count of 0 writes nothing. A count past the pool stops at the pool.

## Callbacks

`onContact((other, contact) => {})` is for an actor factory. Outside an actor, `onContact` throws `CORE:OUTSIDE_ACTOR_CONTEXT`: a system or a scene uses `onAnyContact`. It runs once for each solid collider pair of the actor that starts, with the other entity. `contact` is seen from the actor: `self` is its collider, and the normal points toward it. A released actor hears nothing until its next life. A sensor pair never calls it: use `onEnter` and `onExit` on the collider handle of an actor. For a sensor made by the service, use the hook `physics:sensor:changed`.

### Every contact start, and the ends of an actor

`physics2d` and `physics3d` export `onAnyContact((a, b, contact) => {})`, for a system or a scene, and `onContactEnd((other) => {})`, for an actor factory. Both are auto-imports.

`onAnyContact` runs once for each collider pair that starts, for every entity of the engine. It returns a function that removes the callback. The end of the system, scene or actor that subscribed removes it too. Like `onContact`, it is not silenced while its owner is paused. A callback removed during a contact is not called again. A callback added during a contact hears from the next one.

`onContactEnd` runs once for each solid collider pair of the actor that ends: two pairs with one `other` give two calls. `other` can be dead. The end also comes after `remove()` or `enabled = false` on a collider of the actor, and for a body made by the service. The callback lives from one pool life to the next: a released or despawned actor hears nothing. Outside an actor factory it throws `CORE:OUTSIDE_ACTOR_CONTEXT`.

Made in the `enter` of a `useStates()` state, an `onContact` or an `onContactEnd` ends with the state. A contact that begins in one state and ends in the next does not call the `onContactEnd` of the first: to hear it, subscribe in the factory.

A sensor pair calls neither. A tilemap chunk has no entity: a contact with one calls neither. Order: `physics:collision`, then `onContact` and `onAnyContact` of one pair, then those of the next pair, then `onEnter` / `onExit`. A pair that ends calls `onContactEnd` at its turn. A callback that throws isolates the physics plugin, as in `onContact`.

`contact` is **one object, reused for every contact**. Read it during the call, and copy what you keep. In a dev build, a later read throws `PHYSICS:CONTACT_EXPIRED`. A production build has no check. `otherGroup` alone is looked up at each read: after a `setGroup` in an earlier callback it gives the new group, after a removal `undefined`.

| Field | Type | Meaning |
| --- | --- | --- |
| `self` | `number \| undefined` | Collider id of `a` |
| `otherCollider` | `number \| undefined` | Collider id of `b` |
| `otherGroup` | `PhysicsGroup \| undefined` | Group `otherCollider` has now, `undefined` with none |
| `normalX`, `normalY` | `number` | Unit normal, toward `a` |
| `normalZ` | `number` | 3D only |

The type is `Contact2D` in `physics2d` and `Contact3D`, which extends it, in `physics3d`. In 2D, `y` goes down: a box on a floor gets `normalY` under 0. In 3D it gets `normalY` over 0.

## Module

`definePhysicsModule` builds a module from a `PhysicsModuleDefinition`. Its `setup` registers the plugin declaration with the resolved options, copies the auto-imports in the given order, and adds the Vite plugin built from those options. `coreBuild` is required and is copied to `meta.coreBuild`: physics2d passes `{ id: "physics2d" }`, physics3d `{ id: "physics3d" }`. The helper adds no default and checks nothing; `defineGwenModule` rejects an empty id. `defaults` and `validate` stay the objects the caller passed. An empty name is rejected with code `KIT:MODULE_INVALID`.

## Plugin

`createPhysicsPlugin` builds a plugin from a `PhysicsAdapter`. `setup` stores `api` under the service key and routes `entity:destroy`, `engine:before-update` and `engine:update` to that adapter. `beginFrame`, when the adapter has one, runs on every `engine:before-update`. `step` runs only when `dt > 0`. On `engine:update` the plugin reads `eventView`. No view, or a count of 0, emits nothing. Otherwise sensor transitions run first, each one calling the `physics:sensor:changed` hook. At the first transition of a frame the plugin asks, with `callHookWith`, if that hook has a listener, and with one calls it with `callHook`: a `beforeEach` or `afterEach` spy sees that transition twice. With no listener, the later transitions of the frame call nothing. When the resolved contact list is empty, the plugin calls neither `physics:collision`, nor `onContacts`, nor `onContactsLazy`, nor a contact callback. Sensor transitions of that frame still run. When the list is not empty, the order continues with the `physics:collision` hook, `onContacts`, `onContactsLazy`, then the contact callbacks pair by pair, then `onEnter` / `onExit`. The contact list is built only for a consumer, at most once per frame: a listener of `physics:collision`, an adapter with `onContacts`, or a call of the function `onContactsLazy` received. All of them share the same objects, and a list you keep never changes. The plugin asks with `callHookWith` if the hook has a listener, then runs the listeners with `callHook`. A `beforeEach` or `afterEach` spy sees the question, with an empty frozen list. With a listener it then sees the call itself, with the contacts: two calls per frame. An adapter that needs the contacts only on demand declares `onContactsLazy` in place of `onContacts`; it drops the function at its next `eventView`. The 3D adapter does: `getCollisionContacts` builds the list at its first call. An enter fires when `isActive` flips from false to true. An exit fires when it flips from true to false. The engine holds one count per entity and sensor id. `update` and the dispatch step that count and set `isActive` to `count > 0`. An end with no count kept stores nothing. The count never drops below 0. An id `resolveSensorId` does not accept does not change that sensor. Destroying an entity forgets that entity's sensor counts. No exit and no `physics:sensor:changed` is fired for it. A rejected `physics:collision` handler is reported on the engine error bus with code `CORE:PLUGIN_RUNTIME_ERROR` and the plugin name as source. `makeAdapter` receives the engine's `PhysicsSensorTracker`. `setup` starts it from no count, so a plugin used again reads 0. There is no `@gwenjs/physics-core/testing` entry: read a count with the service's `getSensorState`, or through the tracker given to `makeAdapter`. `set` stores `contactCount` and `isActive` as given, including `isActive: true` with `contactCount: 0` and `isActive: false` with a count above 0. `read` returns that pair. `update` steps the same count as the dispatch and emits nothing. `set` emits nothing. `teardown` clears that engine's contact callbacks, then calls `dispose`. A second `teardown` does not clear callbacks registered after the first, and does not call `dispose` again. A throw from the adapter factory is the error `engine.use` rejects with.

## Migration

Names that landed with the shared physics layer. Hook order, the empty-contact rule, and `set` stay in [Plugin](#plugin) and [Callbacks](#callbacks).

| Kind | Old | New |
| --- | --- | --- |
| export | `RigidBodyType`, `BODY_TYPE` (2D), `Physics3DBodyKind` (3D) | `BodyKind`, `BODY_KIND_CODE` (`@gwenjs/physics-core`) |
| export | `PhysicsQualityPreset`, `Physics3DQualityPreset`, `QUALITY_PRESETS` | `QualityPreset`, `QUALITY_PRESET_CODE` (`@gwenjs/physics-core`) |
| export | `Physics3DVec3`, `Physics3DQuat`, `Physics3DEntityId` | `Vec3`, `Quat` (`@gwenjs/math`), `EntityId` (`@gwenjs/schema`) |
| export | `Physics3DCollisionContact`, `Physics3DSensorState` (3D). The 2D declarations used those contact and sensor names. | `CollisionContact`, `SensorState` (`@gwenjs/physics-core`) |
| export | `ContactEvent` (2D), `ContactEvent3D` | removed. The payload is `CollisionContact` (`@gwenjs/physics-core`) |
| export | `Physics2DStaleEntityError` (2D) | `PhysicsStaleEntityError` (`@gwenjs/physics-core`). The code is PHYSICS2D:STALE_ENTITY |
| export | `Physics3DStaleEntityError` (3D) | `PhysicsStaleEntityError` (`@gwenjs/physics-core`). The code is PHYSICS3D:STALE_ENTITY |
| export | `StaticBodyHandle3D`, `DynamicBodyHandle3D`, `KinematicBodyHandle3D`, `BoxColliderHandle3D`, `SphereColliderHandle3D`, `CapsuleColliderHandle3D` (3D) | `StaticBodyHandle`, `DynamicBodyHandle`, `KinematicBodyHandle`, `BoxColliderHandle`, `SphereColliderHandle`, `CapsuleColliderHandle` (`@gwenjs/physics3d`). The other 3D handles keep their 3D suffix |
| export | `CircleColliderHandle` (2D) | `SphereColliderHandle` (`@gwenjs/physics2d`) |
| option | `membershipLayers` / `filterLayers` (2D collider), `layers` (3D collider, compound collider, bulk static boxes, and spatial query bitmask) | `group`, a group of `defineCollisions`, on a collider; `groups`, a group or a list of them, on a spatial query |
| option | `materialPreset` (3D) | `material`, a string |
| option | `initialAngle` (2D kinematic) | `initialRotation` |
| option | prefab field `initialVelocity` with components vx and vy (2D) | `initialLinearVelocity` |
| option | a numeric gravity plus `gravityX` (2D) | `gravity` as a partial `Vec2` |
| option | 3D config `layers` typed as a list of strings | removed. Declare the groups with `defineCollisions` |
| option | `BoxColliderOptions.d` (2D) | removed |
| hook | `physics3d:collision`, `physics3d:sensor:changed` | `physics:collision`, `physics:sensor:changed` |
| hook | `physics3d:step`, `physics3d:collisionStart`, `physics3d:collisionEnd` (never fired) | removed |
| key | prefab extension `physics` (2D) | `physics2d` |
| signature | `addBoxCollider` / `addBallCollider` taking a body handle first (2D) | the first argument is `entityId` |
| signature | `createPhysicsKinematicSyncSystem` as a plain object | a `definePlugin` value. It needs the `physics2d` or `physics3d` service, or `engine.use` rejects `CORE:PLUGIN_DEPENDENCY_MISSING` |

### Behaviour changes

| Topic | What changed |
| --- | --- |
| 2D step | No step when `dt` is NaN, or is 0 or negative. A delta above 1 s, `Infinity` included, throws `PHYSICS2D:INVALID_STEP_DELTA`. |
| 3D force | `applyForce` stores the force and applies it once per frame as force times `dt`. |
| 2D force | A force is dropped when `dt` is not finite or not above zero: `applyImpulse` is not called with a zero impulse, and the sum is cleared. |
| 2D `applyForce` | On a disabled body `applyForce` does nothing, as in 3D. A force added while disabled no longer reaches the body after `enable()`. |
| 2D leftover force | A leftover force, not sent by a frame yet, is dropped at `disable()` and at a pool release. It is not applied after `enable()`. |
| 3D filters | A collider `group` takes effect. |
| 3D material | An unknown material name throws `PHYSICS3D:UNKNOWN_MATERIAL`. |
| 2D contacts | A frame with no owned contact emits no `physics:collision`. See [Plugin](#plugin). |
| 3D order | Sensor transitions run before `physics:collision` and `onContact`. Sensor transitions still run on a frame with no owned contact. See [Plugin](#plugin). |
| `onContact` entities | `contact.entityA` / `contact.entityB` -> `other`: `onContact((other, contact) => {})`. |
| `onContact` filter | The second argument `entityId` -> `onAnyContact((a, b, contact) => {})`, for a system or a scene: `onContact` now throws outside an actor. |
| `onContact` end | `started: false` -> `onContactEnd((other) => {})`. |
| `onContact` sensor | `onContact` on a sensor -> `onEnter` / `onExit`. |
| 3D readback | `getCollisionContacts` is empty inside collision and sensor handlers. |
| Contact list | Built only for a consumer. A spy of `physics:collision` sees an empty list, then, when the hook has a listener, the contacts. See [Plugin](#plugin). |
| Sensor hook | With nobody listening, one `physics:sensor:changed` call per frame. With a listener, a spy sees the first transition of a frame twice. See [Plugin](#plugin). |
| Event fields | `readCollisionEvents` writes `undefined` in place of deleting a field. 2D `CollisionEvent` collider ids are typed `number \| undefined`. `"sensor" in event` is now always true: test `event.sensor !== undefined`. |
| 2D disabled body | `physics2d:body-disabled` fires only when the plugin has a current engine, as in 3D. With no engine, the disabled bodies of that step are drained and dropped: no hook call, no error-bus report. |
| Teardown | `teardown()` outside an engine does not throw. |
| Tracker | `PhysicsSensorTracker` gains `set`. See [Plugin](#plugin). |
| Sensor calls | `onSensorEnter` and `onSensorExit` are removed. Use `handle.onEnter` and `handle.onExit` on the collider handle of an actor. For a sensor made by the service, use the hook `physics:sensor:changed`. See [Callbacks](#callbacks). |
| Sensor list | `createSensorRegistry` and the type `SensorRegistry` are removed. The replacements are those of the row above. |
| Vite | The Vite plugin factories are imported from the package `module` entry. |
| Speed cap | The default `maxLinearVelocity` is 400 metres per second. |
