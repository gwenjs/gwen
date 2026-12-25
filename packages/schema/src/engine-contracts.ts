/**
 * Engine contracts a plugin names without `@gwenjs/core`: the error bus, the
 * frame, the linear-memory views and the core WASM error.
 *
 * `@gwenjs/core` re-exports every name from its own entry. Its `EngineMemory`
 * and `GwenWasmError` classes implement the types declared here.
 *
 * @module
 */

import type { GwenError, GwenErrorBusBase, GwenErrorPayload } from "./errors.js";

/**
 * Error bus used by the engine.
 *
 * Implemented by `createErrorBus()` in `@gwenjs/core`.
 * Core does not import kit.
 *
 * @example
 * ```typescript
 * import { createErrorBus } from '@gwenjs/core'
 * const engine = await createEngine({ errorBus: createErrorBus() })
 * ```
 */
export interface EngineErrorBus extends GwenErrorBusBase {
  /**
   * Emit a structured error event.
   * Every `on` handler runs first. A fatal event then runs every `onFatal` callback.
   * Both run synchronously inside `emit`.
   * A handler that throws is caught. The other handlers still run.
   */
  emit(event: GwenErrorPayload): void;
  /**
   * Register a listener for every event, including fatal. Runs before `onFatal`.
   * @returns Unsubscribe.
   */
  on(handler: (event: GwenErrorPayload) => void): () => void;
  /**
   * Register a callback that runs after `on` handlers when the level is `fatal`.
   * The engine does not register one that calls `stop()`.
   * @returns Unsubscribe.
   */
  onFatal(cb: () => void): () => void;
  /**
   * Install global `window.onerror` / `unhandledrejection` handlers.
   * Returns a function that removes them.
   * `createEngine()` calls this when `window` exists. `stop()` calls the result.
   */
  install?(): () => void;
}

/**
 * Interpolation state for the display frame currently running.
 * The same object is returned for the life of the engine.
 */
export interface EngineFrame {
  /** Value passed to the latest `engine:render`. `1` before the first render. */
  readonly alpha: number;
  /** `true` after `start()` or `startExternal()` captured `physicsHz > 0`. */
  readonly fixedStep: boolean;
  /**
   * Fixed steps run in the current display frame, from 0 to `maxCatchupSteps`.
   * `1` after a variable (`physicsHz === 0`) frame.
   */
  readonly steps: number;
  /** `true` only while `engine:render` handlers run. */
  readonly rendering: boolean;
}

/**
 * A named slice of WASM linear memory.
 *
 * Accessible on a loaded handle via `handle.region('agents').f32`.
 */
export interface WasmMemoryRegion {
  /** Stable name used to access the view. */
  name: string;
  /** Byte offset from the start of WASM linear memory. */
  byteOffset: number;
  /** Byte length of the region. */
  byteLength: number;
  /** Primary element type for the typed accessor. */
  type: "u8" | "u16" | "u32" | "i8" | "i16" | "i32" | "f32" | "f64";
}

/** Element type of a linear-memory view: a region type, or a raw `DataView`. */
export type MemoryViewType = WasmMemoryRegion["type"] | "dataview";

/** Names one view over linear memory: where it starts and how long it is. */
export interface MemoryViewDescriptor<T extends MemoryViewType> {
  name: string;
  type: T;
  ptr: () => number;
  length: () => number;
  /**
   * `true` says two things: the owner of the view reads `.array` again at each use, and gives the
   * array to nobody. Such a view never warns `CORE:MEMORY_VIEW_DETACHED`. Leave it out when an
   * array can be kept. Set it under `__GWEN_DEV__`: production emits no such warning.
   */
  rereadsArray?: boolean;
}

/** The array class a view of type `T` gives: `"f32"` gives `Float32Array`, `"dataview"` gives `DataView`. */
export type MemoryViewArray<T extends MemoryViewType> = T extends "u8"
  ? Uint8Array
  : T extends "u16"
    ? Uint16Array
    : T extends "u32"
      ? Uint32Array
      : T extends "i8"
        ? Int8Array
        : T extends "i16"
          ? Int16Array
          : T extends "i32"
            ? Int32Array
            : T extends "f32"
              ? Float32Array
              : T extends "f64"
                ? Float64Array
                : T extends "dataview"
                  ? DataView
                  : never;

/** Live view over linear memory. `array` follows the buffer across growth. */
export interface MemoryView<T extends MemoryViewType> {
  readonly name: string;
  readonly array: MemoryViewArray<T>;
  readonly epoch: number;
  dispose(): void;
}

/**
 * Per-engine views over gwen-core linear memory.
 * `epoch` starts at 0 after bridge init and increases once per growth the engine sees.
 */
export interface EngineMemory {
  /** Growth count the engine has seen. */
  readonly epoch: number;
  /** Open a named view. The array type follows the descriptor type. */
  view<T extends MemoryViewType>(desc: MemoryViewDescriptor<T>): MemoryView<T>;
}

/**
 * Recoverable failure of one core WASM export.
 *
 * The type parameter defaults to `` `CORE:${string}` `` so other packages can
 * instantiate it with their own code union.
 */
export interface GwenWasmError<C extends string = `CORE:${string}`> extends GwenError {
  readonly code: C;
  /** Name of the WASM export that failed. */
  readonly exportName: string;
  readonly cause: unknown;
}
