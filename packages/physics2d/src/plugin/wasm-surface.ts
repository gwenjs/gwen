/**
 * @fileoverview The physics2d surface on the core WASM bridge.
 *
 * The plugin reads its exports, memory and error mapping through
 * `useWasmSurface(PHYSICS2D_SURFACE)` from `@gwenjs/core/bridge`.
 */

import type { WasmBridge } from "@gwenjs/core";
import { defineWasmSurface } from "@gwenjs/core/bridge";
import type { WasmSurfaceHandle, WasmSurfaceSpec } from "@gwenjs/core/bridge";
import { PHYSICS2D_WASM_EXPORTS } from "./wasm-export-names";

/** The 2D member of the public bridge type: the one that declares `physics_init`. */
export type Physics2DWasmBridge = Extract<
  ReturnType<WasmBridge["getPhysicsBridge"]>,
  { physics_init: unknown }
>;

/** The physics2d surface: its glue type, its declared exports and its error-code prefix. */
export const PHYSICS2D_SURFACE: WasmSurfaceSpec<Physics2DWasmBridge> =
  defineWasmSurface<Physics2DWasmBridge>({
    id: "physics2d",
    exports: PHYSICS2D_WASM_EXPORTS,
    codePrefix: "PHYSICS2D:",
  });

/** The physics2d surface bound to one engine. */
export type Physics2DSurface = WasmSurfaceHandle<Physics2DWasmBridge>;
