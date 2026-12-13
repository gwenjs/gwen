import type { GwenEngine } from "#gwen/core";
import type { EntityId, IGwenLogger, MemoryView } from "@gwenjs/schema";

import type {
  BodyKind,
  InternalCollisionEvent,
  InternalCollisionEventsBatch,
  Physics2DAPI,
  Physics2DPrefabExtension,
} from "../types/index";
import type { Physics2DSurface } from "./wasm-surface";

export interface P2State {
  loadedTilemapChunks: Map<string, { chunkId: number; checksum: string; bodyHandle: number }>;
  activeSensors: Map<number, Set<number>>;
  entityCollisionCallbacks: Map<number, NonNullable<Physics2DPrefabExtension["onCollision"]>>;
  ownerBySlot: Map<number, EntityId>;
  ownerByHandle: Map<number, EntityId>;
  /** The kind of the body of each owned slot. A 2D body never changes kind. */
  kindBySlot: Map<number, BodyKind>;
  handleBySlot: Map<number, number>;
  /** Chunk body handles. Absent from `ownerBySlot`, so contacts with a chunk are dropped. */
  tilemapHandleBySlot: Map<number, number>;
  ownerChangedSinceStep: Set<number>;
  surface: Physics2DSurface | null;
  currentEngine: GwenEngine | null;
  physicsService: Physics2DAPI | null;
  log: IGwenLogger;
  collisionEvents: MemoryView<"dataview"> | null;
  pooledCollisionEvents: InternalCollisionEvent[];
  cachedCollisionBatch: InternalCollisionEventsBatch | null;
}
