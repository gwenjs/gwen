import type { GwenEngine } from "#gwen/core";
import type { createPhysicsPlugin } from "@gwenjs/physics-core";
import type { EntityId, IGwenLogger, MemoryView } from "@gwenjs/schema";

import type {
  BodyKind,
  InternalCollisionEvent,
  InternalCollisionEventsBatch,
  Physics2DAPI,
} from "../types/index";
import type { Physics2DSurface } from "./wasm-surface";

/** What `createPhysicsPlugin` hands to its adapter. */
export type AdapterContext = Parameters<Parameters<typeof createPhysicsPlugin>[2]>[2];

export interface P2State extends Pick<AdapterContext, "group"> {
  /** The actors in their factory with a collider of the actor body: a service call builds them. */
  pending: Map<EntityId, { build(): void; shaped?: boolean }>; // `shaped`: dev, a service shape.
  loadedTilemapChunks: Map<
    string,
    // `place`: dev, where the chunk was loaded.
    { chunkId: number; checksum: string; bodyHandle: number; place?: { x: number; y: number } }
  >;
  /** The last chunk id given. Counted, not hashed from the key: two keys never share one. */
  lastChunkId: number;
  ownerBySlot: Map<number, EntityId>;
  ownerByHandle: Map<number, EntityId>;
  /** The kind of the body of each owned slot. A 2D body never changes kind. */
  kindBySlot: Map<number, BodyKind>;
  handleBySlot: Map<number, number>;
  /** Chunk body handles. Absent from `ownerBySlot`, so contacts with a chunk are dropped. */
  tilemapHandleBySlot: Map<number, number>;
  ownerChangedSinceStep: Set<number>;
  /** Owner at the last step of each slot changed since. */
  steppedOwners: Map<number, EntityId>;
  /** The same, one step older: the owners the removed colliders of the last step's events had. */
  removedOwners: Map<number, EntityId>;
  surface: Physics2DSurface | null;
  currentEngine: GwenEngine | null;
  physicsService: Physics2DAPI | null;
  log: IGwenLogger;
  collisionEvents: MemoryView<"dataview"> | null;
  pooledCollisionEvents: InternalCollisionEvent[];
  cachedCollisionBatch: InternalCollisionEventsBatch | null;
  /** Dev only. `PHYSICS2D:COLLISION_EVENTS_DROPPED` logs once per engine state. */
  droppedEventsWarned?: boolean;
}
