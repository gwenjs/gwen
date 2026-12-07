/**
 * WASM Bridge — Interface between @gwenjs/core (TypeScript) and gwen_core.wasm (Rust).
 *
 * The Rust/WASM core is MANDATORY — no TypeScript fallback exists.
 * Call `await initWasm()` BEFORE creating the Engine, or an error is thrown.
 *
 * NAVIGATION (use IDE region folding — Ctrl+Shift+[ / Cmd+Shift+[):
 *   wasm-bridge-types.ts                        — variant type contracts (WasmEngine*)
 *   #region Module loading & initialization     — variant detection, fetch, instantiation
 *   #region WasmBridge implementation           — hot path: entity/component/query calls
 *   #region Current-engine bridge               — getWasmBridge()
 *
 * @example
 * ```typescript
 * const bridge = new WasmBridgeImpl()
 * await bridge.init()
 * const engine = await createEngine({ _bridge: bridge })
 * await engine.start()
 * ```
 */

import { createEntityId, unpackEntityId, type EntityId } from "./engine-api";
import { GwenError } from "@gwenjs/schema";
import {
  CoreErrorCodes,
  GwenWasmError,
  GwenWasmPanicError,
  isCoreWasmErrorCode,
  toSentence,
} from "./engine-errors";
import { engineContext, GwenContextError, GwenContextErrorCodes } from "./context";
import {
  deferBulkDestroy,
  deferBulkSpawn,
  deferEntityCreate,
  deferEntityDestroy,
  hasEntityTrace,
  noteBulkDestroyed,
  noteBulkSpawned,
  noteEntityAllocated,
  noteEntityDeallocated,
} from "./entity-trace.js";
import { getWasmModule } from "./wasm-module-cache.js";
import { checkGwenModule } from "./wasm-contract.js";
import { uncheckedAt } from "../internal/unchecked.js";
import {
  autoProvider,
  isolatedProvider,
  poisonInstance,
  registerSharedBridge,
  sharedProvider,
  unregisterSharedBridge,
  weakHandle,
  type AutoFallback,
  type SharedBridgePoison,
  type WeakHandle,
} from "./wasm-instance-provider.js";

// ─── Re-exports from the type module ────────────────────────────────────────
// Public types live in ./wasm-bridge-types.ts. Re-export them so
// existing `import { ... } from './wasm-bridge.js'` statements keep working.

export type {
  CoreVariant,
  WasmEntityId,
  GwenCoreWasm,
  WasmEngineBase,
  WasmEnginePhysics2D,
  WasmEnginePhysics3D,
  WasmEngine,
  InitWasmOptions,
  WasmBridge,
} from "./wasm-bridge-types.js";

import type {
  CoreVariant,
  WasmEntityId,
  GwenCoreGlueFactoryModule,
  GwenCoreGlueInstance,
  WasmEngineBase,
  WasmEnginePhysics2D,
  WasmEnginePhysics3D,
  WasmEngine,
  InitWasmOptions,
  WasmBridge,
} from "./wasm-bridge-types.js";

// #region Module loading & initialization ─────────────────────────────────────

/**
 * Base URL for WASM artifacts (auto-resolved in browser, null in Node).
 *
 * Resolution strategy (in order):
 *  1. In browser: /wasm/ relative to current origin.
 *     @gwenjs/vite serves this via middleware (dev)
 *     and CLI copies it to dist/wasm/ (build).
 *  2. In Node (SSR/tests): null — without `glue`, initWasm() must receive an explicit URL.
 *
 * We avoid new URL('../wasm/', import.meta.url) because in Vite dev mode
 * it produces an @fs/.../.../engine-core/wasm path without trailing slash,
 * resulting in an invalid URL.
 */
const _pkgWasmBase: string | null = (() => {
  // `location` is available in both browser main thread and Web Workers (self.location).
  // We no longer check `typeof window` so this also works in worker contexts.
  if (typeof location !== "undefined") {
    // Browser / Worker — artifacts always served from /wasm/ by Vite plugin
    return `${location.origin}/wasm/`;
  }
  return null;
})();

// InitWasmOptions — extracted to ./wasm-bridge-types.ts

/** `glue`, `jsUrl`, `wasmUrl`, `wasmBytes`, or `wasmModule` is an explicit source. */
function hasSource(options: InitWasmOptions): boolean {
  return (
    options.glue !== undefined ||
    options.jsUrl !== undefined ||
    options.wasmUrl !== undefined ||
    options.wasmBytes !== undefined ||
    options.wasmModule !== undefined
  );
}

/** `URL.protocol`, or `""` when `url` has no scheme. A Node factory URL is `file:`. */
function wasmUrlProtocol(url: string): string {
  const scheme = url.indexOf(":");
  if (scheme <= 0) return "";
  return url.slice(0, scheme + 1);
}

function missingSource(variant: CoreVariant): GwenError {
  return new GwenError(
    CoreErrorCodes.WASM_LOAD_ERROR,
    `No WASM source for variant "${variant}": pass glue or jsUrl, and wasmBytes, wasmModule or wasmUrl. In Node, import createEngine from "@gwenjs/core/node".`,
    {
      composable: "initWasm",
      hint: __GWEN_DEV__
        ? 'In Node: setupGwen({ variant, glue, wasmBytes }) with glue = await import("@gwenjs/core/wasm/<variant>/factory").'
        : undefined,
    },
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isGlueFactory(value: unknown): value is GwenCoreGlueFactoryModule {
  if (!isRecord(value)) return false;
  return typeof value.createGlue === "function";
}

/** Caller-supplied `glue`. A bad shape is `CORE:WASM_LOAD_ERROR`, not a TypeError. */
function isProvidedGlue(value: unknown): value is GwenCoreGlueFactoryModule {
  if (isRecord(value) === false) return false;
  if (typeof value.createGlue !== "function") return false;
  if (typeof value.CONTRACT !== "object" || value.CONTRACT === null) return false;
  return value.wasmUrl instanceof URL;
}

/**
 * Load `gwen_core_factory.js` with `import()` on every thread.
 *
 * The same path runs on the main thread, in a worker, and in Node. The URL is
 * imported as a module. Nothing is built from that URL, so a page does not
 * need `blob:` in `script-src`.
 *
 * A URL that does not parse, or an `import()` that rejects, throws
 * {@link GwenError} `CORE:WASM_LOAD_ERROR`. The message names `jsUrl`.
 * A module with no `createGlue` function throws the same code and names the factory file.
 *
 * @param jsUrl Absolute or root-relative URL of `gwen_core_factory.js`.
 */
async function loadGlueFactory(jsUrl: string): Promise<GwenCoreGlueFactoryModule> {
  // Resolve to an absolute URL. `globalThis.location` is available in both
  // the main thread (window.location) and module workers (self.location).
  // Node has no `location`, so the glue URL is its own base.
  const location: unknown = Reflect.get(globalThis, "location");
  const href: unknown =
    (typeof location === "object" && location !== null) || typeof location === "function"
      ? Reflect.get(location, "href")
      : undefined;
  let absoluteUrl: string;
  try {
    // `new URL` coerces a base that is not a string, as it did when the base was read as `location?.href`.
    const base = href === undefined || href === null ? jsUrl : String(href);
    absoluteUrl = new URL(jsUrl, base).href;
  } catch (cause) {
    throw new GwenError(CoreErrorCodes.WASM_LOAD_ERROR, `Unable to load WASM glue: ${jsUrl}.`, {
      composable: "initWasm",
      cause,
    });
  }

  let factory: unknown;
  try {
    factory = await import(/* @vite-ignore */ absoluteUrl);
  } catch (cause) {
    throw new GwenError(CoreErrorCodes.WASM_LOAD_ERROR, `Unable to load WASM glue: ${jsUrl}.`, {
      composable: "initWasm",
      cause,
    });
  }

  if (!isGlueFactory(factory)) {
    throw new GwenError(
      CoreErrorCodes.WASM_LOAD_ERROR,
      `jsUrl must point at gwen_core_factory.js, got ${jsUrl}.`,
      { composable: "initWasm" },
    );
  }
  return factory;
}

// #endregion

// WasmBridge interface — extracted to ./wasm-bridge-types.ts

// #region WasmBridge implementation (hot path — do not split) ─────────────────

/** Export name recorded when {@link toGwenWasmError} sees a trap. */
const trapExports = new WeakMap<WebAssembly.RuntimeError, string>();

/**
 * Map an export failure onto a typed error.
 * Internal: not on {@link WasmBridge} and not a method of {@link WasmBridgeImpl}.
 * `poison` marks the calling bridge after a trap.
 * `accepts` lets a caller recognise one more code prefix. Core codes stay
 * recognised without it. A trap is still {@link GwenWasmPanicError}.
 */
export function toGwenWasmError(
  err: unknown,
  exportName: string,
  poison: (cause: WebAssembly.RuntimeError) => void,
  accepts?: (code: unknown) => code is string,
): unknown {
  if (err instanceof WebAssembly.RuntimeError) {
    trapExports.set(err, exportName);
    poison(err);
    return new GwenWasmPanicError(exportName, err);
  }
  if (err instanceof Error) {
    const code: unknown = "code" in err ? err.code : undefined;
    if (isCoreWasmErrorCode(code)) {
      return new GwenWasmError(code, err.message, exportName, err);
    }
    if (accepts !== undefined && accepts(code)) {
      return new GwenWasmError(code, err.message, exportName, err);
    }
  }
  return err;
}

const bridgePoisoners = new WeakMap<object, (cause: WebAssembly.RuntimeError) => void>();

/**
 * Mark a core bridge poisoned after a trap that never passed through
 * {@link toGwenWasmError}. Frame loop only. Not a public bridge method.
 */
export function poisonWasmBridge(bridge: object, cause: WebAssembly.RuntimeError): void {
  bridgePoisoners.get(bridge)?.(cause);
}

/**
 * Panic on a bridge that did not trap.
 * {@link GwenWasmPanicError} builds `.message` from `cause.message`, so the
 * carrier holds the shared-instance sentence. `.cause` is then the original trap.
 */
class SharedInstancePanicError extends GwenWasmPanicError {
  override readonly cause: WebAssembly.RuntimeError;

  constructor(exportName: string | undefined, origin: WebAssembly.RuntimeError) {
    const what = `WASM instance shared with another engine trapped in "${exportName}"; this engine can no longer run.`;
    super(exportName, new WebAssembly.RuntimeError(what));
    this.cause = origin;
    this.message = what;
  }
}

/**
 * Concrete implementation of `WasmBridge`.
 *
 * Every public method delegates to the `_wasmEngine` instance via
 * `_requireWasm()`, which throws a clear error if WASM is not yet loaded.
 * All type conversions (e.g. `number[] → Uint32Array`, packed EntityId
 * reconstruction) happen here so callers never touch raw Rust types.
 *
 * WASM state is stored on the instance. In `shared` mode the glue and the
 * fault domain are common to every bridge on that instance.
 *
 * @internal — Obtain via `getWasmBridge()` or `new WasmBridgeImpl()`.
 */
export class WasmBridgeImpl implements WasmBridge {
  // ── Per-instance state (was module-level) ─────────────────────────────────
  private _wasmEngine: WasmEngine | null = null;
  private _wasmModule: GwenCoreGlueInstance | null = null;
  private _wasmExports: { memory?: WebAssembly.Memory } | null = null;
  private _initPromise: Promise<void> | null = null;
  private _maxEntities = 10_000;
  private _activeVariant: CoreVariant = "light";
  /** Set after a core trap. Later calls throw without entering WASM. */
  private _poisoned = false;
  private _panicCause: WebAssembly.RuntimeError | null = null;
  /** Set when another bridge on the same shared instance trapped. */
  private _fromInstance = false;
  private _sharedExport: string | undefined;
  /** Shared glue. Null before acquire and when placement is not `"shared"`. */
  private _sharedGlue: GwenCoreGlueInstance | null = null;
  /** Resolved placement. An uninitialised bridge reports `"shared"`. */
  wasmInstance: "shared" | "isolated" = "shared";
  private _autoFallback: AutoFallback | undefined;
  /** Set by {@link dispose}. A call that reaches WASM throws `CORE:ENGINE_DISPOSED`. */
  private _disposed = false;
  /** Drops this bridge's ref on the shared glue. Null until acquire. */
  private _release: (() => void) | null = null;
  private readonly _instancePoisoner: SharedBridgePoison;
  /** Same callback. The shared entry stores this handle, not the bridge. */
  private readonly _instancePoisonerRef: WeakHandle<SharedBridgePoison>;

  /** Track the last seen ArrayBuffer to detect memory.grow() events. */
  private _lastMemoryBuffer: ArrayBuffer | null = null;

  /** View over this engine's query result buffer. Recreated when memory, pointer, or capacity changes. */
  private _queryResultView: Uint32Array | null = null;

  /** Dynamic buffer for type IDs to avoid allocations on every query. */
  private _typeIdBuffer = new Uint32Array(16);

  constructor() {
    this._instancePoisoner = (cause, exportName) => {
      this._poisonFromInstance(cause, exportName);
    };
    this._instancePoisonerRef = weakHandle(this._instancePoisoner);
    bridgePoisoners.set(this, (cause) => {
      this._poison(cause);
    });
  }

  /**
   * Get or create a subarray view of the type ID buffer.
   * Grows the buffer to the next power of 2 if needed.
   *
   * @param n The number of type IDs needed
   * @returns A Uint32Array view of size n over the internal buffer
   * @internal
   */
  private _getTypeIdView(n: number): Uint32Array {
    if (n > this._typeIdBuffer.length) {
      // Grow to next power of 2 above n
      const newSize = Math.pow(2, Math.ceil(Math.log2(n)));
      this._typeIdBuffer = new Uint32Array(newSize);
    }
    return this._typeIdBuffer.subarray(0, n);
  }

  // ── Query buffers (zero-alloc query optimization) ──────────────────────────

  /** Reused buffer for bulk query slots. Sized to `maxEntities`. */
  private _querySlotsBuf?: Uint32Array | undefined;
  /** Reused buffer for bulk query generations. Sized to `maxEntities`. */
  private _queryGensBuf?: Uint32Array | undefined;
  /** Reused buffer for bulk component data. */
  private _queryDataBuf?: Uint8Array | undefined;

  /** @internal */
  _resetQueryBuffers(): void {
    this._querySlotsBuf = undefined;
    this._queryGensBuf = undefined;
    this._queryDataBuf = undefined;
  }

  // ── Init ─────────────────────────────────────────────────────────────────

  /** One `auto` fallback from the last acquire. Cleared when read. */
  pullAutoFallback(): AutoFallback | undefined {
    const fallback = this._autoFallback;
    this._autoFallback = undefined;
    return fallback;
  }

  /**
   * Load and initialize the gwen_core WASM module for this bridge instance.
   *
   * @param variant The core variant to load ('light', 'physics2d', 'physics3d')
   * @param options Initialization options (`glue`, bytes, a module, urls, max entities, `wasmInstance`).
   *   `wasmInstance: "isolated"` uses one instance per engine. `"auto"` puts the first engine on the
   *   pool and later ones on isolated instances until `wasmIsolatedBudget`. The default is `"auto"`.
   * @throws {GwenError} `CORE:ENGINE_DISPOSED` when this bridge was disposed.
   * @throws {GwenError} `CORE:WASM_LOAD_ERROR` when `glue`, `jsUrl`, `wasmUrl`, `wasmBytes`, or `wasmModule` is passed again
   *   after init has started. A call with none of them returns the init already running.
   *   `glue` together with `jsUrl`, or a `glue` value that is not a factory module, uses this code.
   *   More than one of `wasmUrl`, `wasmBytes`, or `wasmModule` uses this code, thrown before any await.
   *   No source uses this code with the missing-source message.
   *   `WebAssembly.LinkError` and `WebAssembly.CompileError` from `initSync`, and `WebAssembly.CompileError`
   *   from `WebAssembly.compile(wasmBytes)`, use this code. For `wasmBytes` that do not compile, `cause` is
   *   `WebAssembly.CompileError`.
   * @throws {GwenError} `CORE:WASM_VARIANT_MISMATCH` when `glue` names a different variant.
   * @throws {GwenCoreAbiError} `CORE:WASM_ABI_MISMATCH` when the binary has no single `abi` number, or not the one this package expects. Thrown before any instance.
   * @throws {GwenError} `CORE:WASM_CAPACITY_EXHAUSTED` when `initSync` throws a `RangeError`
   *   or a value that is not an `Error`. In `"auto"`, that throw joins the pool once the pool
   *   exists, and still rejects when the pool itself cannot be created. The dev hint names the fallbacks.
   * @throws {GwenError} If WASM cannot be loaded or has invalid format
   */
  async init(variant: CoreVariant = "light", options: InitWasmOptions = {}): Promise<void> {
    if (this._disposed) this._throwDisposed();
    if (this._wasmEngine !== null || this._initPromise !== null) {
      if (hasSource(options)) {
        return Promise.reject(
          new GwenError(
            CoreErrorCodes.WASM_LOAD_ERROR,
            "The bridge is already initialised; create a new engine.",
            { composable: "initWasm" },
          ),
        );
      }
      if (this._wasmEngine !== null) return;
      if (this._initPromise !== null) return this._initPromise;
    }

    const {
      maxEntities = 10_000,
      jsUrl,
      wasmUrl,
      glue,
      wasmBytes,
      wasmModule: passedModule,
    } = options;

    if (glue !== undefined && jsUrl !== undefined) {
      throw new GwenError(
        CoreErrorCodes.WASM_LOAD_ERROR,
        `glue and jsUrl were both passed for variant "${variant}".`,
        {
          composable: "initWasm",
          hint: __GWEN_DEV__
            ? "Pass glue (the module @gwenjs/core/wasm/<variant>/factory) or jsUrl (the URL of gwen_core_factory.js), not both."
            : undefined,
        },
      );
    }

    if (glue !== undefined && !isProvidedGlue(glue)) {
      throw new GwenError(
        CoreErrorCodes.WASM_LOAD_ERROR,
        "glue is not a GWEN glue factory module.",
        {
          composable: "initWasm",
          hint: __GWEN_DEV__
            ? "Pass the module itself: import * as glue from @gwenjs/core/wasm/<variant>/factory."
            : undefined,
        },
      );
    }

    const provided = glue;
    if (provided !== undefined) {
      const matched = /;variant=([a-z0-9]+);/.exec(provided.CONTRACT.fingerprint);
      if (matched !== null && matched[1] !== variant) {
        throw new GwenError(
          CoreErrorCodes.WASM_VARIANT_MISMATCH,
          `glue is for variant "${matched[1]}" but init was called for "${variant}".`,
          { composable: "initWasm" },
        );
      }
    }

    const given = (["wasmUrl", "wasmBytes", "wasmModule"] as const).filter(
      (key) => options[key] !== undefined,
    );
    if (given.length > 1) {
      throw new GwenError(
        CoreErrorCodes.WASM_LOAD_ERROR,
        `More than one WASM binary source was passed for variant "${variant}": ${given.join(", ")}.`,
        {
          composable: "initWasm",
          hint: __GWEN_DEV__ ? "Pass exactly one of wasmBytes, wasmModule or wasmUrl." : undefined,
        },
      );
    }

    this._poisoned = false;
    this._panicCause = null;
    this._fromInstance = false;
    this._sharedExport = undefined;

    this._maxEntities = maxEntities;
    this._activeVariant = variant;

    const variantPath = `${variant}/`;
    let resolvedWasmUrl: string | null = null;
    let readFactory: () => Promise<GwenCoreGlueFactoryModule>;
    const binaryGiven = passedModule !== undefined || wasmBytes !== undefined;
    if (provided !== undefined) {
      const moduleGlue = provided;
      readFactory = () => Promise.resolve(moduleGlue);
      if (binaryGiven === false) {
        resolvedWasmUrl = wasmUrl ?? moduleGlue.wasmUrl.href;
      }
    } else {
      const resolvedJsUrl =
        jsUrl ?? (_pkgWasmBase ? `${_pkgWasmBase}${variantPath}gwen_core_factory.js` : null);
      if (binaryGiven === false) {
        resolvedWasmUrl =
          wasmUrl ?? (_pkgWasmBase ? `${_pkgWasmBase}${variantPath}gwen_core_bg.wasm` : null);
      }
      if (!resolvedJsUrl) {
        throw missingSource(variant);
      }
      readFactory = () => loadGlueFactory(resolvedJsUrl);
    }

    this._initPromise = (async () => {
      const factory = await readFactory();
      if (this._disposed) this._throwDisposed();
      let compiled: WebAssembly.Module;
      if (passedModule !== undefined) {
        compiled = passedModule;
      } else if (wasmBytes !== undefined) {
        compiled = await WebAssembly.compile(wasmBytes);
      } else if (
        resolvedWasmUrl === null ||
        (wasmUrl === undefined && wasmUrlProtocol(resolvedWasmUrl) === "file:")
      ) {
        throw missingSource(variant);
      } else {
        compiled = await getWasmModule(resolvedWasmUrl);
      }
      if (this._disposed) this._throwDisposed();
      checkGwenModule(compiled, factory.CONTRACT);
      const requested = options.wasmInstance ?? "auto";
      const provider =
        requested === "isolated"
          ? isolatedProvider
          : requested === "auto"
            ? autoProvider(options.wasmIsolatedBudget)
            : sharedProvider;
      this._autoFallback = undefined;
      const acquired = provider.acquire(compiled, factory);
      this.wasmInstance = acquired.placement;
      this._autoFallback = acquired.fallback;
      const sharedGlue = acquired.placement === "shared" ? acquired.glue : null;
      this._sharedGlue = sharedGlue;
      if (sharedGlue !== null) registerSharedBridge(sharedGlue, this._instancePoisonerRef);
      this._release = () => {
        if (sharedGlue !== null) unregisterSharedBridge(sharedGlue, this._instancePoisonerRef);
        this._sharedGlue = null;
        provider.release(acquired.glue);
      };
      this._wasmModule = acquired.glue;
      this._wasmExports = acquired.exports;
      try {
        this._wasmEngine = new acquired.glue.Engine(maxEntities);
      } catch (err: unknown) {
        throw this._mapWasmError(err, "new");
      }
      this._captureMemoryBaseline();

      if (__GWEN_DEV__) {
        const label =
          variant === "physics2d" ? "Physics2D" : variant === "physics3d" ? "Physics3D" : "Light";
        // eslint-disable-next-line no-console
        console.log(`[GWEN] WASM core loaded — ${label} variant active`);
      }
    })().catch((err: unknown) => {
      const release = this._release;
      this._release = null;
      release?.();
      this._initPromise = null;
      this._wasmEngine = null;
      this._wasmModule = null;
      this._wasmExports = null;
      if (err instanceof GwenError) {
        throw err;
      }
      if (err instanceof WebAssembly.CompileError) {
        throw new GwenError(CoreErrorCodes.WASM_LOAD_ERROR, toSentence(err.message), {
          composable: "initWasm",
          cause: err,
          hint: __GWEN_DEV__
            ? "On a runtime that forbids code generation, pass a precompiled wasmModule."
            : undefined,
        });
      }
      const message = err instanceof Error ? err.message : String(err);
      throw new GwenError(
        CoreErrorCodes.WASM_LOAD_ERROR,
        toSentence(message),
        err instanceof Error ? { composable: "initWasm", cause: err } : { composable: "initWasm" },
      );
    });

    return this._initPromise;
  }

  // ── Internal guard ────────────────────────────────────────────────────────

  /**
   * Guard that returns the active WasmEngine or throws a descriptive error.
   * All bridge methods call this so the error message is consistent and actionable.
   *
   * @throws {GwenError} `CORE:ENGINE_DISPOSED` after `dispose()`.
   * @throws {GwenError} `CORE:WASM_NOT_INITIALIZED` if `init()` has not been called yet.
   * @internal
   */
  /** Reads stay available after a panic. Writes use {@link _requireWasm}. */
  private _wasmForRead(): WasmEngine {
    if (!this._wasmEngine) return this._requireWasm();
    return this._wasmEngine;
  }

  private _requireWasm(): WasmEngine {
    if (this._disposed) this._throwDisposed();
    if (this._poisoned && this._panicCause) {
      if (this._fromInstance) {
        throw new SharedInstancePanicError(this._sharedExport, this._panicCause);
      }
      throw new GwenWasmPanicError(undefined, this._panicCause);
    }
    if (!this._wasmEngine) {
      throw new GwenError(
        CoreErrorCodes.WASM_NOT_INITIALIZED,
        "The WASM core is not initialized.",
        {
          hint: __GWEN_DEV__
            ? "Call `await bridge.init()` or `setupGwen()` before starting the Engine."
            : undefined,
        },
      );
    }
    return this._wasmEngine;
  }

  private _poison(cause: WebAssembly.RuntimeError): void {
    if (this._poisoned) return;
    this._poisoned = true;
    this._panicCause = cause;
    if (this._fromInstance || this._sharedGlue === null) return;
    poisonInstance(
      this._sharedGlue,
      cause,
      trapExports.get(cause) ?? "unknown",
      this._instancePoisoner,
    );
  }

  /** Instance poison. Does not call {@link poisonInstance}, so the origin keeps its cause. */
  private _poisonFromInstance(
    cause: WebAssembly.RuntimeError,
    exportName: string | undefined,
  ): void {
    if (this._poisoned) return;
    this._fromInstance = true;
    this._sharedExport = exportName;
    this._poison(cause);
  }

  private _throwDisposed(): never {
    throw new GwenError(
      CoreErrorCodes.ENGINE_DISPOSED,
      "The WASM bridge was disposed by engine.stop().",
      {
        hint: __GWEN_DEV__ ? "Create a new engine; a stopped engine cannot be reused." : undefined,
      },
    );
  }

  private _mapWasmError(err: unknown, exportName: string): unknown {
    return toGwenWasmError(err, exportName, (cause) => {
      this._poison(cause);
    });
  }

  // ── Test utilities ────────────────────────────────────────────────────────

  /** @internal — test only */
  _injectMock(mock: WasmEngine, maxEntities?: number): void {
    this._wasmEngine = mock;
    this._initPromise = Promise.resolve();
    if (maxEntities !== undefined) this._maxEntities = maxEntities;
  }

  /** @internal — test only */
  _injectMockExports(exports: { memory?: WebAssembly.Memory }): void {
    this._wasmExports = exports;
  }

  /** @internal — test only */
  _reset(): void {
    this._wasmEngine = null;
    this._wasmModule = null;
    this._wasmExports = null;
    this._initPromise = null;
    this._poisoned = false;
    this._panicCause = null;
    this._fromInstance = false;
    this._sharedExport = undefined;
    this._lastMemoryBuffer = null;
    this._queryResultView = null;
    this._maxEntities = 10_000;
    this._resetQueryBuffers();
  }

  // ── Status ───────────────────────────────────────────────────────────────

  /**
   * Drop the glue engine and every cache this bridge holds.
   * A second call does nothing. A caller that passed `_bridge` calls this after `stop()`.
   */
  dispose(): void {
    if (this._disposed) return;
    this._disposed = true;
    const eng = this._wasmEngine;
    this._wasmEngine = null;
    this._wasmModule = null;
    this._wasmExports = null;
    this._initPromise = null;
    this._lastMemoryBuffer = null;
    this._queryResultView = null;
    this._resetQueryBuffers();
    try {
      eng?.free?.();
    } catch {
      /* already freed */
    }
    const release = this._release;
    this._release = null;
    release?.();
  }

  isActive(): boolean {
    return this._wasmEngine !== null;
  }

  get variant(): CoreVariant {
    return this._activeVariant;
  }

  hasPhysics(): boolean {
    return this._activeVariant === "physics2d" || this._activeVariant === "physics3d";
  }

  getPhysicsBridge(): WasmEnginePhysics2D | WasmEnginePhysics3D {
    if (!this.hasPhysics()) {
      throw new GwenError(
        CoreErrorCodes.WASM_VARIANT_MISMATCH,
        `Physics is not available in the "${this._activeVariant}" variant.`,
        {
          composable: "getPhysicsBridge",
          hint: __GWEN_DEV__ ? 'Use the "physics2d" or "physics3d" variant.' : undefined,
        },
      );
    }
    return this._requireWasm() as WasmEnginePhysics2D | WasmEnginePhysics3D; // boundary: the variant was checked by hasPhysics() above
  }

  engine(): WasmEngine {
    return this._requireWasm();
  }

  // ── Entity ───────────────────────────────────────────────────────────────

  /**
   * Create a new entity and return a plain `{ index, generation }`.
   * The glue wrapper is freed before this returns.
   *
   * @throws {GwenWasmError} code `CORE:ENTITY_LIMIT_REACHED` when `maxEntities` is reached.
   *   The bridge stays usable after that throw.
   */
  createEntity(): WasmEntityId {
    const reserved = deferEntityCreate(this);
    if (reserved !== undefined) return reserved;
    const wasm = this._requireWasm();
    try {
      const created = wasm.create_entity();
      const id = { index: created.index, generation: created.generation };
      created.free?.();
      noteEntityAllocated(this, id.index, id.generation);
      return id;
    } catch (error: unknown) {
      throw this._mapWasmError(error, "create_entity");
    }
  }

  /**
   * Create a new entity and return the packed id.
   * The glue wrapper is freed before this returns.
   * Same deferral, allocation note, and error mapping as {@link createEntity}.
   * @internal
   */
  _createEntityRaw(): EntityId {
    const reserved = deferEntityCreate(this);
    if (reserved !== undefined) return createEntityId(reserved.index, reserved.generation);
    const wasm = this._requireWasm();
    try {
      const created = wasm.create_entity();
      const index = created.index;
      const generation = created.generation;
      created.free?.();
      noteEntityAllocated(this, index, generation);
      return createEntityId(index, generation);
    } catch (error: unknown) {
      throw this._mapWasmError(error, "create_entity");
    }
  }

  /**
   * Create N entities, each with a transform.
   *
   * `positions` length must be exactly `2 * N`. `rotations` length must be exactly `N`.
   * Both empty (`N = 0`) returns an empty array and creates nothing.
   *
   * @throws {GwenWasmError} code `CORE:BUFFER_LENGTH_MISMATCH` before any entity is created
   *   when `positions` has an odd length (expected is the next even length) or when
   *   `rotations` is not exactly `N`. The message names the buffer and both sizes.
   *   The bridge stays usable.
   * @throws {GwenWasmError} code `CORE:ENTITY_LIMIT_REACHED` when N exceeds the remaining
   *   capacity. No entity is created in that case. The bridge stays usable.
   */
  bulkSpawnWithTransforms(positions: Float32Array, rotations: Float32Array): Uint32Array {
    const reserved = deferBulkSpawn(this, positions, rotations);
    if (reserved !== undefined) return reserved;
    const wasm = this._requireWasm();
    try {
      const spawned = wasm.bulk_spawn_with_transforms(positions, rotations);
      for (let index = 0; index < spawned.length; index += 1) {
        const slot = spawned[index] ?? 0;
        noteEntityAllocated(this, slot, this.getEntityGeneration(slot));
      }
      noteBulkSpawned(this, spawned);
      return spawned;
    } catch (error: unknown) {
      throw this._mapWasmError(error, "bulk_spawn_with_transforms");
    }
  }

  /**
   * Re-parent through the fallible export. Checks poison before entering WASM.
   * @internal
   */
  setEntityParent(childIndex: number, parentIndex: number, keepWorldPos: boolean): void {
    const wasm = this._requireWasm();
    try {
      wasm.set_entity_parent(childIndex, parentIndex, keepWorldPos);
    } catch (error: unknown) {
      throw this._mapWasmError(error, "set_entity_parent");
    }
  }

  deleteEntity(index: number, generation: number): boolean {
    const deferred = deferEntityDestroy(this, index, generation);
    if (deferred !== undefined) return deferred;
    const wasm = this._requireWasm();
    try {
      const deleted = wasm.delete_entity(index, generation);
      if (deleted) noteEntityDeallocated(this, index, generation);
      return deleted;
    } catch (error: unknown) {
      throw this._mapWasmError(error, "delete_entity");
    }
  }

  bulkDestroy(indices: Uint32Array): void {
    if (deferBulkDestroy(this, indices) === true) return;
    const wasm = this._requireWasm();
    const traced = hasEntityTrace(this);
    const generations = traced ? new Uint32Array(indices.length) : null;
    const live = traced ? new Uint8Array(indices.length) : null;
    if (generations !== null && live !== null) {
      for (let index = 0; index < indices.length; index += 1) {
        const slot = indices[index] ?? 0;
        const generation = this.getEntityGeneration(slot);
        generations[index] = generation;
        live[index] = this.isAlive(slot, generation) ? 1 : 0;
      }
    }
    try {
      wasm.bulk_destroy(indices);
    } catch (error: unknown) {
      throw this._mapWasmError(error, "bulk_destroy");
    }
    if (generations === null || live === null) return;
    for (let index = 0; index < indices.length; index += 1) {
      if (live[index] !== 1) continue;
      noteEntityDeallocated(this, indices[index] ?? 0, generations[index] ?? 0);
    }
    noteBulkDestroyed(this, indices, generations, live);
  }

  isAlive(index: number, generation: number): boolean {
    return this._wasmForRead().is_alive(index, generation);
  }

  countEntities(): number {
    return this._wasmForRead().count_entities();
  }

  // ── Component ────────────────────────────────────────────────────────────

  registerComponent(laneKinds: Uint8Array): number {
    const wasm = this._requireWasm();
    try {
      return wasm.register_component(laneKinds);
    } catch (error: unknown) {
      throw this._mapWasmError(error, "register_component");
    }
  }

  releaseComponent(typeId: number): void {
    const wasm = this._requireWasm();
    try {
      wasm.release_component(typeId);
    } catch (error: unknown) {
      throw this._mapWasmError(error, "release_component");
    }
  }

  componentStagingPtr(): number {
    return this._wasmForRead().component_staging_ptr();
  }

  writeComponentStaged(index: number, generation: number, typeId: number): boolean {
    const wasm = this._requireWasm();
    try {
      return wasm.write_component_staged(index, generation, typeId);
    } catch (error: unknown) {
      throw this._mapWasmError(error, "write_component_staged");
    }
  }

  readComponentStaged(index: number, generation: number, typeId: number): boolean {
    const wasm = this._wasmForRead();
    try {
      return wasm.read_component_staged(index, generation, typeId);
    } catch (error: unknown) {
      throw this._mapWasmError(error, "read_component_staged");
    }
  }

  setEntityDormant(index: number, generation: number, dormant: boolean): boolean {
    const wasm = this._requireWasm();
    try {
      return wasm.set_entity_dormant(index, generation, dormant);
    } catch (error: unknown) {
      throw this._mapWasmError(error, "set_entity_dormant");
    }
  }

  isEntityDormant(index: number, generation: number): boolean {
    const wasm = this._wasmForRead();
    try {
      return wasm.is_entity_dormant(index, generation);
    } catch (error: unknown) {
      throw this._mapWasmError(error, "is_entity_dormant");
    }
  }

  registerQuery(typeIds: Uint32Array): number {
    const wasm = this._requireWasm();
    try {
      return wasm.register_query(typeIds);
    } catch (error: unknown) {
      throw this._mapWasmError(error, "register_query");
    }
  }

  queryChunks(query: number): number {
    const wasm = this._requireWasm();
    try {
      return wasm.query_chunks(query);
    } catch (error: unknown) {
      throw this._mapWasmError(error, "query_chunks");
    }
  }

  releaseQuery(query: number): void {
    this._requireWasm().release_query(query);
  }

  storageGeneration(): number {
    return this._requireWasm().storage_generation();
  }

  addComponent(index: number, generation: number, typeId: number, data: Uint8Array): boolean {
    const wasm = this._requireWasm();
    try {
      return wasm.add_component(index, generation, typeId, data);
    } catch (error: unknown) {
      throw this._mapWasmError(error, "add_component");
    }
  }

  removeComponent(index: number, generation: number, typeId: number): boolean {
    const wasm = this._requireWasm();
    try {
      return wasm.remove_component(index, generation, typeId);
    } catch (error: unknown) {
      throw this._mapWasmError(error, "remove_component");
    }
  }

  hasComponent(index: number, generation: number, typeId: number): boolean {
    const wasm = this._wasmForRead();
    try {
      return wasm.has_component(index, generation, typeId);
    } catch (error: unknown) {
      throw this._mapWasmError(error, "has_component");
    }
  }

  getComponentRaw(index: number, generation: number, typeId: number): Uint8Array {
    return this._requireWasm().get_component_raw(index, generation, typeId);
  }

  readComponentsBulk(
    entities: EntityId[],
    componentTypeId: number,
    componentSize: number,
  ): Float32Array {
    const n = entities.length;
    if (n === 0) return new Float32Array(0);

    // Build flat Uint32Array pairs for slots/gens (two separate arrays for Rust).
    const slots = new Uint32Array(n);
    const gens = new Uint32Array(n);
    for (let i = 0; i < n; i++) {
      const { index, generation } = unpackEntityId(uncheckedAt(entities, i));
      slots[i] = index;
      gens[i] = generation;
    }

    // Pre-allocate the output buffer (pre-zeroed by the JS runtime).
    const outBuf = new Uint8Array(n * componentSize);
    const wasm = this._requireWasm();
    wasm.get_components_bulk(slots, gens, componentTypeId, outBuf);

    // Return a Float32Array view over the same buffer — no copy.
    return new Float32Array(outBuf.buffer, outBuf.byteOffset, outBuf.byteLength / 4);
  }

  writeComponentsBulk(entities: EntityId[], componentTypeId: number, data: Float32Array): void {
    const n = entities.length;
    if (n === 0) return;

    const slots = new Uint32Array(n);
    const gens = new Uint32Array(n);
    for (let i = 0; i < n; i++) {
      const { index, generation } = unpackEntityId(uncheckedAt(entities, i));
      slots[i] = index;
      gens[i] = generation;
    }

    // Pass data as a Uint8Array view over the Float32Array buffer — no copy.
    const dataBytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    const wasm = this._requireWasm();
    try {
      wasm.set_components_bulk(slots, gens, componentTypeId, dataBytes);
    } catch (error: unknown) {
      throw this._mapWasmError(error, "set_components_bulk");
    }
  }

  /**
   * Query entities with ALL given component types and bulk-read one component
   * type. One WASM call when the result fits in the slots buffer.
   *
   * Reuses buffers across frames to minimize GC pressure.
   * Memory is lazily allocated and grown only if the component stride increases.
   *
   * Slots and generations are sized to `maxEntities`. When `entityCount` fills
   * that buffer, the uncapped `query_entities` list is checked. A longer list
   * throws `GwenError` (`CORE:QUERY_CAPACITY_EXCEEDED`).
   *
   * Dead entities or stale generation pairs are skipped by the Rust side.
   *
   * @param componentTypeIds - Component type IDs every matching entity must have
   * @param readTypeId       - Which component type to read into the returned buffer
   * @param f32Stride        - Float32 values per entity
   * @returns `{ entityCount, data, slots, gens }` where `data` is a zero-copy
   *   `Float32Array` view, and `slots`/`gens` are `Uint32Array` views for
   *   passing back to `queryWriteBulk`.
   *
   * @performance One WASM crossing when the result fits. A full buffer checks
   *   the uncapped query once more.
   * ~350× faster than N individual `getComponentRaw` calls for 1 000 entities.
   *
   * @throws If `initWasm()` has not been called.
   * @throws {GwenError} `CORE:QUERY_CAPACITY_EXCEEDED` when more entities match
   *   than the slots buffer can hold.
   */
  queryReadBulk(
    componentTypeIds: number[],
    readTypeId: number,
    f32Stride: number,
  ): { entityCount: number; data: Float32Array; slots: Uint32Array; gens: Uint32Array } {
    const maxEntities = this._maxEntities;
    const byteStride = f32Stride * 4;

    // Lazily allocate reused views — kept across frames to avoid GC pressure.
    if (!this._querySlotsBuf) {
      this._querySlotsBuf = new Uint32Array(maxEntities);
      this._queryGensBuf = new Uint32Array(maxEntities);
      this._queryDataBuf = new Uint8Array(maxEntities * byteStride);
    } else if ((this._queryDataBuf?.length ?? 0) < maxEntities * byteStride) {
      // Re-allocate if stride increased (different component on same bridge).
      this._queryDataBuf = new Uint8Array(maxEntities * byteStride);
    }

    const slotsBuf = this._querySlotsBuf;
    const gensBuf = this._queryGensBuf;
    const dataBuf = this._queryDataBuf;
    if (slotsBuf === undefined || gensBuf === undefined || dataBuf === undefined) {
      throw new GwenError(
        CoreErrorCodes.SHARED_BUFFER_ALLOC_FAILED,
        "Query buffers were not allocated.",
      );
    }

    const typeIds = new Uint32Array(componentTypeIds);
    const wasm = this._requireWasm();
    const result = wasm.query_read_bulk(typeIds, readTypeId, slotsBuf, gensBuf, dataBuf);

    // result is a Uint32Array [entityCount, bytesWritten]
    const entityCount = result[0] ?? 0;

    // A full buffer may be an exact fit or a truncation. The uncapped query
    // decides. Skip it when the buffer still has room.
    if (entityCount === slotsBuf.length) {
      const full = this._requireWasm().query_entities(typeIds);
      if (full.length > entityCount) {
        throw new GwenError(
          CoreErrorCodes.QUERY_CAPACITY_EXCEEDED,
          "The query exceeded the buffer capacity.",
        );
      }
    }

    return {
      entityCount,
      data: new Float32Array(dataBuf.buffer, 0, entityCount * f32Stride),
      slots: slotsBuf.subarray(0, entityCount),
      gens: gensBuf.subarray(0, entityCount),
    };
  }

  /**
   * Write back component data for a previously-queried entity set in one WASM call.
   *
   * Pass the `slots` and `gens` from a prior `queryReadBulk` result.
   * Dead entities (stale generation) are silently skipped on the Rust side.
   *
   * @param slots       - Entity slot indices (from `queryReadBulk` result)
   * @param gens        - Entity generation counters (from `queryReadBulk` result)
   * @param writeTypeId - Component type ID to write
   * @param data        - Updated packed Float32 data (`entityCount × f32Stride` elements)
   *
   * @performance One WASM boundary crossing for any number of entities.
   *
   * @throws If `initWasm()` has not been called.
   * @throws {GwenWasmError} code `CORE:BUFFER_LENGTH_MISMATCH` when `gens`
   *   differs in length from `slots`, or when `data` is not
   *   `slots.length × stride` bytes. The message names the buffer, the
   *   expected length, and the actual length. Nothing is written.
   */
  queryWriteBulk(
    slots: Uint32Array,
    gens: Uint32Array,
    writeTypeId: number,
    data: Float32Array,
  ): void {
    const dataBytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    const wasm = this._requireWasm();
    try {
      wasm.query_write_bulk(slots, gens, writeTypeId, dataBytes);
    } catch (error: unknown) {
      throw this._mapWasmError(error, "query_write_bulk");
    }
  }

  // ── Query ────────────────────────────────────────────────────────────────

  updateEntityArchetype(index: number, typeIds: number[]): void {
    this._requireWasm().update_entity_archetype(index, new Uint32Array(typeIds));
  }

  removeEntityFromQuery(index: number): void {
    this._requireWasm().remove_entity_from_query(index);
  }

  /**
   * Query entities matching the given component type IDs.
   *
   * Returns EntityIds (branded bigint) using 64-bit packing:
   * - 32-bit generation counter (supports unlimited recyclings)
   * - 32-bit index (supports up to 4 billion entities)
   *
   * @param typeIds - Component type IDs to match
   * @returns Array of EntityIds for matching entities
   */
  queryEntities(typeIds: number[]): EntityId[] {
    const indices = Array.from(this._requireWasm().query_entities(new Uint32Array(typeIds)));
    return indices.map((idx) => {
      const gen = this._requireWasm().get_entity_generation(idx);
      return createEntityId(idx, gen);
    });
  }

  queryEntitiesRaw(typeIds: number[]): number {
    const count = typeIds.length;
    // Grow first. Writing the 16-slot buffer before `_getTypeIdView` drops ids past 16.
    const view = this._getTypeIdView(count);
    for (let i = 0; i < count; i++) view[i] = typeIds[i] ?? 0;
    const wasm = this._requireWasm();
    try {
      return wasm.query_entities_to_buffer(view);
    } catch (error: unknown) {
      throw this._mapWasmError(error, "query_entities_to_buffer");
    }
  }

  forEachQueryResultRaw(typeIds: number[], callback: (entityIndex: number) => void): void {
    const count = this.queryEntitiesRaw(typeIds);
    const view = this._getQueryResultView();
    for (let i = 0; i < count; i++) {
      callback(view[i] ?? 0);
    }
  }

  /**
   * View over this engine's query result buffer.
   * Length is `get_query_result_capacity()`, not `maxEntities`.
   * Recreated when WASM memory grows, or when the pointer or the capacity changes.
   * @internal
   */
  private _getQueryResultView(): Uint32Array {
    const mem = this._wasmExports?.memory;
    if (!mem) {
      throw new GwenError(CoreErrorCodes.WASM_NOT_INITIALIZED, "Cannot access WASM memory.", {
        hint: __GWEN_DEV__
          ? "The bridge is not initialized, or this is a mock without memory."
          : undefined,
      });
    }

    const wasm = this._requireWasm();
    const ptr = wasm.get_query_result_ptr();
    const capacity = wasm.get_query_result_capacity();
    const view = this._queryResultView;
    if (
      view === null ||
      view.buffer !== mem.buffer ||
      view.byteOffset !== ptr ||
      view.length !== capacity
    ) {
      const next = new Uint32Array(mem.buffer, ptr, capacity);
      this._queryResultView = next;
      return next;
    }
    return view;
  }

  getEntityGeneration(index: number): number {
    return this._wasmForRead().get_entity_generation(index);
  }

  // ── Shared memory ────────────────────────────────────────────────────────

  allocSharedBuffer(byteLength: number): number {
    const ptr = this._requireWasm().alloc_shared_buffer(byteLength);
    if (ptr === 0) {
      throw new GwenError(
        CoreErrorCodes.SHARED_BUFFER_ALLOC_FAILED,
        `Shared buffer allocation failed for ${byteLength} bytes.`,
        {
          hint: __GWEN_DEV__
            ? "This is either an out-of-memory condition or a zero-size request."
            : undefined,
        },
      );
    }
    return ptr;
  }

  freeSharedBuffer(ptr: number, byteLength: number): void {
    try {
      this._requireWasm().free_shared_buffer(ptr, byteLength);
    } catch (error: unknown) {
      throw this._mapWasmError(error, "free_shared_buffer");
    }
  }

  syncTransformsToBuffer(ptr: number, maxEntities: number): void {
    const wasm = this._requireWasm();
    try {
      wasm.sync_transforms_to_buffer(ptr, maxEntities);
    } catch (error: unknown) {
      throw this._mapWasmError(error, "sync_transforms_to_buffer");
    }
  }

  // ── Linear memory ────────────────────────────────────────────────────────

  /**
   * Return the live `WebAssembly.Memory` exported by gwen_core.wasm.
   *
   * The shared provider returns it as `exports.memory`. This is one property
   * read — no cost on the hot path.
   *
   * Returns `null` when the WASM module is not yet loaded or when running
   * in a test environment that injects a mock without a real memory export.
   */
  getLinearMemory(): WebAssembly.Memory | null {
    return this._wasmExports?.memory ?? null;
  }

  /**
   * Record `memory.buffer` at the end of `init`.
   * The mock-injection path does not call this: the first `checkMemoryGrow()` still records.
   * @internal
   */
  _captureMemoryBaseline(): void {
    const mem = this._wasmExports?.memory;
    if (mem) this._lastMemoryBuffer = mem.buffer;
  }

  /**
   * Detect whether `memory.grow()` has been called since the last check.
   *
   * When Rust allocates enough memory to exhaust the current WASM linear memory,
   * the runtime calls `memory.grow(n_pages)`. This **replaces** the underlying
   * `ArrayBuffer`. We detect this by comparing the reference to the current
   * buffer against the one stored during the previous check.
   *
   * **Idempotent** : Calling this twice without a grow returns `false` on the
   * second call (the state was already updated by the first call).
   *
   * **Cost** : O(1) — single pointer comparison.
   *
   * @returns `true` if memory has grown since last check, `false` otherwise.
   *
   * @internal
   */
  checkMemoryGrow(): boolean {
    const mem = this._wasmExports?.memory;
    if (!mem) return false;

    const currentBuffer = mem.buffer;

    // First call: initialize state
    if (this._lastMemoryBuffer === null) {
      this._lastMemoryBuffer = currentBuffer;
      return false;
    }

    // Grow detected: buffer reference changed
    if (this._lastMemoryBuffer !== currentBuffer) {
      this._lastMemoryBuffer = currentBuffer;
      return true;
    }

    // No grow since last check
    return false;
  }

  // ── Stats ────────────────────────────────────────────────────────────────

  stats(): string {
    return this._requireWasm().stats();
  }
}

// #endregion

// #region Current-engine bridge ───────────────────────────────────────────────

/**
 * Return the `WasmBridge` provided by the current engine.
 *
 * There is no module-level fallback. Outside an engine, or when the engine
 * has no `wasm:bridge` service, this throws `GwenContextError` `CORE:OUTSIDE_ENGINE_CONTEXT`.
 */
export function getWasmBridge(composable = "getWasmBridge"): WasmBridge {
  const engine = engineContext.tryUse();
  const bridge = engine?.tryInject("wasm:bridge");
  if (!engine || !bridge) {
    throw new GwenContextError(GwenContextErrorCodes.OUTSIDE_ENGINE_CONTEXT, composable);
  }
  return bridge;
}

// #endregion
