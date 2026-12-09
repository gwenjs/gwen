import { useWasmSurface } from "@gwenjs/core/bridge";
import { clearActiveEngine, setActiveEngine } from "@gwenjs/core/testing";

import type { Physics3DWasmBridge } from "../../src/plugin/bridge";
import { PHYSICS3D_SURFACE, type Physics3DSurface } from "../../src/plugin/wasm-surface";
import { fakeEngine } from "./fake-engine";

/** What a fake `wasm:bridge` service does besides answering the table. */
export interface WasmBridgeOptions {
  /** The linear memory. Default: one fresh page. `null`: the bridge has no memory. */
  readonly memory?: WebAssembly.Memory | null;
  /** Answer of `allocSharedBuffer`. Default: `0`. */
  readonly alloc?: (byteLength: number) => number;
  /** Called by `freeSharedBuffer`. Default: nothing. */
  readonly free?: (ptr: number, byteLength: number) => void;
}

/**
 * A fake `wasm:bridge` service. It reaches the table through `engine()` only, as the
 * core bridge entry reads it.
 *
 * @param table - The export table `engine()` answers.
 * @param options - Memory and shared-buffer behaviour.
 */
export function wasmBridgeService(table: Physics3DWasmBridge, options: WasmBridgeOptions = {}) {
  const memory =
    options.memory === undefined ? new WebAssembly.Memory({ initial: 1 }) : options.memory;
  return {
    variant: "physics3d" as const,
    engine: () => table,
    getLinearMemory: () => memory,
    allocSharedBuffer: options.alloc ?? (() => 0),
    freeSharedBuffer: options.free ?? (() => {}),
  };
}

/**
 * The physics3d surface bound to a fake `wasm:bridge` service, for a test that builds a
 * plugin context by hand. The engine context is released before this returns.
 *
 * @param service - A service from `wasmBridgeService`.
 */
export function surfaceOf(service: ReturnType<typeof wasmBridgeService>): Physics3DSurface {
  const engine = fakeEngine({
    tryInject: (name: string) => (name === "wasm:bridge" ? service : undefined),
  });
  setActiveEngine(engine);
  try {
    return useWasmSurface(PHYSICS3D_SURFACE, "test");
  } finally {
    clearActiveEngine();
  }
}
