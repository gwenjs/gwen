/**
 * Per-engine state slot.
 *
 * The key is the real engine, never the hooks proxy passed to `plugin.setup()`.
 * The first `get` registers exactly one disposable, released by `stop()`.
 * Once `stop()` has started disposing, `get` no longer creates a value.
 */

import { GwenError } from "@gwenjs/schema";
import type { EngineSlot } from "@gwenjs/kit";
import type { EngineLocal, GwenEngineBase } from "@gwenjs/schema";
import type { GwenEngine } from "./engine-types";
import { engineContext, requireEngine } from "./context";
import { createDisposable } from "../disposable";
import { CoreErrorCodes } from "./engine-errors";
import { engineDev } from "./dev-seam.js";

/** Brand on {@link GwenEngineImpl}. The hooks proxy forwards it. */
export const gwenEngineSelf = Symbol.for("@gwenjs/engine");

export function unwrapEngine(engine: GwenEngine): GwenEngine {
  // One keyed read. `?.` lets null, undefined and primitives fall through to the creation guard.
  const inner: unknown = (engine as { [gwenEngineSelf]?: unknown } | null | undefined)?.[ // boundary: the engine type declares no brand key, and a non-engine argument can still be null or a primitive at run time
    gwenEngineSelf
  ];
  return typeof inner === "object" && inner !== null ? (inner as GwenEngine) : engine; // boundary: inner is the unknown brand value, which holds the wrapped GwenEngine when it is an object
}

function describeNonEngine(value: unknown): string {
  if (value === null) return "null";
  const kind = typeof value;
  if (kind === "object" || kind === "function") return "an object without disposables.add()";
  return kind;
}

export type { EngineLocal };

export function createEngineLocal<T>(
  init: (engine: GwenEngine) => T,
  dispose?: (value: T, engine: GwenEngine) => void,
): EngineLocal<T> {
  const map = new WeakMap<GwenEngine, { value: T }>();
  // Engines whose init() is running. Touched on the creation path only.
  const initializing = new Set<GwenEngine>();

  function get(engine: GwenEngine): T {
    const real = unwrapEngine(engine);
    const existing = map.get(real);
    if (existing) return existing.value;
    return create(real);
  }

  function create(real: GwenEngine): T {
    if (typeof real?.disposables?.add !== "function") {
      throw new GwenError(
        CoreErrorCodes.INVALID_ENGINE,
        `Expected a GWEN engine, received ${describeNonEngine(real)}.`,
        {
          composable: "createEngineLocal().get",
          hint: __GWEN_DEV__
            ? "Pass the engine from useEngine(), plugin setup() or createEngine()."
            : undefined,
        },
      );
    }
    if (real.disposables.closed) {
      throw new GwenError(
        CoreErrorCodes.ENGINE_DISPOSED,
        "Cannot create a per-engine value after engine.stop().",
        {
          composable: "createEngineLocal().get",
          hint: __GWEN_DEV__ ? "Read it with peek(), or create a new engine." : undefined,
        },
      );
    }
    if (initializing.has(real)) {
      throw new GwenError(
        CoreErrorCodes.ENGINE_LOCAL_REENTRANT,
        "init() called get() for the engine it is creating a value for.",
        {
          composable: "createEngineLocal().get",
          hint: __GWEN_DEV__
            ? "Do not read the same engine-local inside its own init(); pass the value in, or read it later."
            : undefined,
        },
      );
    }
    initializing.add(real);
    let value: T;
    try {
      value = init(real);
    } finally {
      initializing.delete(real);
    }
    // Register before storing: a failed add leaves no entry behind.
    real.disposables.add(
      "engine-local",
      createDisposable(() => {
        const current = map.get(real);
        if (!current) return;
        try {
          dispose?.(current.value, real);
        } finally {
          map.delete(real);
          if (__GWEN_DEV__) engineDev().noteEngineLocal(real, -1);
        }
      }),
    );
    map.set(real, { value });
    if (__GWEN_DEV__) engineDev().noteEngineLocal(real, 1);
    return value;
  }

  function peek(engine: GwenEngine): T | undefined {
    return map.get(unwrapEngine(engine))?.value;
  }

  function use(): T {
    return get(useEngine());
  }

  return { get, peek, use };
}

/**
 * Make `engine` current with replace, and return the engine that was current.
 * Nested calls are allowed. There is no "Context conflict".
 */
export function pushEngine(engine: GwenEngine): GwenEngine | undefined {
  const real = unwrapEngine(engine);
  const previous = fullEngineContext.tryUse() ?? undefined;
  engineContext.set(real, true);
  return previous;
}

/**
 * If `engine` is still current, restore `previous` (or clear the slot).
 * A different engine that became current during an await is left alone.
 */
export function popEngine(engine: GwenEngine, previous: GwenEngine | undefined): void {
  const real = unwrapEngine(engine);
  if (engineContext.tryUse() !== real) return;
  if (previous) engineContext.set(unwrapEngine(previous), true);
  else engineContext.unset();
}

/**
 * Narrows the engine that a plugin `setup()` receives to {@link GwenEngine}.
 *
 * `GwenPlugin.setup` is typed with `GwenEngineBase`, but core hands every plugin its full
 * engine. Plugins that need a member the base leaves out, such as `errors` or `frameCount`,
 * call this once instead of casting. Entity calls in `setup()` stay an anti-pattern (see
 * `GwenEngineBase`). It is a type-only narrowing: it returns `base` itself.
 *
 * @param base - The engine a plugin `setup()` received.
 * @returns The same object, typed as the full engine.
 * Public export of `@gwenjs/core`.
 */
export function asFullEngine(base: GwenEngineBase): GwenEngine {
  return base as GwenEngine; // boundary: GwenPlugin.setup is typed with the engine base, and core passes every plugin its full engine
}

// ─── useEngine() ─────────────────────────────────────────────────────────────

/**
 * Returns the currently active {@link GwenEngine} instance.
 *
 * Must be called within an active engine context:
 * - Inside `defineSystem()` factory or any of its frame hooks
 * - Inside `defineScene()` factory
 * - Inside `engine.run(fn)`
 * - Inside `onEnter()` or `onExit()` (sync or async — handled by Vite transform)
 * - Inside `withAsyncContext()` wrapper
 *
 * @param composable - Name reported when no engine is current. Defaults to `useEngine`.
 * @throws {GwenContextError} `CORE:OUTSIDE_ENGINE_CONTEXT` when no engine is current.
 *   `composable` and `validContexts` name the call and the valid contexts.
 *
 * @example Inside engine.run():
 * ```typescript
 * const instance = engine.run(() => useEngine()) // instance === engine ✓
 * ```
 *
 * @example Inside defineSystem():
 * ```typescript
 * const mySystem = defineSystem(() => {
 *   const engine = useEngine()
 *   onUpdate((dt) => { /* engine available here too *\/ })
 * })
 * ```
 *
 * @example Inside async onEnter (requires \@gwenjs/vite):
 * ```typescript
 * const Scene = defineScene('game', () => {
 *   onEnter(async () => {
 *     await loadAssets()
 *     const engine = useEngine() // ✅ context restored by Vite transform
 *   })
 * })
 * ```
 */
export const useEngine = requireEngine as (composable?: string) => GwenEngine; // boundary: the slot is typed with the engine base, and every writer of the slot passes a full engine

/**
 * `engineContext` narrowed to the full {@link GwenEngine}. Engine-layer code and above read the
 * active engine through it.
 *
 * @internal
 */
export const fullEngineContext = engineContext as EngineSlot<GwenEngine>; // boundary: the slot is typed with the engine base, and every writer of the slot passes a full engine
