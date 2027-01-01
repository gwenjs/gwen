/**
 * Tilemap physics chunk types.
 */

import type { Vec2 } from "@gwenjs/math";
import type { EntityId } from "@gwenjs/schema";
import type {
  PhysicsColliderShape,
  PhysicsMaterialPreset,
  PhysicsMaterialPresetName,
} from "./materials";
import type { PhysicsGroup } from "@gwenjs/physics-core";
import type { PhysicsGroundedRole } from "./bodies";
import type { CollisionContact } from "./events";
import type { Physics2DAPI } from "./api";

export const TILEMAP_PHYSICS_CHUNK_FORMAT_VERSION = 1;

export interface TilemapChunkRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TilemapPhysicsChunk {
  key: string;
  chunkX: number;
  chunkY: number;
  checksum: string;
  rects: ReadonlyArray<TilemapChunkRect>;
  colliders: ReadonlyArray<PhysicsColliderDef>;
}

export interface TilemapPhysicsChunkMap {
  formatVersion: number;
  /** The name it was baked with. Absent with none. */
  name?: string;
  mapWidthTiles: number;
  mapHeightTiles: number;
  chunkSizeTiles: number;
  tileSizePx: number;
  chunks: ReadonlyArray<TilemapPhysicsChunk>;
}

export interface BuildTilemapPhysicsChunksInput {
  /**
   * The name of the map: each chunk key is then `"<name>/<chunkX>:<chunkY>"`, else
   * `"<chunkX>:<chunkY>"`. Name each map you load by hand: two maps with no name share their keys,
   * and one takes the place of the other.
   */
  name?: string;
  tiles: ReadonlyArray<number>;
  mapWidthTiles: number;
  mapHeightTiles: number;
  chunkSizeTiles?: number;
  tileSizePx?: number;
  isSolidTile?: (tileValue: number, x: number, y: number) => boolean;
}

export interface PatchTilemapPhysicsChunkInput {
  source: BuildTilemapPhysicsChunksInput;
  chunkX: number;
  chunkY: number;
  previous: TilemapPhysicsChunkMap;
}

export interface Physics2DHelperContext {
  physics: Physics2DAPI;
}

export interface PhysicsEntitySnapshot {
  entityId: EntityId;
  position: { x: number; y: number; rotation: number } | null;
  velocity: Vec2 | null;
}

export type ResolvedCollisionContact = CollisionContact;

export interface TilemapChunkOrchestrator {
  syncVisibleChunks(chunks: ReadonlyArray<{ chunkX: number; chunkY: number }>): void;
  patchChunk(chunkX: number, chunkY: number, nextSource: BuildTilemapPhysicsChunksInput): void;
  dispose(): void;
}

export interface PhysicsColliderDef extends PhysicsMaterialPreset {
  id?: string;
  colliderId?: number;
  shape: PhysicsColliderShape;
  material?: PhysicsMaterialPresetName | PhysicsMaterialPreset;
  hw?: number;
  hh?: number;
  radius?: number;
  offsetX?: number;
  offsetY?: number;
  isSensor?: boolean;
  groundedRole?: PhysicsGroundedRole;
  /** The group of this collider. It wins over the one of the chunk. Lost when baked to JSON. */
  group?: PhysicsGroup;
}

export const PHYSICS2D_BRIDGE_SCHEMA_VERSION = 2;
export const PHYSICS2D_EVENTS_RING_FORMAT_VERSION = 2;
/** `repr(C)` size of `PhysicsCollisionEvent`: four `u32`, a `u8` flag padded to 4, two `f32`. */
export const PHYSICS2D_WASM_EVENT_STRIDE = 28;
