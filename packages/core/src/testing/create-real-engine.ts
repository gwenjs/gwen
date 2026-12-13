/// <reference types="node" />

import { createEngine } from "../engine/engine-factory.js";
import { SceneEnginePlugin } from "../scene/engine-plugin.js";
import type { GwenEngineOptions } from "../engine/engine-types.js";
import type { GwenEngine } from "../engine/types/engine.js";
import { WasmBridgeImpl } from "../bridge/wasm-bridge.js";
import { resetAutoFallbackLog as clearAutoFallbackFlags } from "../bridge/wasm-instance-provider.js";
import type { CoreVariant } from "../bridge/wasm-bridge-types.js";
import { nodeArtefactUrls } from "./wasm-artifacts.js";

export interface RealEngineHandle {
  readonly engine: GwenEngine;
  readonly bridge: WasmBridgeImpl;
  advance(frames: number, dt: number): Promise<void>;
  dispose(): Promise<void>;
}

export interface CreateRealEngineOptions {
  readonly variant: CoreVariant;
  readonly maxEntities: number;
  readonly debug?: boolean;
  /** Fixed-step rate forwarded to `createEngine`. Absent means the engine default. */
  readonly physicsHz?: number;
  /** Logger options forwarded to `createEngine`. Absent means the engine default. */
  readonly logger?: GwenEngineOptions["logger"];
  /**
   * Installs `SceneEnginePlugin` the way the bootstrap does, so plugin repositories
   * test scenes through `@gwenjs/core/testing` and never import `@gwenjs/core/bootstrap`.
   */
  readonly scenes?: true;
}

/**
 * Boot a real {@link GwenEngine} on the real `gwen-core` wasm binary.
 * `jsUrl` / `wasmUrl` go to `bridge.init` only — they are not engine options.
 *
 * Lives on `@gwenjs/core/testing` so satellite suites can reuse it.
 * It does not import vitest, and it is not exported from the runtime entry.
 */
export async function createRealEngine(
  options: CreateRealEngineOptions,
): Promise<RealEngineHandle> {
  const { jsUrl, wasmUrl } = nodeArtefactUrls(options.variant);

  const bridge = new WasmBridgeImpl();
  await bridge.init(options.variant, {
    maxEntities: options.maxEntities,
    jsUrl,
    wasmUrl,
    wasmInstance: "shared",
  });
  const engine = await createEngine({
    variant: options.variant,
    maxEntities: options.maxEntities,
    debug: options.debug ?? false,
    ...(options.physicsHz !== undefined ? { physicsHz: options.physicsHz } : {}),
    ...(options.logger !== undefined ? { logger: options.logger } : {}),
    _bridge: bridge,
  });
  if (options.scenes === true) {
    await engine.use(SceneEnginePlugin());
  }

  let started = false;
  let disposed = false;

  return {
    engine,
    bridge,
    async advance(frames: number, dt: number): Promise<void> {
      if (!started) {
        await engine.startExternal();
        started = true;
      }
      for (let frame = 0; frame < frames; frame += 1) {
        await engine.advance(dt);
      }
    },
    async dispose(): Promise<void> {
      if (disposed) return;
      disposed = true;
      try {
        await engine.stop();
      } finally {
        bridge.dispose();
      }
    },
  };
}

export function resetAutoFallbackLog(): void {
  clearAutoFallbackFlags();
}
