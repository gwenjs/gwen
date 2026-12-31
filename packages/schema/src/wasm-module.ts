/**
 * A loaded community WASM module: its handle, a region view, a ring buffer and the channel options.
 *
 * Types only. `@gwenjs/core` re-exports every name, and its view and ring-buffer classes
 * implement {@link WasmRegionView} and {@link WasmRingBuffer}.
 *
 * @module
 */

/**
 * Configuration for a ring-buffer channel between TypeScript and WASM.
 */
export interface WasmChannelOptions {
  /** Stable name used to access the channel: `handle.channel('commands')`. */
  name: string;
  /** Data flow direction. */
  direction: "ts→wasm" | "wasm→ts";
  /** Maximum number of items in the ring buffer. */
  capacity: number;
  /** Size of one item in bytes. Must be a multiple of 4. */
  itemByteSize: number;
  /**
   * Optional explicit byte offset override. When omitted, the engine
   * auto-detects the offset by calling `gwen_{name}_ring_ptr()` on the
   * module exports. Falls back to 65536 if neither is available.
   */
  byteOffset?: number;
}

/**
 * A lazy typed view into a named WASM memory region.
 *
 * A new TypedArray is created on each property access so views are always
 * backed by the current `ArrayBuffer` after a `memory.grow()` call.
 *
 * @example
 * ```typescript
 * const agents = handle.region('agents')
 * agents.f32[0] = 1.0   // always live — never stale after memory.grow()
 * ```
 */
export interface WasmRegionView {
  /** Raw byte buffer slice for this region (copy). */
  readonly buffer: ArrayBuffer;
  /** Live `Uint8Array` view into this region. */
  readonly u8: Uint8Array;
  /** Live `Uint16Array` view into this region. */
  readonly u16: Uint16Array;
  /** Live `Uint32Array` view into this region. */
  readonly u32: Uint32Array;
  /** Live `Int8Array` view into this region. */
  readonly i8: Int8Array;
  /** Live `Int16Array` view into this region. */
  readonly i16: Int16Array;
  /** Live `Int32Array` view into this region. */
  readonly i32: Int32Array;
  /** Live `Float32Array` view into this region. */
  readonly f32: Float32Array;
  /** Live `Float64Array` view into this region. */
  readonly f64: Float64Array;
}

/**
 * A fixed-capacity ring buffer backed by WASM linear memory.
 *
 * Used for efficient TS↔WASM message passing without heap allocation on each transfer.
 *
 * @example
 * ```typescript
 * const cmd = handle.channel('commands')
 * const data = new Float32Array([1, 0, 0, 0])
 * if (cmd.push(data)) {
 *   console.log('command enqueued')
 * }
 * ```
 */
export interface WasmRingBuffer {
  /**
   * Enqueue `data` into the ring buffer.
   *
   * @param data - The item to enqueue. Must be exactly `itemByteSize` bytes.
   * @returns `true` if the item was enqueued; `false` if the buffer is full.
   */
  push(data: ArrayBufferView): boolean;
  /**
   * Dequeue one item from the ring buffer into `dest`.
   *
   * @param dest - Destination buffer. Must be at least `itemByteSize` bytes.
   * @returns `true` if an item was read; `false` if the buffer is empty.
   */
  pop(dest: ArrayBufferView): boolean;
  /** `true` when no items are available. */
  readonly empty: boolean;
  /** `true` when no more items can be pushed. */
  readonly full: boolean;
  /** Number of items currently in the buffer. */
  readonly length: number;
}

/**
 * A live, typed handle to a loaded WASM module.
 * Provides access to exports and, when present, the module's linear memory.
 *
 * @template Exports - Shape of the module's exported functions/memories.
 *
 * @example
 * ```typescript
 * // Declare 'myMod' once, by augmenting the interface that `@gwenjs/schema` exports:
 * declare module "@gwenjs/schema" {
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
