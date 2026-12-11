/**
 * Wasm surface types a plugin names without `@gwenjs/core`: the entity handle, the base
 * exports every core variant has, and the surface spec and handle.
 *
 * `@gwenjs/core` re-exports every name from the entry it uses today.
 *
 * @module
 */

import type { GwenCoreBuildName } from "./engine-config.js";
import type { WasmEngineBase } from "./wasm-exports.generated.js";

/**
 * Opaque entity handle from Rust (index + generation pair).
 * Both fields must be passed back to safely detect stale references.
 */
export interface WasmEntityId {
  readonly index: number;
  readonly generation: number;
  /** Glue destructor. Absent on the plain object {@link WasmBridge.createEntity} returns. */
  free?(): void;
}

// Generated from the glue. Core and schema share this one declaration.
export type { WasmEngineBase };

/**
 * One plugin-owned surface.
 * `Exports` is the plugin's glue type. It defaults to the base exports.
 * Core holds no 2D or 3D type here.
 */
export interface WasmSurfaceSpec<Exports extends object = WasmEngineBase> {
  readonly id: string;
  readonly exports: readonly (keyof Exports & string)[];
  readonly codePrefix: string;
}

/** One surface bound to the current engine. `exports` is the base exports and that plugin's live glue. */
export interface WasmSurfaceHandle<Exports extends object = WasmEngineBase> {
  readonly variant: GwenCoreBuildName;
  readonly exports: WasmEngineBase & Exports;
  requireExports(): void;
  readonly memory: WebAssembly.Memory | null;
  mapError(err: unknown, exportName: string): unknown;
  call<R>(exportName: keyof Exports & string, fn: () => R): R;
  allocSharedBuffer(byteLength: number): number;
  freeSharedBuffer(ptr: number, byteLength: number): void;
}
