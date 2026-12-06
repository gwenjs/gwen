# @gwenjs/physics2d

2D physics plugin for GWEN (Rapier2D + WASM).

This documentation is plugin-specific, not engine-wide.

## Installation

```bash
pnpm add @gwenjs/physics2d
```

## Quick start

```ts
import { defineConfig } from "@gwenjs/app";
import { Physics2DPlugin } from "@gwenjs/physics2d";

export default defineConfig({
  plugins: [
    Physics2DPlugin({
      gravity: { x: 0, y: +490.5 },
      maxEntities: 10000,
      qualityPreset: "medium",
      eventMode: "pull",
      coalesceEvents: true,
    }),
  ],
});
```

## What the plugin provides

- `physics2d` service (runtime API): bodies, colliders, velocity, impulses, collision batches.
- Global hooks: `physics:collision`, `physics:collision:batch`, `physics:sensor:changed`, `physics2d:body-disabled`.
- Prefab extension `extensions.physics2d` with legacy bridge + vNext `colliders[]`.
- Material presets: `default`, `ice`, `rubber`.
- Tilemap helpers and chunk streaming runtime.
- Systems: `createPhysicsKinematicSyncSystem({ positionComponent })` and `createPlatformerGroundedSystem()`.

## Tree-shakable imports (Sprint 8)

```ts
import { Physics2DPlugin } from "@gwenjs/physics2d";
import { buildTilemapPhysicsChunks } from "@gwenjs/physics2d/tilemap";
import { PHYSICS_MATERIAL_PRESETS } from "@gwenjs/physics2d/debug";
```

Available entry points:

- `@gwenjs/physics2d` (full)
- `@gwenjs/physics2d/helpers`
- `@gwenjs/physics2d/helpers/queries`
- `@gwenjs/physics2d/helpers/movement`
- `@gwenjs/physics2d/helpers/contact`
- `@gwenjs/physics2d/helpers/static-geometry`
- `@gwenjs/physics2d/helpers/orchestration`
- `@gwenjs/physics2d/tilemap`
- `@gwenjs/physics2d/debug`

### Helpers quick examples

```ts
import { getSpeed } from "@gwenjs/physics2d/helpers/queries";
import { applyDirectionalImpulse } from "@gwenjs/physics2d/helpers/movement";
import { createTilemapChunkOrchestrator } from "@gwenjs/physics2d/helpers/orchestration";
```

## Key config options

- `qualityPreset?: 'low' | 'medium' | 'high' | 'esport'`
- `maxLinearVelocity?: number` (default `400 * pixelsPerMeter`, world units per second)
- `ccdEnabled?: boolean` (global fallback)
- `coalesceEvents?: boolean`
- `eventMode?: 'pull' | 'hybrid'`
- `compat?: { legacyPrefabColliderProps?: boolean; legacyCollisionJsonParser?: boolean }`

## Recommended runtime pattern

1. Declare physics in prefabs with `extensions.physics2d.colliders[]`.
2. Prefer `physics.getCollisionContacts()` in gameplay systems (EntityId-first).
3. For one-entity filtering, use `getEntityCollisionContacts(physics, entityId)` from `@gwenjs/physics2d/helpers/contact`.
4. Use `physics.getCollisionEventsBatch()` when raw slot-level diagnostics are needed.
5. Use tilemap chunk helpers for large maps; patch chunks incrementally.

## Prefab example (vNext)

```ts
import { defineComponent, Types } from "@gwenjs/core";
import { definePrefab } from "@gwenjs/core/actor";

const Position = defineComponent({
  name: "BulletPosition",
  schema: { x: Types.f32, y: Types.f32 },
  defaults: { x: 0, y: 0 },
});

export const BulletPrefab = definePrefab([{ def: Position, defaults: { x: 0, y: 0 } }], {
  extensions: {
    physics2d: {
      bodyType: "dynamic",
      ccdEnabled: true,
      colliders: [{ shape: "ball", radius: 4 }],
    },
  },
});
```

## Documentation index

- API: [docs/api/physics2d.md](../../docs/api/physics2d.md)
- Migration: [docs/api/physics-core.md#migration](../../docs/api/physics-core.md#migration)
- Tilemap: `docs/TILEMAP.md`
- Hooks: `docs/hooks.md`
- Systems: `docs/systems.md`

## Public exports

### `.`

Values: `BODY_KIND_CODE`, `Physics2DErrorCodes`, `Physics2DPlugin`, `Physics2DStaleBodyHandleError`, `Physics2DStaleEntityError`, `QUALITY_PRESET_CODE`, `SENSOR_ID_FOOT`, `buildTilemapPhysicsChunks`, `createPhysicsKinematicSyncSystem`, `createPlatformerGroundedSystem`, `defineLayers`, `onContact`, `onSensorEnter`, `onSensorExit`, `patchTilemapPhysicsChunk`, `useBoxCollider`, `useCapsuleCollider`, `useCollider`, `useDynamicBody`, `useKinematicBody`, `usePhysics2D`, `useRigidBody`, `useShape`, `useSphereCollider`, `useStaticBody`

Types: `BodyKind`, `BoxColliderHandle`, `BoxColliderOptions`, `CapsuleColliderHandle`, `CapsuleColliderOptions`, `CircleColliderHandle`, `ColliderOptions`, `CollisionContact`, `CollisionEvent`, `CollisionEventsBatch`, `DynamicBodyHandle`, `DynamicBodyOptions`, `InternalCollisionEventsBatch`, `KinematicBodyHandle`, `KinematicBodyOptions`, `Physics2DAPI`, `Physics2DConfig`, `Physics2DErrorCode`, `Physics2DLayerDefinition`, `Physics2DPluginHooks`, `Physics2DPose`, `Physics2DPrefabExtension`, `Physics2DProvides`, `Physics2DVelocity`, `PhysicsColliderDef`, `PhysicsColliderShape`, `PhysicsKinematicSyncSystemOptions`, `PlatformerGroundedSystemOptions`, `QualityPreset`, `SensorState`, `ShapeOptions`, `SphereColliderOptions`, `StaticBodyHandle`, `StaticBodyOptions`, `TilemapPhysicsChunkMap`

`KinematicBodyOptions` — Generic over the dimension: write `KinematicBodyOptions<"2d">`.

`Physics2DErrorCodes` — Error codes emitted by the Physics2D plugin.

`Physics2DStaleBodyHandleError` — Retained export. The plugin does not throw this class. A collider call on an entity with no rigid body throws `PHYSICS2D:BODY_NOT_FOUND`. A call on an entity that is not alive throws `PHYSICS2D:STALE_ENTITY`. WASM `physics_add_box_collider` and `physics_add_ball_collider` still return `PHYSICS2D:STALE_BODY_HANDLE` for an unregistered numeric handle, and `callPhysicsExport` forwards that code.

`Physics2DStaleEntityError` — Thrown when a Physics2D call targets an entity that is not alive.

`InternalCollisionEventsBatch` — Plugin batch whose `events` carry the slot indices omitted from `CollisionEvent`.

`Physics2DErrorCode` — Every value of `Physics2DErrorCodes`.

### `./module`

Values: `default`, `physics2dVitePlugin`

Types: `Physics2DVitePluginOptions`

### `./helpers`

Values: `applyDirectionalImpulse`, `buildStaticGeometryChunk`, `buildTilemapPhysicsChunks`, `createTilemapChunkOrchestrator`, `dedupeContactsByPair`, `getBodySnapshot`, `getEntityCollisionContacts`, `getSpeed`, `isSensorActive`, `loadStaticGeometryChunk`, `moveKinematicByVelocity`, `patchTilemapPhysicsChunk`, `selectContactsForEntityId`, `selectResolvedContactsForEntityId`, `toResolvedContacts`

Types: none

### `./helpers/queries`

Values: `getBodySnapshot`, `getSpeed`, `isSensorActive`

Types: none

### `./helpers/movement`

Values: `applyDirectionalImpulse`, `moveKinematicByVelocity`

Types: none

### `./helpers/contact`

Values: `dedupeContactsByPair`, `getEntityCollisionContacts`, `selectContactsForEntityId`, `selectResolvedContactsForEntityId`, `toResolvedContacts`

Types: none

### `./helpers/static-geometry`

Values: `buildStaticGeometryChunk`, `loadStaticGeometryChunk`

Types: none

### `./helpers/orchestration`

Values: `createTilemapChunkOrchestrator`

Types: none

### `./tilemap`

Values: `TILEMAP_PHYSICS_CHUNK_FORMAT_VERSION`, `buildTilemapPhysicsChunks`, `patchTilemapPhysicsChunk`

Types: `BuildTilemapPhysicsChunksInput`, `PatchTilemapPhysicsChunkInput`, `PhysicsColliderDef`, `TilemapChunkRect`, `TilemapPhysicsChunk`, `TilemapPhysicsChunkMap`

### `./debug`

Values: `BODY_KIND_CODE`, `PHYSICS2D_BRIDGE_SCHEMA_VERSION`, `PHYSICS2D_EVENTS_RING_FORMAT_VERSION`, `PHYSICS_MATERIAL_PRESETS`, `QUALITY_PRESET_CODE`, `readCollisionEventsFromBuffer`

Types: `CollisionEvent`

### `./internal`

no semver guarantee — framework packages and generated code only

Values: `PHYSICS2D_BRIDGE_SCHEMA_VERSION`, `ShapeComponent`

Types: `ShapeData`
