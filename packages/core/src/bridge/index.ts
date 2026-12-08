import { GwenError } from "@gwenjs/schema";

import type { CoreVariant, WasmBridge, WasmEngine } from "../engine/wasm-bridge-types.js";
import { getWasmBridge, poisonWasmBridge, toGwenWasmError } from "../internal.js";

/** Thrown by `requireExports` when a declared name is absent. */
const BridgeErrorCodes = {
  WASM_EXPORT_MISSING: "CORE:WASM_EXPORT_MISSING",
} as const;

/** Names this surface may call. The value is the live glue, typed as these names only. */
export interface WasmSurface<Names extends readonly (keyof WasmEngine)[]> {
  readonly names: Names;
  readonly codePrefix?: string;
}

/** One surface bound to the current engine. `exports` is that engine's live glue. */
export interface WasmSurfaceHandle<Names extends readonly (keyof WasmEngine)[]> {
  readonly variant: CoreVariant;
  readonly exports: { readonly [K in Names[number]]: WasmEngine[K] };
  requireExports(): void;
  mapError(err: unknown, exportName: string): unknown;
  call<R>(exportName: Names[number] & string, fn: () => R): R;
}

type ExportView<Names extends readonly (keyof WasmEngine)[]> = {
  readonly [K in Names[number]]: WasmEngine[K];
};

export function defineWasmSurface<const Names extends readonly (keyof WasmEngine)[]>(spec: {
  readonly exports: Names;
  readonly codePrefix?: string;
}): WasmSurface<Names> {
  if (spec.codePrefix === undefined) return { names: spec.exports };
  return { names: spec.exports, codePrefix: spec.codePrefix };
}

/**
 * Bind `surface` to the current engine.
 * Outside `engine.run`, or when the engine has no `wasm:bridge` service, this throws
 * `CORE:OUTSIDE_ENGINE_CONTEXT`. The default composable name is `"useWasmSurface"`.
 */
export function useWasmSurface<const Names extends readonly (keyof WasmEngine)[]>(
  surface: WasmSurface<Names>,
  composable = "useWasmSurface",
): WasmSurfaceHandle<Names> {
  return new SurfaceHandle(getWasmBridge(composable), surface);
}

function liveExports<Names extends readonly (keyof WasmEngine)[]>(
  engine: WasmEngine,
  _names: Names,
): ExportView<Names>;
function liveExports(engine: WasmEngine): WasmEngine {
  return engine;
}

class SurfaceHandle<
  Names extends readonly (keyof WasmEngine)[],
> implements WasmSurfaceHandle<Names> {
  readonly variant: CoreVariant;
  private readonly bridge: WasmBridge;
  private readonly names: Names;
  private readonly accepts: ((code: unknown) => code is string) | undefined;

  constructor(bridge: WasmBridge, surface: WasmSurface<Names>) {
    this.bridge = bridge;
    this.variant = bridge.variant;
    this.names = surface.names;
    const prefix = surface.codePrefix;
    this.accepts =
      prefix === undefined
        ? undefined
        : (code): code is string => typeof code === "string" && code.startsWith(prefix);
  }

  get exports(): ExportView<Names> {
    return liveExports(this.bridge.engine(), this.names);
  }

  requireExports(): void {
    const engine = this.bridge.engine();
    const missing: string[] = [];
    for (const name of this.names) {
      if (typeof Reflect.get(engine, name) !== "function") missing.push(name);
    }
    if (missing.length === 0) return;
    throw new GwenError(
      BridgeErrorCodes.WASM_EXPORT_MISSING,
      `Missing WASM exports: ${missing.join(", ")}.`,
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

  call<R>(exportName: Names[number] & string, fn: () => R): R {
    try {
      return fn();
    } catch (error: unknown) {
      const mapped = this.mapError(error, exportName);
      if (mapped instanceof Error) throw mapped;
      throw mapped;
    }
  }
}
