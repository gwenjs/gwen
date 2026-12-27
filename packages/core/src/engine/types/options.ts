import type { GwenLogLevel, IGwenLogProvider } from "@gwenjs/schema";
import type { WasmBridgeImpl } from "../../bridge/wasm-bridge";
import type { CoreVariant } from "../../bridge/wasm-bridge-types.js";
import type { EngineErrorBus } from "./error-bus";

/**
 * Configuration options for {@link createEngine}.
 * All fields are optional — unspecified fields fall back to engine defaults.
 */
export interface GwenEngineOptions {
  /**
   * Maximum number of simultaneously alive entities.
   * Used at WASM init time to pre-allocate storage.
   * @default 10_000
   */
  maxEntities?: number;

  /**
   * Most pictures a second the loop of `start()` draws, with and without `physicsHz`.
   * `0` is no limit: one picture per screen picture. Otherwise a number in [1, 300].
   * Ignored when using an external loop via {@link GwenEngine.advance}.
   * @default 60, or 0 when `physicsHz > 0`
   */
  targetFPS?: number;

  /**
   * Maximum delta time in seconds. Prevents spiral-of-death after tab suspension.
   * @default 0.1
   */
  maxDeltaSeconds?: number;

  /**
   * WASM variant to load.
   * @default 'light'
   */
  variant?: CoreVariant;

  /**
   * Error bus for structured engine errors.
   * When omitted, `createEngine()` creates one with `createErrorBus()`.
   * Pass an instance to share a bus or register handlers before startup.
   * The engine calls `on` to log and isolate.
   * `onFatal` moves a non-terminal engine to `faulted`. `stop()` is not called.
   * The engine subscribes in the constructor. `stop()` unsubscribes.
   * `start()` after `stop()` rejects. Create a new engine.
   * `createErrorBus()` is exported from `@gwenjs/core`.
   */
  errorBus?: EngineErrorBus;

  /**
   * Enable debug mode for the engine and all plugins.
   * When `logger.minLevel` is omitted, `true` lowers the engine logger's
   * default minimum level to `debug`, so `debug` and `info` are delivered.
   * A set `logger.minLevel` wins over this flag.
   * Per-frame sentinel checks, phase timing, and the isolation warning run only
   * when this is `true` and the build is a development build (`__GWEN_DEV__`).
   * Production builds skip them even when this is `true`.
   * @default false
   */
  debug?: boolean;

  /**
   * Structured logger used by the engine and the `"logger"` service.
   * Omitted and `{}` both use the console provider.
   * `providers: []` is accepted and delivers nothing.
   * `minLevel`, when set, wins over {@link debug}. Otherwise the minimum level
   * is `debug` when {@link debug} is `true`, and `warn` otherwise.
   */
  logger?: {
    /**
     * Providers that receive each delivered entry.
     * @default [consoleLogProvider()]
     */
    providers?: readonly IGwenLogProvider[];
    /**
     * Minimum level delivered to providers.
     * One of `debug`, `info`, `warn`, `error`.
     */
    minLevel?: GwenLogLevel;
  };

  /**
   * Pre-configured WasmBridgeImpl to use instead of creating a new one.
   * @internal — for testing only. Do not use in production code.
   */
  _bridge?: WasmBridgeImpl;

  /**
   * @internal Set by setupGwen, createEngine when it creates the bridge, and the generated bootstrap. stop() disposes the bridge only when true.
   */
  _ownsBridge?: true;

  /**
   * Maximum number of unique component-type query signatures to cache.
   * When full, the least-recently-used signature is evicted.
   * @default 256
   * @minimum 1
   */
  queryCacheSize?: number;
  /**
   * Fixed-timestep simulation rate in Hz.
   *
   * When non-zero, `start()` and `startExternal()` capture `1 / physicsHz` and
   * share one accumulator. Each display frame, from the scheduled loop or from
   * `advance(dt)`, runs 0 to `maxCatchupSteps` fixed steps and then one
   * `engine:render(alpha)`. `onUpdate` receives `1 / physicsHz`, scaled by
   * `timeScale`. `alpha` is the leftover fraction of a step and ignores
   * `timeScale`.
   *
   * `0` keeps the variable loop: one step per display frame and `engine:render(1)`.
   *
   * The 1.0 reproducibility statement for these fixed steps is the Determinism note in the engine essentials.
   *
   * @default 0 (variable dt — standard game loop)
   * @see maxCatchupSteps
   */
  physicsHz?: number;

  /**
   * Maximum number of fixed simulation steps dispatched in a single display frame.
   *
   * Prevents the spiral-of-death: if the machine falls behind (e.g. tab
   * hidden), the frame runs at most this many steps. Whole steps still left
   * in the accumulator are dropped.
   *
   * @default 2
   * @see physicsHz
   */
  maxCatchupSteps?: number;

  /**
   * Dev introspection page size.
   * `maxPageSize`, when set, is an integer from 1 to 2_000_000.
   * Omitted uses 1000. Checked in development and production builds.
   * Not a `gwen.config.ts` field: only `createEngine` reads it.
   */
  introspection?: {
    /**
     * Largest `entities` page the introspection service accepts.
     * @default 1000
     */
    maxPageSize?: number;
  };
}
