import type { WasmChannelOptions, WasmMemoryRegion, WasmModuleHandle } from "@gwenjs/schema";

export type { GwenWasmModules } from "@gwenjs/schema";
export type { WasmModuleHandle } from "@gwenjs/schema";

/**
 * Options for loading a community WASM module via {@link GwenEngine.loadWasmModule}.
 * Pass exactly one of `url`, `bytes` or `module`.
 *
 * @template Exports - Shape of the module's exported functions/memories.
 *
 * @example
 * ```typescript
 * const handle = await engine.loadWasmModule<{ step: (dt: number) => void }>({
 *   name: 'myMod',
 *   url: new URL('./my-mod.wasm', import.meta.url),
 *   step: (h, dt) => (h.exports as { step: (dt: number) => void }).step(dt),
 * })
 * ```
 *
 * @example
 * ```typescript
 * const handle = await engine.loadWasmModule({ name: 'myMod', bytes: wasmBytes })
 * ```
 */
export interface WasmModuleOptions<Exports extends WebAssembly.Exports = WebAssembly.Exports> {
  /** Unique name used to retrieve the module later via {@link GwenEngine.getWasmModule}. */
  readonly name: string;
  /** URL of the `.wasm` binary. Accepts a `URL` object or a string. */
  readonly url?: URL | string | undefined;
  /** Raw WASM bytes. Compiled in process, with no fetch. */
  readonly bytes?: BufferSource | undefined;
  /** Already compiled module. Instantiated with no fetch and no compile. */
  readonly module?: WebAssembly.Module | undefined;
  /**
   * Byte cap checked before compile for `url` and `bytes` sources; default 16 MiB (16 777 216).
   * A `module` source is already compiled and is not checked.
   */
  readonly maxBytes?: number | undefined;
  /**
   * Named memory regions to expose via `handle.region(name)`.
   * Each region creates a `WasmRegionView` backed by WASM linear memory.
   */
  readonly memory?: { regions: WasmMemoryRegion[] };
  /**
   * Ring-buffer channels for TS↔WASM message passing.
   * Each channel creates a `WasmRingBuffer` accessible via `handle.channel(name)`.
   */
  readonly channels?: WasmChannelOptions[];
  /**
   * Name of a `memory.regions` entry that receives the per-frame transform copy.
   * Absent means no copy, and `transform_buffer_ptr()` returns 0.
   */
  readonly transformRegion?: string;
  /**
   * Optional per-frame step callback.
   * Called during Phase 4 of every frame with the live handle and delta time in seconds.
   * @param handle - The live module handle with typed exports and memory.
   * @param dt - Delta time in seconds since the last frame.
   */
  readonly step?: (handle: WasmModuleHandle<Exports>, dt: number) => void;
}
