import type { WasmRegionView, WasmRingBuffer } from "../wasm-module-handle";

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
   * Each region creates a {@link WasmRegionView} backed by WASM linear memory.
   */
  readonly memory?: { regions: import("../wasm-module-handle.js").WasmMemoryRegion[] };
  /**
   * Ring-buffer channels for TS↔WASM message passing.
   * Each channel creates a {@link WasmRingBuffer} accessible via `handle.channel(name)`.
   */
  readonly channels?: import("../wasm-module-handle.js").WasmChannelOptions[];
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

/**
 * A live, typed handle to a loaded WASM module.
 * Provides access to exports and, when present, the module's linear memory.
 *
 * @template Exports - Shape of the module's exported functions/memories.
 *
 * @example
 * ```typescript
 * // Declare 'myMod' once, by augmenting the interface that `@gwenjs/core` exports:
 * declare module "@gwenjs/core" {
 *   interface GwenWasmModules {
 *     myMod: WebAssembly.Exports & { update(): void }
 *   }
 * }
 *
 * const handle = engine.getWasmModule('myMod')
 * handle.exports.update()
 * if (handle.memory) {
 *   const view = new Float32Array(handle.memory.buffer)
 * }
 * ```
 */
export interface WasmModuleHandle<Exports extends WebAssembly.Exports = WebAssembly.Exports> {
  /** The unique name this module was registered under. */
  readonly name: string;
  /** Typed exports from the instantiated WASM module. */
  readonly exports: Exports;
  /**
   * The module's linear memory export, if the WASM binary exports `"memory"`.
   * `undefined` when the binary does not export memory.
   *
   * @remarks
   * After `memory.grow()`, all `TypedArray` views backed by `memory.buffer` are
   * detached. Always create a fresh view per access and never cache it across frames.
   */
  readonly memory: WebAssembly.Memory | undefined;
  /**
   * Returns a live typed view accessor for a named memory region.
   * Throws if the region was not declared in `WasmModuleOptions.memory.regions`.
   *
   * @param regionName - The name declared in the module options.
   * @returns A {@link WasmRegionView} backed by WASM linear memory.
   */
  region(regionName: string): WasmRegionView;
  /**
   * Returns the ring-buffer channel with the given name.
   * Throws if the channel was not declared in `WasmModuleOptions.channels`.
   *
   * @param channelName - The name declared in the module options.
   * @returns A {@link WasmRingBuffer} for TS↔WASM message passing.
   */
  channel(channelName: string): WasmRingBuffer;
}

/**
 * Augmentable registry of loaded WASM module names to their export types.
 * Module authors augment this by hand, the same way as {@link GwenProvides}.
 * Generation from the registration call is not done here.
 */
export interface GwenWasmModules {}
