---
title: Character controller
description: A 2D or 3D character that walks on slopes and steps with useCharacterController.
---

# Character controller

**Packages:** `@gwenjs/physics3d` and `@gwenjs/physics2d`.

`useCharacterController(opts?: CharacterControllerOpts): UseCharacterControllerHandle`

It is the body of the actor: a kinematic body that `move()` drives and `teleport` places. Call it in `defineActor()`, with a collider before or after it. With `useKinematicBody()` or another body composable in the same actor, it throws `PHYSICS3D:BODY_ALREADY_EXISTS` (`PHYSICS2D:` in 2D).

## In 3D

```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { onUpdate } from "@gwenjs/core/system";
import { useCapsuleCollider, useCharacterController } from "@gwenjs/physics3d";

declare const jump: { readonly isJustTriggered: boolean };

const Position = defineComponent({
  name: "DocsHeroPosition",
  schema: { x: Types.f32, y: Types.f32, z: Types.f32 },
  defaults: { x: 0, y: 0, z: 0 },
});

export const HeroActor = defineActor(definePrefab([{ def: Position, defaults: { x: 0, y: 0, z: 0 } }]), () => {
  const hero = useCharacterController({ slopeLimit: 45, stepHeight: 0.4, snapToGround: 0.2 });
  useCapsuleCollider({ radius: 0.3, height: 1 });
  const velocity = { x: 3, y: 0, z: 0 };

  onUpdate((dt) => {
    velocity.y = hero.grounded ? (jump.isJustTriggered ? 6 : 0) : velocity.y - 20 * dt;
    hero.move(velocity, dt);
  });
});
```

`move(velocity, dt)` moves the body by `velocity * dt`, stopped and deflected by what it touches. The body is there after the next physics step. You add the gravity and the jump. Call it once per frame.

### The collider of the hero

The first solid collider that is on counts, at its offset and its turn. A sensor and a collider that is off do not count. With none that counts, `move()` leaves the hero where it is and `grounded` is `false`.

The origin of the actor stays where you put it. For an origin at the feet, raise the collider by half its height. This capsule is 1.6 m tall, so raise it by 0.8 m. The hero then rests with its origin one `skinWidth` over the ground.

```ts check
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { onUpdate } from "@gwenjs/core/system";
import { useCapsuleCollider, useCharacterController } from "@gwenjs/physics3d";

export const FeetHeroActor = defineActor(definePrefab([]), () => {
  const hero = useCharacterController();
  useCapsuleCollider({ radius: 0.3, height: 1, offsetY: 0.8 });
  const velocity = { x: 3, y: -5, z: 0 };

  onUpdate((dt) => hero.move(velocity, dt));
});
```

## Options

These are the 3D options. All are optional. Lengths are in metres.

- `stepHeight` (0.35): the highest step it climbs. `0` climbs none.
- `slopeLimit` (45): the steepest ground it walks on, in degrees.
- `skinWidth` (0.02): the gap it keeps with what it touches.
- `snapToGround` (0.2): how far down it sticks to the ground, so that it does not leave a slope going down. `0` turns it off. With `snapToGround: 0`, a hero on a 3D lift that goes down is still grounded and carried, and keeps the gap of the first frame.
- `slideOnSteepSlopes` (true): slide along a steep slope, not stop on it.
- `applyImpulsesToDynamic` (true): push the dynamic bodies it walks into.

## Grounded

- `grounded`: `true` on a ground no steeper than `slopeLimit`. It is never `true` after a move that goes up.
- `groundNormal`: the normal of that ground, else `null`.
- `groundEntity`: the entity of that ground, else `null`. A collider with no entity gives `null`.

The three describe the end of the last `move()`. They are `false` and `null` before the first one, and again after a `teleport`, a disable, a pool release or a hot swap. While the actor has no live body, `move()` does nothing. A `move()` with a `dt` of 0, as in a pause, does nothing: the move that waits stays, the three keep what they said and `onMeet` tells nothing. After the plugin teardown it throws `PHYSICS3D:NOT_INITIALIZED` or `PHYSICS2D:NOT_INITIALIZED`. In 3D a world holds 32 character controllers. The spawn of the 33rd throws `PHYSICS3D:CHARACTER_CONTROLLER_LIMIT_REACHED`.

## Teleport

`hero.teleport(x, y, z)` in 3D, `hero.teleport(x, y)` in 2D, puts the hero there at once, through a wall too. The numbers are world units, under a parent too. The angle is kept.

`grounded` is `false`, `groundNormal` and `groundEntity` are `null` until the next `move()`, which starts from the new place. A `teleport` after a `move()` of the same frame wins. The picture does not slide: it shows the new place from the next physics step.

A number that is not finite, or past ±1e7, throws `PHYSICS2D:INVALID_POSITION` or `PHYSICS3D:INVALID_QUERY`, and the hero stays. A disabled or released hero does nothing. After the actor is destroyed, 2D does nothing and 3D throws `PHYSICS3D:STALE_ENTITY`. After the engine is torn down, a hero that was still alive throws `CORE:ENGINE_DISPOSED`.

In 3D the node of `useTransform3D()` and its children are there at once. Under a parent with a scale of 0, the node keeps its local pose.

## Turn the hero

In 3D only, `hero.face(x, z)` turns a 3D hero around Y, so that its front, +Z, looks along `(x, z)`. It is a world direction of any length, under a parent too. Pitch and roll go to 0. The turn is not smooth.

Its node and its colliders are turned after the next physics step, and stay so. `face` and `move` work in any order in a frame. `(0, 0)` keeps the last direction.

A turn that does not fit waits, beside a wall for one: the hero keeps its angle until its turned collider overlaps no static or kinematic solid that it does not overlap already. Sensors, dynamic bodies and excluded groups hold no turn. A turn never moves the hero.

Only the collider that `move()` sweeps is checked. A part apart from the body, with a gap between them, can land behind a thin wall: nothing overlaps on the way.

A `teleport`, a pool release and a dormant actor drop a turn that waits. A disabled or released hero does nothing. A number that is not finite throws `PHYSICS3D:INVALID_QUERY`, and nothing changes.

## Slopes, steps, platforms, pushing in 3D

- A slope up to `slopeLimit` is walked up and down. A steeper one stops the character, and `grounded` is `false` on it. A step up to `stepHeight` is climbed, unless it is a dynamic body: that one is pushed.
- Make a moving platform with `useKinematicBody()` and drive it with `setVelocity`. A character that stands on it moves with it.
- A kinematic body that moves away from the hero, or slides along its own face, does not drag it along, unless another one near it comes at it. A platform under its feet still carries it.
- A kinematic body that comes at the side of the hero, a door for one, pushes the hero, standing or walking. A static wall stops the push.
- The character pushes the dynamic bodies it walks into. `applyImpulsesToDynamic: false` turns this off.
- A hero released to a pool keeps its controller, one of the 32.

A capsule, a ball or a compound of them climbs a step by one rule, from 30 to 480 Hz:

- A jump must clear the ledge: a hero in the air is not lifted onto a ledge it touches. Only a hero who stands, with `vy <= 0`, climbs. A hero stands on an edge that is under its round bottom at less than `slopeLimit`: with a radius of 0.3 and the default options, a jump can still end on the ledge when the feet are at most 0.07 m under its top.
- The height of a step counts from the ground that carries the hero, not from the floor below it. So each stair counts alone, and it has no smallest tread: capsules climbed stairs with treads of 0.15 to 0.6 m in all of 43,200 runs.
- There must be room for the hero on top of the step. If not, the step is a wall.
- A ledge with a wall behind it must be deep enough to stand on: `(radius + skinWidth) * (1 - sin(slopeLimit))`, 0.094 m with a radius of 0.3 and the default options. On a shallower one, the hero stays down.
- The hero rises over several frames, as its round bottom goes over the edge. A step higher than `radius + skinWidth` gains the rest of its height in one frame.

Off a step, a hero can come down by up to 282 mm in one frame at 30 Hz (273 mm before this rule), with a vertical speed of -3 and `snapToGround: 0.2`. A platform that comes at the hero at 30 Hz can enter it by up to 12.6 mm.

A door does not push a hero who stands still through a static wall, even a thin one: a push never takes the centre of their collider through a static solid, except to leave one that holds it. A triangle mesh holds it only where it closes around it with every face turned outward: a room made that way holds a hero who is in it, so its walls do not stop the push. In a mesh wall that misses a face, has faces turned inward or has another face of its mesh inside it, a still hero who starts there stays. Of 3,240 runs, none ended behind the wall, for a capsule as for a box, with a vertical speed of 0 on the ground as with gravity added at each frame, on a static floor as on a still kinematic one (wall 0.1 or 0.2 m thick, 0 to 0.3 m behind the hero, doors at 0.25 to 8 m/s, 30, 60 and 120 Hz). Nor did any of 5,760 runs between two doors that come at once in a corner of thin walls. Where the push would go through a static solid, the hero stays, inside the door and the wall, until the door opens: with a vertical speed of 0 on a static floor, 1 of the 3,240 runs of a capsule or of a box, up to 0.21 m in the wall, and 452 of those of a ball, up to 0.3 m; in the corner, 771 of the 5,760 runs of a capsule, up to 0.3 m. With gravity added at each frame, none of the 3,240 runs of a capsule, a ball or a box on a static floor ends in the wall, but 1 of those of a capsule on a still kinematic floor does, up to 0.21 m, until the door opens. A kinematic wall does not hold the hero that way. A hero who walks along the door ended behind a thin wall in none of 12,960 runs of a capsule.

A door can also stay inside the hero while it pushes, without going through: about 0.13 m at 4 m/s and 0.27 m at 8 m/s for a hero who stands still on a still floor (default options, 30 Hz), less with a slower door, and a walking hero can be entered too.

With either value of `slideOnSteepSlopes`, a hero that a door crushes against a wall or a crate can climb on it.

A 3D lift that comes down on a hero goes through it: the hero sinks into the floor, then ends on top of the lift. To stop the lift, put a sensor under it and stop it when the sensor tells of the hero. The sensor tells of the floor too: sort by entity, or use a group.

A box floor holds a hero made of one box or of several from 1 to 500 m of half size, with or without `stepHeight` and `snapToGround`. A capsule, a ball and a compound of them do not sink into one either: none of 11,520 runs on flat floors of 5 to 1,500 m, and none of 3,600 runs of a capsule or a ball on floors of 10 to 200 m, flat or tilted by 5 to 44 degrees.

On a floor that is a compound, a convex mesh or a heightfield, a box can sink or fall through, from 5 m of half size. A convex hull hero can fall through a big box floor too (seen from 50 m). On a triangle floor, a box can rest low: a few millimetres, rarely 0.08 m (seen from 50 m). A capsule, a ball and a compound of them are cast against each triangle of a mesh and of a heightfield by exact geometry: they do not sink into it, and a large triangle does not stop the engine. On flat and tilted meshes and flat heightfields of 50 and 500 m of half size, tilted by up to 44 degrees, on triangles of 1 to 1,000 m, none of 10,560 walks and falls ends more than 0.1 mm under the rest height, nor does any of 480 walks on uneven heightfields. With a half size of 1,500 m, tilted by 40 degrees, on two triangles, a capsule or a compound that walks up can be held back: 86 of 240 walks of 2 s go less than half of the way asked, none on triangles of 10 m. On a compound or a convex mesh floor of 10 to 200 m, flat or tilted by up to 44 degrees, a capsule and a ball do not sink either. Not tried: a box hero on a floor tilted by more than 5 degrees, and a convex hull hero on a floor other than a box.

## In 2D

In 2D, `+Y` is down with the default gravity. The signs of the loop flip when `gravity.y < 0`.

```ts check
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { onUpdate } from "@gwenjs/core/system";
import { useBoxCollider, useCharacterController } from "@gwenjs/physics2d";

declare const jump: { readonly isJustTriggered: boolean };

export const HeroActor = defineActor(definePrefab([]), () => {
  const hero = useCharacterController({ slopeLimit: 45, stepHeight: 8, snapToGround: 4 });
  useBoxCollider({ w: 16, h: 32 });
  const velocity = { x: 120, y: 0 };

  onUpdate((dt) => {
    velocity.y = hero.grounded ? (jump.isJustTriggered ? -300 : 0) : velocity.y + 900 * dt;
    hero.move(velocity, dt);
  });
});
```

Options, in degrees and world units: `slopeLimit` (45), `stepHeight` (0.35 times `pixelsPerMeter`) and `snapToGround` (0.2 times `pixelsPerMeter`). There is no `skinWidth`, no `slideOnSteepSlopes` and no push of dynamic bodies. A slope up to `slopeLimit` is walked, a step up to `stepHeight` is climbed. A bad number throws `PHYSICS2D:INVALID_QUERY`, a body with no solid collider `PHYSICS2D:COLLIDER_NOT_FOUND`.

A platform is made as in 3D, with `useKinematicBody()` and `setVelocity`, and it carries the hero that stands on it. A one-way platform (`oneWay: true` on its collider) lets the hero go up through it and stand on top.

A kinematic body that comes at the hero pushes it in its `move()`: from the side with gravity, from any side without. A static wall stops the push, and a collision group turns it off. A body moved by `move()` never pushes, an enemy included.

Known limits:

- A hero that starts inside a wall is not pushed out.
- Under 0.002 of its height per frame, a capsule may stick on a step.
- On one one-way polyline with a floor and a roof back over it, a head that touches the roof loses the floor: use two polylines.
- A hero of several colliders can end behind a thin wall (0.1 or 0.2 m) that a body pushes it against. In 96,000 random runs: 46 with a box and two balls under it, 1 with one capsule, none with one box.

## Meet other bodies

`hero.onMeet((other, contact) => {})` tells the hero who it meets, in 2D and in 3D.

```ts check
import type { EntityId } from "@gwenjs/core";
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { onUpdate } from "@gwenjs/core/system";
import { useBoxCollider, useCharacterController } from "@gwenjs/physics2d";

declare const enemies: ReadonlySet<EntityId>;
declare function stomp(enemy: EntityId): void;
declare function die(): void;

export const MeetingHeroActor = defineActor(definePrefab([]), () => {
  const hero = useCharacterController();
  useBoxCollider({ w: 16, h: 32 });
  const velocity = { x: 120, y: 0 };

  hero.onMeet((other, contact) => {
    if (!enemies.has(other)) return;
    if (contact.normalY < -0.7) stomp(other); // +Y down: the hero is on top
    else die();
  });

  onUpdate((dt) => {
    velocity.y = hero.grounded ? 0 : velocity.y + 900 * dt;
    hero.move(velocity, dt);
  });
});
```

- The hero is told of every solid body: dynamic, kinematic and static. The ground is told too; a tilemap chunk is not. So sort first: `if (!enemies.has(other)) return;`. A group that the table does not link to the hero gives nothing.
- `move()` calls it, at its end, once per entity, and again after the two part. A hero that stands still calls `move()` with a velocity of 0, or it is told nothing. A `move()` made in a callback forgets nobody: a bounce between two walls calls each one once.
- In one `move()`, what touches the hero at its start comes first, by entity slot, then what the move hits. At most 16 are listed at each `move()`, the ground always.
- `contact` is a new object at each meeting: you can keep it. It has the fields of [`onContact`](/api/physics-core), and its normal points toward the hero. The signs flip when `gravity.y < 0`.
- In 3D, +Y is up: `contact.normalY > 0.7` says the body is under the hero, and `contact` has a `normalZ` too.
- In the callback, a `despawn`, `disable`, `physics.removeBody` or `teleport` of the hero stops the other meetings of that `move()`. `release()` with no pool is a `despawn`. A release to a pool ends at the end of the frame: that `move()` goes on.
- With a pooled hero, `die()` can run twice in one frame, so a life counter needs a guard: `if (dead) return;`. Set `dead` back to `false` in `onReset`, for the next life.
- An entity destroyed or despawned in a callback is not told afterwards. One released to a pool is still there until the end of the frame, so it is still told.
- A callback stays for the life of the actor, pool reuses included, and cannot be removed. `onContact` is not changed.

Solid colliders of a hero, of a kinematic body and of a static body say nothing to each other: not by `onContact`, not by `onEnter`, not in `touching`. The hero hears of the two others by `onMeet`. It is the same in 2D and 3D.

A kinematic block that comes at a hero that stands still pushes it in 2D and in 3D, when the hero calls `move()` at velocity 0 each frame. With no `move()` call, it is not pushed.

## Hero and enemies

A hero, an enemy that walks and a coin, in 2D. Give the floor and the platforms `group: Groups.ground`.

In 3D the callback is the same: `contact.normalY > 0.7` means the hero is on top, and `hero.teleport(x, y, z)` puts it back.

```ts check
import { defineActor, useActorLookup, useSelf } from "@gwenjs/core/actor";
import { onUpdate } from "@gwenjs/core/system";
import {
  defineCollisions,
  useBoxCollider,
  useCharacterController,
  useKinematicBody,
} from "@gwenjs/physics2d";

declare const jump: { readonly isJustTriggered: boolean };

export const Groups = defineCollisions({ hero: ["ground", "enemy", "coin"], enemy: ["ground"], ground: [], coin: [] });

export const EnemyActor = defineActor(() => {
  const self = useSelf();
  const body = useKinematicBody();
  useBoxCollider({ w: 16, h: 16, group: Groups.enemy });
  onUpdate(() => body.setVelocity(-60, 0));
  return { squash: () => self.release() };
});

export const CoinActor = defineActor(() => {
  const self = useSelf();
  useBoxCollider({ w: 16, h: 16, sensor: true, group: Groups.coin }).onEnter(() => self.release());
});

export const HeroActor = defineActor(() => {
  const enemies = useActorLookup(EnemyActor);
  const hero = useCharacterController();
  useBoxCollider({ w: 16, h: 32, group: Groups.hero });
  const velocity = { x: 120, y: 0 };

  hero.onMeet((other, contact) => {
    const enemy = enemies.get(other);
    if (!enemy) return;
    if (contact.normalY < -0.7) enemy.squash(); // +Y down: the hero is on top
    else {
      hero.teleport(0, 0);
      velocity.y = 0;
    }
  });

  onUpdate((dt) => {
    velocity.y = hero.grounded ? (jump.isJustTriggered ? -300 : 0) : velocity.y + 900 * dt;
    hero.move(velocity, dt);
  });
});
```

- An enemy: `onMeet` tells of it, and `contact.normalY` says which side. Under -0.7, the hero is on top.
- A platform: `onMeet` tells of it too. Leave it alone: it carries the hero, there is nothing to write.
- A sensor: `onMeet` says nothing of it. Use `onEnter`, on the sensor or on the hero's collider. It tells of any body, so sort or use groups.

A hero gets no `onContact` from a kinematic enemy or from the floor: `onMeet` is the event for it.

The pool guard, the order and a still hero are in [Meet other bodies](#meet-other-bodies). An enemy made with `definePrefab` and kept in a pool needs a component in its prefab, or its body stays after a release ([`CORE:ACTOR_POOL_NO_COMPONENT`](/api/errors#core-actor-pool-no-component)).

## What it does not do

No gravity, no jump and no input: the velocity is yours. In 2D it does not turn the actor. In 3D it has no one-way platforms.
