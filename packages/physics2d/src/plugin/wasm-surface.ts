/**
 * @fileoverview The physics2d surface on the core WASM bridge.
 *
 * The plugin reads its exports, memory and error mapping through
 * `useWasmSurface(PHYSICS2D_SURFACE)` from `@gwenjs/core/bridge`.
 */

import { defineWasmSurface } from "@gwenjs/core/bridge";
import type { WasmSurfaceHandle, WasmSurfaceSpec } from "@gwenjs/core/bridge";
import type { Physics2DWasmBridge } from "./bridge";
import { PHYSICS2D_WASM_EXPORTS } from "./wasm-export-names";

export type { Physics2DWasmBridge };

/** The physics2d surface: its glue type, its declared exports and its error-code prefix. */
export const PHYSICS2D_SURFACE: WasmSurfaceSpec<Physics2DWasmBridge> =
  defineWasmSurface<Physics2DWasmBridge>({
    id: "physics2d",
    exports: PHYSICS2D_WASM_EXPORTS,
    codePrefix: "PHYSICS2D:",
  });

/** The physics2d surface bound to one engine. */
export type Physics2DSurface = WasmSurfaceHandle<Physics2DWasmBridge>;
