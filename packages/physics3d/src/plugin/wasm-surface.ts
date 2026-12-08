/**
 * @fileoverview The physics3d surface on the core WASM bridge.
 *
 * The plugin reads its build name, exports, memory, shared buffers and error mapping
 * through `useWasmSurface(PHYSICS3D_SURFACE)` from `@gwenjs/core/bridge`.
 */

import { defineWasmSurface } from "@gwenjs/core/bridge";
import type { WasmSurfaceHandle } from "@gwenjs/core/bridge";
import type { Physics3DWasmBridge } from "./bridge";
import { PHYSICS3D_WASM_EXPORTS } from "./wasm-export-names";

/** The physics3d surface: its glue type, its declared exports and its error-code prefix. */
export const PHYSICS3D_SURFACE = defineWasmSurface<Physics3DWasmBridge>({
  id: "physics3d",
  exports: PHYSICS3D_WASM_EXPORTS,
  codePrefix: "PHYSICS3D:",
});

/** The physics3d surface bound to one engine. */
export type Physics3DSurface = WasmSurfaceHandle<Physics3DWasmBridge>;
