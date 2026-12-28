import { GwenError } from "@gwenjs/schema";
import type { WasmSurfaceHandle, WasmSurfaceSpec } from "@gwenjs/schema";

import type { CoreVariant, WasmBridge, WasmEngineBase } from "./wasm-bridge-types.js";
import { getWasmBridge } from "./wasm-bridge.js";
import { hasKey } from "../utils/guards.js";
import { poisonWasmBridge, toGwenWasmError } from "./wasm-errors.js";

/** Thrown by `requireExports` when a declared name is absent. */
const BridgeErrorCodes = {
  WASM_EXPORT_MISSING: "CORE:WASM_EXPORT_MISSING",
} as const;

// Declared once in `@gwenjs/schema`. Core re-exports them from this entry.
export type { WasmSurfaceHandle, WasmSurfaceSpec };

/* @__NO_SIDE_EFFECTS__ */
export function defineWasmSurface<Exports extends object = WasmEngineBase>(
  spec: WasmSurfaceSpec<Exports>,
): WasmSurfaceSpec<Exports> {
  return {
    id: spec.id,
    exports: spec.exports,
    codePrefix: spec.codePrefix,
  };
}

/**
 * Bind `surface` to the current engine.
 * Outside `engine.run`, or when the engine has no `wasm:bridge` service, this throws
 * `CORE:OUTSIDE_ENGINE_CONTEXT`. The default composable name is `"useWasmSurface"`.
 */
export function useWasmSurface<Exports extends object = WasmEngineBase>(
  surface: WasmSurfaceSpec<Exports>,
  composable = "useWasmSurface",
): WasmSurfaceHandle<Exports> {
  return new SurfaceHandle(getWasmBridge(composable), surface);
}

function liveExports<Exports extends object>(engine: WasmEngineBase): Exports;
function liveExports(engine: WasmEngineBase): WasmEngineBase {
  return engine;
}

class SurfaceHandle<Exports extends object = WasmEngineBase> implements WasmSurfaceHandle<Exports> {
  readonly variant: CoreVariant;
  private readonly bridge: WasmBridge;
  private readonly names: readonly (keyof Exports & string)[];
  private readonly id: string;
  private readonly accepts: (code: unknown) => code is string;

  constructor(bridge: WasmBridge, surface: WasmSurfaceSpec<Exports>) {
    this.bridge = bridge;
    this.variant = bridge.variant;
    this.names = surface.exports;
    this.id = surface.id;
    const prefix = surface.codePrefix;
    this.accepts = (code): code is string => typeof code === "string" && code.startsWith(prefix);
  }

  get exports(): Exports {
    return liveExports(this.bridge.engine());
  }

  get memory(): WebAssembly.Memory | null {
    return this.bridge.getLinearMemory();
  }

  allocSharedBuffer(byteLength: number): number {
    return this.bridge.allocSharedBuffer(byteLength);
  }

  freeSharedBuffer(ptr: number, byteLength: number): void {
    this.bridge.freeSharedBuffer(ptr, byteLength);
  }

  requireExports(): void {
    const engine = this.bridge.engine();
    const missing: string[] = [];
    for (const name of this.names) {
      if (!hasKey(engine, name) || typeof engine[name] !== "function") missing.push(name);
    }
    if (missing.length === 0) return;
    throw new GwenError(
      BridgeErrorCodes.WASM_EXPORT_MISSING,
      `Missing WASM exports: ${missing.join(", ")}. Surface ${this.id}.`,
      {
        composable: "useWasmSurface",
      },
    );
  }

  mapError(err: unknown, exportName: string): unknown {
    return toGwenWasmError(
      err,
      exportName,
      (cause) => {
        poisonWasmBridge(this.bridge, cause);
      },
      this.accepts,
    );
  }

  call<R>(exportName: keyof Exports & string, fn: () => R): R {
    try {
      return fn();
    } catch (error: unknown) {
      const mapped = this.mapError(error, exportName);
      if (mapped instanceof Error) throw mapped;
      throw mapped;
    }
  }
}
