---
title: Physics 2D Composables
description: Composable-first API for 2D rigid body physics in GWEN using Rapier2D.
---

# Physics 2D Composables

**Package:** `@gwenjs/physics2d`

Physics composables are composable functions called inside `defineActor()` that add rigid body dynamics and collision to actors. They work seamlessly with the scene graph—each actor gets its own physics body, and events like collisions are dispatched per-entity.

```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { useBoxCollider, useCapsuleCollider, useDynamicBody } from "@gwenjs/physics2d";
import type { CapsuleColliderHandle, DynamicBodyHandle } from "@gwenjs/physics2d";

const Position = defineComponent({
  name: "DocsPhysics2dComposablePos",
  schema: { x: Types.f32, y: Types.f32 },
  defaults: { x: 0, y: 0 },
});

const CratePrefab = definePrefab([{ def: Position, defaults: { x: 0, y: 0 } }]);

export const CrateActor = defineActor(CratePrefab, () => {
  const body: DynamicBodyHandle = useDynamicBody({ mass: 1, fixedRotation: true });
  useBoxCollider({ w: 50, h: 50 });
  void body;
});

export const ZoneActor = defineActor(CratePrefab, () => {
  const zone: CapsuleColliderHandle = useCapsuleCollider({ radius: 20, height: 60 });
  void zone;
});
```

## Module Configuration

All options are passed in the module call in `gwen.config.ts`:

```typescript
// gwen.config.ts
import { defineConfig } from '@gwenjs/app'
import physics2d from '@gwenjs/physics2d/module'

export default defineConfig({
  modules: [
    physics2d({
      pixelsPerMeter: 50,
      qualityPreset: 'medium',
    }),
  ],
})
```

| Option | Type | Default | Description |
|---|---|---|---|
| `pixelsPerMeter` | `number` | `50` | World units in one metre, per world. Every length, speed and force is in world units (pixels at zoom 1), not metres. Finite and above 0. `usePhysics2D().pixelsPerMeter` reads it, read-only |
| `gravity` | `{ x?: number; y?: number }` | `{ x: 0, y: +490.5 }` | Gravity in world units per second squared: 9.81 × `pixelsPerMeter` on Y. An axis left out is 0 on X |
| `maxLinearVelocity` | `number` | `20000` | Linear speed cap in world units per second (400 × `pixelsPerMeter`). Also Rapier's per-substep cap. A faster dynamic body is scaled and stays enabled |
| `suspectWarnings` | `boolean` | `true` | `false` turns off the dev warnings `PHYSICS2D:SUSPECT_COLLIDER_SIZE`, `PHYSICS2D:SUSPECT_GRAVITY`, `PHYSICS2D:TRANSFORM_OWNED_BY_BODY` and `PHYSICS2D:TILEMAP_KEY_SHARED` for this world. See [world units](/api/physics2d#world-units) |
| `maxEntities` | `number` | `10_000` | Max physics entities |
| `qualityPreset` | `'low' \| 'medium' \| 'high' \| 'esport'` | `'medium'` | Physics quality preset |
| `eventMode` | `'pull' \| 'hybrid'` | `'pull'` | Collision event read mode |
| `coalesceEvents` | `boolean` | `true` | Merges the events of one pair of colliders in one physics step: the first, and the last one when it is of the other kind. `false` gives each crossing |
| `ccdEnabled` | `boolean` | auto | Continuous collision detection (default: on at `'high'`/`'esport'`). A fast body already stops at static bodies; the option also stops it at kinematic and dynamic ones. The option of a body wins. Two fast dynamic bodies that both take the world option pass through each other, like two bodies with their own `ccdEnabled: true`. Fast: more than half its thickness in one step |
| `debug` | `boolean` | `false` | Enable debug renderer |

:::tip Vite plugin
`physics2dVitePlugin` is removed. A manual Vite config needs the physics module and `gwen()` in the Vite config.
:::

## One level with its own gravity

`useGravity(options)` gives the world the gravity of a scene. Call it in the `defineScene` factory.

```ts check
import { useHook } from "@gwenjs/core";
import { defineScene } from "@gwenjs/core/scene";
import { useGravity } from "@gwenjs/physics2d";

export const Moon = defineScene("docs-physics2d-moon", () => {
  const gravity = useGravity({ y: 80 }); // world units per second squared

  // Later, when something enters a sensor: everything now falls up.
  useHook("physics:sensor:changed", (_entity, _sensor, state) => {
    if (state.isActive) gravity.set({ y: -80 });
  });
});
```

- The options are `{ x?, y? }`, in world units per second squared. An axis left out is the one of `gravity` in the config, for `set` too: `set` gives a whole value.
- The gravity holds from the `onEnter` of the scene until it is left. A scene kept asleep gives it back, and takes it again when it wakes.
- The scene entered last wins. An overlay with its own gravity hides the one of the scene under it until it closes. With no scene left, the config applies.
- A kinematic hero adds its own gravity: pass the same number to both.
- `gravityScale` still multiplies.
- A one-way platform and a character follow the sign of Y. With gravity up, a one-way platform holds its under side, and a character stands under ceilings. With a gravity of 0 on Y, a one-way platform holds its +Y side, as with the config.
- A number that is not finite throws [`PHYSICS2D:INVALID_GRAVITY`](/api/physics2d#usegravity-options).

## Rapier 0.36

Rapier clamps linear speed after each solver substep. The default cap is 400 × `pixelsPerMeter` world units per second (20000 at 50). `maxLinearVelocity` sets GWEN's cap and that Rapier cap (`set_max_linear_velocity` in `crates/gwen-core/src/physics2d/world.rs` and `crates/gwen-core/src/physics3d/world.rs`). A new 2D world starts at 400 times its length unit, a 3D world at 400 (`DEFAULT_MAX_LINEAR_VELOCITY` in `crates/gwen-core/src/physics2d/world.rs` and `crates/gwen-core/src/physics3d/world.rs`). A value that is not finite, or that is zero or negative, is refused and both caps stay.

A body falls asleep after half a second below the sleep threshold (`default_time_until_sleep` in `rapier3d-0.36.1/src/dynamics/rigid_body_components.rs`, test `a_resting_box_sleeps_after_half_a_second` in `crates/gwen-core/tests/physics3d_rapier_036.rs`). An island sleeps once every body in it is eligible (test `an_island_sleeps_only_when_every_body_is_eligible` in `crates/gwen-core/tests/physics3d_rapier_036.rs`).

With one CCD substep, a fast dynamic box does not pass through a thin fixed wall even when its own CCD flag is off (test `low_preset_does_not_tunnel_a_fast_box` in `crates/gwen-core/tests/physics2d_rapier_036.rs`). The Low preset keeps that one substep (`solver_config` in `crates/gwen-core/src/physics_common/quality.rs`). Zero substeps turns this CCD off, and the same box passes the wall (test `ccd_off_with_zero_substeps_tunnels` in `crates/gwen-core/src/physics2d/world.rs`).

Extra solver iterations add substeps for the whole island that contains the body. In 2D, `additionalSolverIterations` is stored at 16 or below (`additionalSolverIterations` in `packages/physics2d/src/types/api.ts`, `MAX_BODY_ADDITIONAL_SOLVER_ITERATIONS` in `crates/gwen-core/src/physics2d/world.rs`). In 3D, `set_body_solver_iterations` uses the same cap of 0–16 (`MAX_BODY_ADDITIONAL_SOLVER_ITERATIONS` and `set_body_solver_iterations` in `crates/gwen-core/src/physics3d/world.rs`). 0 adds no extra substeps. 17 and above are stored as 16. The physics3d plugin invokes `physics3d_set_body_solver_iterations` only when the mapped count is above 0 (`QUALITY_ITER_MAP` in `packages/physics3d/src/plugin/body-management.ts`).

## The Basics

Declare physics inside `defineActor()` — once per actor type. Composables read actor context automatically.

```ts
import { defineActor, definePrefab } from '@gwenjs/core/actor'
import { onUpdate } from '@gwenjs/core/system'
import { onContact, useBoxCollider, useDynamicBody } from '@gwenjs/physics2d'

const PlayerPrefab = definePrefab([{ def: Position, defaults: { x: 0, y: 0 } }])

export const PlayerActor = defineActor(PlayerPrefab, () => {
  useDynamicBody({ gravityScale: 1 })
  useBoxCollider({ w: 50, h: 50 })

  onContact((other) => {
    console.log('Hit', other)
  })

  onUpdate(() => {
    // Update player logic each frame
  })
})
```

The module automatically:
- Registers the body with the physics simulation
- Puts the shapes of the actor on its body
- Dispatches collision events to subscribed callbacks
- Cleans up when the actor is despawned

## Body and shapes {#body-and-shapes}

- An actor has at most one body composable, and none means static. A second one throws `PHYSICS2D:BODY_ALREADY_EXISTS`.
- That body takes any number of shapes, in any order.
- A body with no shape touches nothing.
- A given `mass` is the total mass of the body. The shapes give its centre and its turn.
- A sensor with no `density` gives none of the three, see [Give a zone a weight](#zone-weight).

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

A sensor reports every kind of body, the static ground included. Filter with `group`.

A sensor box alone, static:

```ts check
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { useBoxCollider } from "@gwenjs/physics2d";

export const Zone = defineActor(definePrefab([]), () => {
  useBoxCollider({ w: 200, h: 200, sensor: true });
});
```

## Bodies

Choose based on how the body should move:

| Composable | Use case |
|---|---|
| `useDynamicBody(opts?)` | Fully simulated: affected by gravity, forces, and collisions. Use for characters, objects, projectiles. |
| `useKinematicBody(opts?)` | Manually driven: moves on command, pushing dynamic bodies. Use for platforms, elevators, sliding doors. |
| `useStaticBody()` | Never moves: anchored in space. Use for terrain, walls, immovable obstacles. |

A body starts at the pose of the actor's transform, and a `dynamic` or `kinematic` body owns that pose afterwards. Move a body with `teleport(x, y)`, not by writing the transform. `moveTo` of a kinematic body takes world numbers, under a parent too. See [pose and ownership](/api/physics2d#pose-and-ownership). A reused `kinematic` body starts still: its velocities are zero at each pool acquire, and a velocity set in `onReset` is kept.

A `useKinematicBody` body is built when the factory returns, or at a first use of the body there. A pool release freezes it until the next acquire.

```ts
// Fully simulated falling crate
const CrateActor = defineActor(CratePrefab, () => {
  useDynamicBody({ mass: 5, linearDamping: 0.1 })
  useBoxCollider({ w: 50, h: 50 })
})

// Platform that moves on command
const PlatformActor = defineActor(PlatformPrefab, () => {
  const body = useKinematicBody()
  onUpdate(() => {
    body.setVelocity(50, 0) // Move right at constant velocity
  })
})

// Immovable round rock
const GroundActor = defineActor(GroundPrefab, () => {
  useStaticBody()
  useSphereCollider({ radius: 64 })
})
```

## Colliders

`useBoxCollider`, `useSphereCollider`, `useCapsuleCollider`, `usePolygonCollider` and `usePolylineCollider` add their shape to the body of the actor. With `useDynamicBody` or `useKinematicBody` that body is dynamic or kinematic, with `useStaticBody` it is static. A dynamic body has no shape of its own. A one-way platform holds bodies on its upper side only, the side against gravity. A turned platform turns that side. The angle of the other body does not matter.

| Composable | Shape |
|---|---|
| `useBoxCollider(opts)` | Axis-aligned rectangle. Great for characters, crates, platforms. |
| `useCapsuleCollider(opts)` | Capsule (rounded rectangle). Ideal for smooth character collisions. |
| `useSphereCollider(opts)` | Circle. Perfect for balls, explosions, round obstacles. |
| `usePolygonCollider(opts)` | Convex polygon. For slopes and odd shapes. |
| `usePolylineCollider(opts)` | Open line through points. For hills and other ground. |

```ts
// Character with capsule collider
const CharacterActor = defineActor(CharacterPrefab, () => {
  useCapsuleCollider({ radius: 25, height: 100 })
})

// Ball with sensor (overlap-only) collider
const BallActor = defineActor(BallPrefab, () => {
  useSphereCollider({ radius: 12, sensor: true })
})
```

### Polygon and polyline {#point-colliders}

`usePolygonCollider` and `usePolylineCollider` take `points`, a list of `{ x, y }` in world units, relative to the actor. `offsetX` and `offsetY` move them. Their other options are those of `useSphereCollider` without `radius`.

- A polygon has 3 points or more, in either direction, and closes by itself. It is convex: a concave one is refused, not repaired. Split it in several polygons.
- A polyline is open and two-sided. It needs 2 different points. It has no mass, a `density` gives it none: use it for the ground of a static or kinematic body.

Bad points throw `PHYSICS2D:INVALID_BODY_RECORD` when the body is built, with the rule in the message.

A body slides over the joints of a polyline. A one-way polyline works as a one-way box, and a capsule that jumps exactly through one of its joints can end on top.

### Collider Options

A collider takes no scale, neither of the actor nor of its parent. The picture takes it. Multiply the sizes instead. The place does follow the parent.

**All colliders accept:**
- `offsetX?: number` — Local X offset of the collider from the body (default: 0)
- `offsetY?: number` — Local Y offset of the collider from the body (default: 0)
- `group?: PhysicsGroup` — A group from `defineCollisions`, see [Collision groups](#collision-groups)
- `density?: number` — Density in kg/m², 0 or more, 2D only (default: 1 for a solid, no weight for a sensor)

`offsetX` and `offsetY` move the collider from the body, in world units. They do not move the body, which starts at the pose of the actor's transform.

**Box, sphere and capsule colliders** are solid by default, and also accept:
- `sensor?: boolean` — Generates overlap events and holds nothing; with no `density`, weighs nothing (default: false)
- `friction?: number` — Friction coefficient (default: 0.5)
- `restitution?: number` — Bounciness, `0` for none (default: 0)
- `oneWay?: boolean` — Holds only what comes from above (default: false)

Their handle has the `colliderId` that collision and sensor events report, `isSensor`, `enabled`, `setMaterial()`, `setGroup()` and `remove()`. The body is built when the factory returns. A `usePhysics2D()` call on the entity inside the factory builds it at that call, and a shape declared after it joins the same body. In a pool, each life builds a new 2D body with the shapes of the factory. A shape added by a `usePhysics2D()` call is gone in the next life.

**Box collider:**
- `w: number` — Width in world units
- `h: number` — Height in world units

**Capsule collider:**
- `radius: number` — Radius in world units
- `height: number` — The total height in world units, from end to end, as for a box. The ends are round. Under `2 * radius`, the collider is a ball of radius `radius`. In 3D, `height` is the cylinder length

**Sphere collider:**
- `radius: number` — Radius in world units

### Give a zone a weight {#zone-weight}

A sensor with no `density` weighs nothing: no mass, no centre, no inertia. The body moves as it does without the zone, with a `mass` or with none. Give the sensor a `density` and it counts:

```ts check
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { useBoxCollider, useDynamicBody, useSphereCollider } from "@gwenjs/physics2d";

export const Magnet = defineActor(definePrefab([]), () => {
  useDynamicBody();
  useBoxCollider({ w: 40, h: 40 });
  useSphereCollider({ radius: 150, sensor: true, density: 0.1 });
});
```

- With no `mass` on the body, the zone adds `density` times its area to the weight. `density: 1` is the weight of a solid with no `density`.
- With a `mass` on the body, the weight stays that `mass`. A `density` above 0 only says that the zone counts, for the centre and the turn: each shape counts the same per area. A zone at 0 changes nothing.
- When nothing else of the body weighs (only sensors, or a polyline beside them), the sensors with no `density` count with density 1.
- With no `mass`, `density: 0` is a given density: it weighs nothing, even alone, and an impulse then does not move that body.
- A sensor of the service or of a prefab with no `density` weighs nothing beside a shape that weighs.

## Events

### Contacts

In an actor, call `onContact((other, contact) => {})` at the start, and `onContactEnd((other) => {})` for the ends. `onContact` works only in an actor: elsewhere it throws `CORE:OUTSIDE_ACTOR_CONTEXT`. A system or a scene calls `onAnyContact((a, b, contact) => {})`. For zones, use `onEnter`, `onExit` and `touching`: see [Trigger zones](#trigger-zones).

`contact` holds the collider ids `self` and `otherCollider`, and a unit normal. It is reused: copy what you keep. A later read throws `PHYSICS:CONTACT_EXPIRED` in dev. The normal points toward the actor (in `onAnyContact`, toward `a`): on a floor `normalY` is below 0. `contact.otherGroup` is the group `otherCollider` has now: `contact.otherGroup === Groups.enemy` asks what was hit, see [Collision groups](#collision-groups). A sensor pair never calls `onContact`. A tilemap has no entity: `onContact` does not run for it, `touching` counts it.

Order: `physics:collision`, then `onContact` and `onAnyContact` of one pair, then those of the next pair, then `onEnter` / `onExit`.

```ts check
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { onContact, useBoxCollider, useDynamicBody } from "@gwenjs/physics2d";

export const Hero = defineActor(definePrefab([]), () => {
  useDynamicBody();
  useBoxCollider({ w: 16, h: 24 });
  onContact((other, contact) => {
    // The hero fell on `other`, an enemy: up is `-y`.
    if (contact.normalY < -0.7) console.log("stomped", other);
  });
});
```

```ts check
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { useBoxCollider } from "@gwenjs/physics2d";

export const Coin = defineActor(definePrefab([]), () => {
  const coin = useBoxCollider({ w: 16, h: 16, sensor: true });
  coin.onEnter((other) => console.log("taken by", other));
});
```

`coalesceEvents` is on by default. In one physics step, the events of one pair of colliders are merged: the first one is kept, and the last one when it is of the other kind. So `end, start, end` gives `end`. `onContact` runs at the starts that are left, and `onContactEnd` at the ends. `coalesceEvents: false` gives each crossing.

With `coalesceEvents: false`, a very fast body that crosses a sensor can start or end the same pair more than once in one step. `dedupeContactsByPair`, from `@gwenjs/physics2d/helpers/contact`, keeps the first event of each kind: `end, start, end` gives `end, start`. This 2D helper compares collider ids only, so two pairs of bodies with the same ids count as one pair. Use it to react once per pair, never to know whether two bodies still touch. Only the last event of that pair in the full list (`getCollisionContacts()`) tells that. Each contact of that list holds `entityA` and `entityB`: there, a pair is both entities and both collider ids.

### Trigger zones

Each collider handle of an actor says who touches it. In `onEnter(fn)`, `other` is the entity that entered. `onExit(fn)` runs when an entity stops touching the collider, also when it dies. `touching` is how many others touch the collider now. A tilemap counts in `touching`, but calls no `onEnter`.

```ts check
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { useBoxCollider } from "@gwenjs/physics2d";

export const Door = defineActor(definePrefab([]), () => {
  const zone = useBoxCollider({ w: 64, h: 96, sensor: true });
  zone.onEnter((other) => console.log("open for", other));
  zone.onExit(() => {
    if (zone.touching === 0) console.log("close");
  });
});
```

## Collision groups

`defineCollisions` makes a table of groups. Each key is a group, and its list names the groups it touches. Every 2D collider takes a `group`: the five composables, `addBoxCollider`, `addBallCollider` and the tilemap chunks.

```ts
import { defineCollisions } from '@gwenjs/physics2d'

export const Groups = defineCollisions({ player: ['ground'], enemy: ['ground'], ground: [] })

// In an actor
useBoxCollider({ w: 1, h: 2, group: Groups.player })
```

`setGroup(group)` on the handle of a collider composable changes who it touches, at any time. It replaces its `group`.
A contact with no link left ends at the next step. The group holds over `enabled`, `disable()`, `enable()` and a pool reuse; after `remove()` the call does nothing.

```ts check
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { defineCollisions, onContact, useBoxCollider } from "@gwenjs/physics2d";

const Groups = defineCollisions({ hero: ["ground", "enemy"], ghost: ["ground"], enemy: [], ground: [] });

export const HeroActor = defineActor(definePrefab([]), () => {
  const hero = useBoxCollider({ w: 1, h: 2, group: Groups.hero });
  onContact((other, contact) => {
    if (contact.otherGroup === Groups.enemy) console.log("hit an enemy", other);
  });
  return { vanish: () => hero.setGroup(Groups.ghost) };
});
```

A tilemap takes one group for its chunks, loaded or patched:

```ts
physics.loadTilemapPhysicsChunk(chunk, 0, 0, { group: Groups.ground })
createTilemapChunkOrchestrator(physics, { source, group: Groups.ground })
```

A `group` on one collider of a chunk wins over the one of the chunk. A chunk with the same checksum is not loaded again: unload it first to change its group. A chunk baked to JSON keeps no group. `loadStaticGeometryChunk` takes none: use `loadTilemapPhysicsChunk`.

- One side of a link is enough: `ground` lists nothing and still holds `player`.
- A group touches itself only when it lists itself.
- Two groups with no link pass through each other, with no contact and no sensor event.
- A collider with no `group` touches every group.
- A table holds 32 groups at most.
- A world can use several tables. It holds 32 groups in all, and the 33rd is refused.

A query takes a group too, in `groups`, alone or in a list. It sees the colliders whose `group` is that one, whatever they touch, and those with no `group`, which are in every group.

```ts check
import { castRay, defineCollisions } from "@gwenjs/physics2d";
import type { Physics2DAPI } from "@gwenjs/physics2d";

const Groups = defineCollisions({ player: ["ground"], enemy: ["ground"], ground: [] });

// `physics` comes from `usePhysics2D()`
export function enemyAhead(physics: Physics2DAPI, x: number, y: number): boolean {
  const origin = { x, y };
  const hit = castRay(physics, { origin, direction: { x: 1, y: 0 }, groups: [Groups.enemy] });
  return hit.hit;
}
```

### Mix the groups of a package and of your game

A package can give you its table, and a list of your table can name its groups. Here a crate of the game rests on the ground of a kit, and the hero and the enemies of the kit hit it:

```ts check
import { defineCollisions } from "@gwenjs/physics2d";

// `Kit` comes from a package: the game does not own this table.
const Kit = defineCollisions({ hero: ["ground", "enemy"], enemy: ["ground"], ground: [] });

export const Groups = defineCollisions({ crate: [Kit.hero, Kit.enemy, Kit.ground, "crate"] });
```

`linkGroups(a, b)` links two groups when the game owns neither table, such as the hero of one package and the enemy of another:

```ts check
import { defineCollisions, linkGroups } from "@gwenjs/physics2d";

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

## Joints {#joints}

A joint ties the bodies of two entities. `useJoint(options)` makes one, and `type` picks its kind. Every kind takes `bodyA`, `bodyB`, `anchorA` and `anchorB`.

| Type | Use it for | Its own options |
|---|---|---|
| `fixed` | A weld: the two bodies move as one | none |
| `revolute` | A hinge: a door, a wheel, a pendulum | `limits` |
| `prismatic` | A slider: a lift, a piston | `axis`, `limits` |
| `distance` | A rope: the anchors are never further apart than its length | `maxLength` |
| `spring` | A spring: it pulls toward its rest length | `restLength`, `stiffness`, `damping` |

A door on a hinge, seen from above. `spawnDoor` makes the post and the door. In a GWEN app, `#gwen/actor` is `@gwenjs/core/actor`.

```ts check
// A door seen from above: a post, and a board on a hinge. Nothing falls in this view:
// `physics2d({ gravity: { x: 0, y: 0 } })` in `gwen.config.ts`.
import { defineActor, definePrefab, useActor, useEntityId } from "#gwen/actor";
import {
  defineCollisions,
  useBoxCollider,
  useDynamicBody,
  useJoint,
  useStaticBody,
} from "@gwenjs/physics2d";
import type { EntityId } from "@gwenjs/schema";

// The post and the door overlap at the hinge. No link between their groups: no contact.
const Groups = defineCollisions({ hero: ["post", "door"], post: [], door: [] });

export const PostActor = defineActor(definePrefab([]), () => {
  useStaticBody();
  useBoxCollider({ w: 10, h: 10, group: Groups.post });
});

export const DoorActor = defineActor(definePrefab([]), (props: { post: EntityId }) => {
  useDynamicBody();
  useBoxCollider({ w: 100, h: 10, group: Groups.door });
  const hinge = useJoint({
    type: "revolute",
    bodyA: props.post,
    bodyB: useEntityId(),
    anchorB: { x: -50 }, // The left end of the door, on the centre of the post.
    limits: [0, Math.PI / 2], // Shut at 0, open at a quarter turn, in radians.
  });
  return {
    // A motor: 2 radians per second, with a `maxForce` of 100000.
    open: () => hinge.setMotorVelocity(2, 100_000),
    close: () => hinge.setMotorVelocity(-2, 100_000),
  };
});

/** Call it from `onEnter`. Returns the door. */
export function spawnDoor(x: number, y: number): EntityId {
  const post = useActor(PostActor).spawn({ at: [x, y] });
  return useActor(DoorActor).spawn({ post }, { at: [x + 50, y] });
}
```

`useActor(DoorActor).get()?.open()` starts the motor. The door turns until its limit and stays there.

The rules:

- The joined bodies still touch each other: use a `group` to separate them.
- In an actor factory the joint is made when the factory ends, goes with that actor, and a pool reuse makes it again. Elsewhere it is made once.
- It goes when one of its bodies is destroyed, released or disabled. A call then does nothing; a handle made in a factory keeps the last motor and `setEnabled` for the next life.
- `maxForce` is a real maximum, in world units: the number you need depends on `pixelsPerMeter`.
- A motor acts on `revolute` and `prismatic` only.
- On a hinge with a load away from the anchor, a speed of 0 only brakes: the load drifts down slowly, more with a longer arm, less with a higher `qualityPreset`.
- To hold it, use `setMotorPosition(target, 10_000, 2_000)` (an arm of 2 m sags about 0.06 rad; a stiffness of 100 does not hold it) or `limits`, which hold exactly.
- Anchors, axis and lengths are in world units, local to their body. The limits of a hinge are in radians.
- In dev, a hot swap of a body actor that did not declare the joint removes it, until the next life of the declaring actor.
- A released pooled actor with no prefab component is not dormant: a reuse of the declaring actor joins it again.

## Raycasts {#raycasts}

A ray (`castRay`, `useRaycast`), a moving shape (`castShape`, `useShapeCast`) and an area (`useOverlap`) ask what is around. `castRay` and `castShape` answer at once, the `use*` composables ask again after each physics step. Options and answers: [Physics 2D API](/api/physics2d#cast-ray).

Is the player on the ground? A ray goes down from the centre of the body, a little past its feet:

```ts check
import { defineActor, definePrefab, useEntityId } from "@gwenjs/core/actor";
import { onUpdate } from "@gwenjs/core/system";
import { useCapsuleCollider, useDynamicBody, usePhysics2D, useRaycast } from "@gwenjs/physics2d";

export const Player = defineActor(definePrefab([]), () => {
  useDynamicBody({ fixedRotation: true });
  useCapsuleCollider({ radius: 8, height: 32 });

  const id = useEntityId();
  const physics = usePhysics2D();
  const pose = { x: 0, y: 0, rotation: 0 };
  const ground = useRaycast({
    origin: () => {
      physics.getPosition(id, pose); // fills `pose`, and keeps it on `null`
      return pose;
    },
    direction: { x: 0, y: 1 }, // +Y is down
    maxDist: 18, // half the height is 16
    ignore: id,
  });

  onUpdate(() => {
    if (ground.hit) console.log("grounded", ground.distance);
  });
});
```

Does an enemy see the player through a wall? The ray stops at the player and sees only walls. The enemy and the player each have their own group, not `wall`: a collider with no group is seen by every group query.

```ts check
import { castRay, defineCollisions } from "@gwenjs/physics2d";
import type { Physics2DAPI } from "@gwenjs/physics2d";

type Point = { x: number; y: number };

const Groups = defineCollisions({ wall: [], enemy: ["wall"], player: ["wall"] });

// `physics` comes from `usePhysics2D()`
export function canSee(physics: Physics2DAPI, enemy: Point, player: Point): boolean {
  const direction = { x: player.x - enemy.x, y: player.y - enemy.y };
  const hit = castRay(physics, {
    origin: enemy,
    direction,
    maxDist: Math.hypot(direction.x, direction.y),
    groups: [Groups.wall],
  });
  return !hit.hit;
}
```

Will the box fit 64 units to the right? The box moves from its place. The ground it rests on has its own group, not `wall`: a touched collider hits at distance 0.

```ts check
import { defineActor, definePrefab, useEntityId } from "@gwenjs/core/actor";
import { onUpdate } from "@gwenjs/core/system";
import {
  defineCollisions,
  useBoxCollider,
  useDynamicBody,
  usePhysics2D,
  useShapeCast,
} from "@gwenjs/physics2d";

const Groups = defineCollisions({ wall: [], ground: [] });

export const Crate = defineActor(definePrefab([]), () => {
  useDynamicBody({ fixedRotation: true });
  useBoxCollider({ w: 32, h: 32 });

  const id = useEntityId();
  const physics = usePhysics2D();
  const pose = { x: 0, y: 0, rotation: 0 };
  const side = useShapeCast({
    shape: { type: "box", w: 32, h: 32 },
    origin: () => {
      physics.getPosition(id, pose);
      return pose;
    },
    direction: { x: 1, y: 0 },
    maxDist: 64, // the free distance to check
    groups: [Groups.wall],
    ignore: id,
  });

  onUpdate(() => {
    const fits = !side.hit;
    if (fits) console.log("room on the right");
  });
});
```

Who is in the blast?

```ts check
import { onUpdate } from "@gwenjs/core/system";
import { defineCollisions, useOverlap } from "@gwenjs/physics2d";

const Groups = defineCollisions({ enemy: [] });

export function watchBlast(at: { x: number; y: number }): void {
  const blast = useOverlap({
    shape: { type: "sphere", radius: 80 },
    origin: () => at,
    groups: [Groups.enemy],
  });
  onUpdate(() => {
    for (const id of blast.entities) console.log("in the blast", id);
  });
}
```

What can surprise:

- The answer is that of the last physics step.
- The `normal` and `point` vectors and the `entities` array are reused. Copy what you keep.
- Sensors are hit like any collider. Leave them out with `groups`.
- `hit` can be `true` with `entity` `undefined`: a tilemap chunk, or a body added since the last step.
- `solid`, for rays, is `true` by default: a ray that starts inside a shape hits it at distance 0. With `false`: it hits the far side.
- `distance` is in world units.
- An overlap lists entities, 16 at most.

## In Practice

### Platformer Character

A character that walks and jumps with `useCharacterController`, as in [Character controller](/physics/character-controller#in-2d). `+Y` is down: a jump is a negative speed.

```ts check
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { onUpdate } from "@gwenjs/core/system";
import { useBoxCollider, useCharacterController } from "@gwenjs/physics2d";

// Your input: `walk.value` is -1, 0 or 1.
declare const walk: { readonly value: number };
declare const jump: { readonly isJustTriggered: boolean };

export const PlayerActor = defineActor(definePrefab([]), () => {
  const hero = useCharacterController();
  useBoxCollider({ w: 50, h: 50 });
  const velocity = { x: 0, y: 0 };

  onUpdate((dt) => {
    velocity.x = walk.value * 400;
    velocity.y = hero.grounded ? (jump.isJustTriggered ? -600 : 0) : velocity.y + 1500 * dt;
    hero.move(velocity, dt);
  });
});
```

## Deep Dive

### Body Options

**Dynamic body options:**
- `mass?: number` — Mass of the body in kg. Left out, the density of the shapes decides
- `gravityScale?: number` — Gravity multiplier (default: 1)
- `linearDamping?: number` — Linear velocity damping (default: 0)
- `angularDamping?: number` — Angular velocity damping (default: 0)
- `fixedRotation?: boolean` — Lock rotation (default: false)

**Kinematic body options:**
- `initialPosition?` — Starting position. It wins over the pose of the transform
- `initialRotation?` — Starting angle
- `fixedRotation?` — Lock rotation

**Static body options:** The body has no shape of its own.

### Applying Forces

For dynamic bodies, use the handle returned by `useDynamicBody`:

```ts
const body = useDynamicBody()

// Set velocity directly (world units per second)
body.setVelocity(10, 0)

// Apply a continuous force (N) — accumulates across calls, applied each frame scaled by dt
// Use for: rockets, wind, gravity overrides, any sustained push
body.applyForce(0, 500)

// Apply an instantaneous impulse (N·s) — one-shot, immediate
// Use for: jumps, explosions, knockbacks
body.applyImpulse(0, -500)
```

### Enabling and Disabling Bodies

Toggle physics on/off at runtime:

```ts
const body = useDynamicBody()

onUpdate(() => {
  if (someCondition) {
    body.disable()  // Removes from physics simulation
  } else {
    body.enable()   // Re-registers with physics
  }
})
```

## API Summary

### Composables

| Function | Returns | Purpose |
|---|---|---|
| `useStaticBody(opts?)` | `StaticBodyHandle` | Registers a static (immovable) physics body. |
| `useDynamicBody(opts?)` | `DynamicBodyHandle` | Registers a fully simulated physics body. |
| `useKinematicBody(opts?)` | `KinematicBodyHandle` | Registers a kinematic (manually driven) physics body. |
| `useBoxCollider(opts)` | `BoxColliderHandle` | Adds a box to the body of the actor. |
| `useCapsuleCollider(opts)` | `CapsuleColliderHandle` | Adds a capsule to the body of the actor. |
| `useSphereCollider(opts)` | `SphereColliderHandle` | Adds a circle to the body of the actor. |
| `usePolygonCollider(opts)` | `PolygonColliderHandle` | Adds a convex polygon to the body of the actor. |
| `usePolylineCollider(opts)` | `PolylineColliderHandle` | Adds a polyline to the body of the actor. |
| `useJoint(opts)` | `UseJointHandle` | Joins two bodies. See [Joints](#joints). |
| `useGravity(opts?)` | `UseGravityHandle` | Gives the world the gravity of a scene. |
| `castRay(physics, opts, out?)` | `RaycastResult` | Casts one ray now. |
| `castShape(physics, opts, out?)` | `RaycastResult` | Moves a shape now. |
| `useRaycast(opts)` | `UseRaycastHandle` | Casts a ray after each physics step. |
| `useShapeCast(opts)` | `UseShapeCastHandle` | Moves a shape after each physics step. |
| `useOverlap(opts)` | `UseOverlapHandle` | Lists the entities in a shape after each physics step. |

### Event Handlers

| Function | Callback Signature | Purpose |
|---|---|---|
| `onContact(callback)` | `(other: EntityId, contact: Contact2D) => void` | In an actor, when a solid contact of the actor starts. |

### Body Handle Methods {#body-handle-methods}

**DynamicBodyHandle:**
- `get velocity(): { x: number, y: number }` — Current linear velocity.
- `setVelocity(vx: number, vy: number): void` — Set velocity directly.
- `applyImpulse(ix: number, iy: number): void` — Apply instantaneous impulse.
- `applyForce(fx: number, fy: number): void` — Accumulate continuous force (applied as impulse each frame, scaled by dt). Use for sustained pushes. Does nothing on a disabled body, and a frame whose `dt` is not finite or not above zero drops the force.
- `enable(): void` — Re-enable the body if disabled.
- `disable(): void` — Remove the body from simulation.
- `get active(): boolean` — Whether the body is currently in the simulation.
- `get bodyId(): number` — Unique body identifier.
- `teleport(x: number, y: number): void` — Move the body to a world position at once. Rotation and velocity are kept.

**KinematicBodyHandle:** Similar to `DynamicBodyHandle`, but without impulse/force methods, and with:
- `moveTo(x: number, y: number, angle?: number): void` — Aim the body for the next step. The angle is in radians and defaults to 0. With `fixedRotation`, the angle is always 0.
- `teleport(x: number, y: number): void` — Move the body at once. It does not set the angle.

**StaticBodyHandle:**
- `teleport(x: number, y: number): void` — Move the body to a world position at once.
- `enable(): void`, `disable(): void`, `get active(): boolean`, `get bodyId(): number`.

### Types

- `CollisionContact` — `{ entityA: bigint, entityB: bigint, aColliderId?: number, bColliderId?: number, started: boolean }`
- `BoxColliderHandle` — `{ colliderId: number, isSensor: boolean, enabled: boolean, setMaterial(), setGroup(), remove() }`
- `CapsuleColliderHandle` — `{ colliderId: number, isSensor: boolean, enabled: boolean, setMaterial(), setGroup(), remove() }`
- `SphereColliderHandle` — `{ colliderId: number, isSensor: boolean, enabled: boolean, setMaterial(), setGroup(), remove() }`

## Physics Helpers

Tree-shakable helper functions for common physics operations. Import only what you need.

> All helpers require a `physics: Physics2DAPI` instance as their first argument. Obtain it with `usePhysics2D()` from `@gwenjs/physics2d`. The service key is `physics2d`.

### Movement

```typescript
import { moveKinematicByVelocity, applyDirectionalImpulse } from '@gwenjs/physics2d/helpers/movement'

// Move a kinematic body by velocity vector scaled by dt
moveKinematicByVelocity(physics, entityId, { x: vx, y: vy }, dt)

// Apply an impulse in a direction (for projectiles, explosions)
applyDirectionalImpulse(physics, entityId, { x: 0, y: 1 }, force)
```

### Queries

```typescript
import { getBodySnapshot, getSpeed, isSensorActive } from '@gwenjs/physics2d/helpers/queries'

// Get a snapshot of a body's physical state
const snap = getBodySnapshot(physics, entityId)
// snap: PhysicsEntitySnapshot { entityId, position, velocity }

// Get scalar speed (magnitude of velocity)
const speed = getSpeed(physics, entityId)  // number

// Check if a sensor is currently active for an entity
const active = isSensorActive(physics, entityId, sensorId)  // boolean
```

### Tilemap Chunk Orchestration

```typescript
import { createTilemapChunkOrchestrator } from '@gwenjs/physics2d/helpers/orchestration'

const orchestrator = createTilemapChunkOrchestrator(physics, {
  source: tilemapInput,
})
// TilemapChunkOrchestrator — load/unload static colliders per visible chunk
// Methods: syncVisibleChunks(chunks), patchChunk(cx, cy, source), dispose()
```

Create one orchestrator for each tilemap. Two of them do not touch each other, even with the same source: each one marks the keys it gives to the service (`"0:0@1"`), so `unloadTilemapPhysicsChunk("0:0")` does not unload its chunks. `dispose()` is a must: a new orchestrator does not take over the chunks of a dropped one, and they stay in the world.

A dynamic body slides across the joint of two chunk boxes, in one chunk or in two: a side of a box that another chunk box covers does not hold it. A neighbour that would not hold the body covers nothing: one-way, sensor, disabled, or in a group the body does not touch. A flat floor in one chunk is one box. One limit: two ordinary bodies side by side can still stop a sliding body. A body placed deep inside the ground is not always pushed back out and can fall out of the map: place bodies on the surface.
