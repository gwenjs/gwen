import type { Physics3DWasmBridge } from "./wasm-exports.generated";

/**
 * Internal raw event read from the WASM ring buffer.
 * Carries slot indices not exposed on the public `CollisionContact`.
 */
export type InternalCollisionEvent3D = {
  slotA: number;
  slotB: number;
  aColliderId: number | undefined;
  bColliderId: number | undefined;
  started: boolean;
  aRemoved?: boolean;
  bRemoved?: boolean;
  sensor?: boolean;
};

/** The WASM exports of the physics3d variant, declared once in `./wasm-exports.generated`. */
export type { Physics3DWasmBridge };

/**
 * The physics3d package's name for {@link Physics3DWasmBridge}, the bridge the real-WASM tests
 * type the raw engine with.
 *
 * Body kind encoding used throughout the bridge:
 * - `0` — Fixed (static, infinite mass)
 * - `1` — Dynamic (fully simulated by Rapier)
 * - `2` — KinematicPositionBased (position driven by explicit writes)
 *
 * A fallible export throws an `Error` with a `code` property (`PHYSICS3D:*`, or
 * `CORE:INVALID_SHARED_BUFFER` for the overlap output pointer). It never returns a
 * sentinel for a failure: a `boolean` result is `true` on success, a joint or
 * controller result is the new id or slot. Absence stays a value: an empty
 * `Float32Array` for a vector getter on a missing body, `[0]` for a query miss.
 * The plugin maps a throw to `GwenWasmError` in `./wasm-errors`.
 */
export type WasmEnginePhysics3D = Physics3DWasmBridge;
