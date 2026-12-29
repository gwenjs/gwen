/**
 * Build-time flags, declared once for every program that loads `@gwenjs/schema` or `@gwenjs/kit`.
 * `__GWEN_DEV__` is always defined: Vitest, `@gwenjs/vite`, and package lib builds supply it.
 * An engine flag is `boolean | undefined`: it is undefined when no plugin defines it, so a read is
 * `typeof __GWEN_X__ !== "undefined" ? __GWEN_X__ : true`. Runtime code reads each identifier only
 * inside an allowed gate. A flag a module owns is typed by that module, never here.
 * They are `var`, not `const`: `packages/math/src/gwen-dev.d.ts` declares `__GWEN_DEV__` the same
 * way, and a `const` clashes with any other declaration (TS2451) in one program.
 */
declare global {
  var __GWEN_DEV__: boolean;
  var __GWEN_SCENES__: boolean | undefined;
  var __GWEN_SCENE_NAV__: boolean | undefined;
  var __GWEN_SCENE_STACK__: boolean | undefined;
  var __GWEN_SCENE_KEEPALIVE__: boolean | undefined;
  var __GWEN_SCENE_GUARDS__: boolean | undefined;
  var __GWEN_SCENE_PRELOAD__: boolean | undefined;
  var __GWEN_SCENE_HISTORY__: boolean | undefined;
  var __GWEN_SIM_HOLD__: boolean | undefined;
  var __GWEN_HIDDEN_HOLD__: boolean | undefined;
  var __GWEN_PREFAB_INIT__: boolean | undefined;
  var __GWEN_ACTOR_WITHOUT_PREFAB__: boolean | undefined;
  var __GWEN_ACTOR_PLACE_3D__: boolean | undefined;
  var __GWEN_POSE3D__: boolean | undefined;
}

/**
 * Base error class and error-bus contract for the GWEN framework.
 *
 * `GwenError` is defined here so any package can do `instanceof GwenError`
 * without importing from `@gwenjs/core`. This avoids circular imports between
 * packages that produce GWEN errors and packages that catch them.
 *
 * @module
 */

import type { GwenScopeType } from "./scope.js";

/**
 * Options for a {@link GwenError}. `hint` is `string | undefined` so a prod
 * ternary (`__GWEN_DEV__ ? "…" : undefined`) typechecks under exactOptionalPropertyTypes.
 * Hint text is written inline at the call site. This class does not read the flag.
 */
export interface GwenErrorOptions {
  composable?: string;
  hint?: string | undefined;
  cause?: unknown;
}

/** Docs origin for framework error codes. Plugin classes override it with `static docsBase`. */
export const GWEN_DOCS_BASE = "https://gwenjs.github.io/gwen";

function namespaceRow(
  owner: string,
  docsBase: string,
): { readonly owner: string; readonly docsBase: string } {
  return Object.freeze({ owner, docsBase });
}

/**
 * Error namespaces, keyed by code prefix: the owner and the docs origin of its codes. `owner` is the
 * package name without its `@gwenjs/` scope. Mirrors the table of `docs/api/errors.md`. The conformance
 * check reads it to refuse a code literal or a `gwen.errorPrefix` that belongs to another package.
 * The record and each row are frozen.
 */
export const GWEN_ERROR_NAMESPACES: Readonly<
  Record<string, { readonly owner: string; readonly docsBase: string }>
> = /* @__PURE__ */ Object.freeze({
  CORE: /* @__PURE__ */ namespaceRow("core", GWEN_DOCS_BASE),
  KIT: /* @__PURE__ */ namespaceRow("kit", GWEN_DOCS_BASE),
  SCHEMA: /* @__PURE__ */ namespaceRow("schema", GWEN_DOCS_BASE),
  APP: /* @__PURE__ */ namespaceRow("app", GWEN_DOCS_BASE),
  VITE: /* @__PURE__ */ namespaceRow("vite", GWEN_DOCS_BASE),
  MATH: /* @__PURE__ */ namespaceRow("math", GWEN_DOCS_BASE),
  PHYSICS: /* @__PURE__ */ namespaceRow("physics-core", GWEN_DOCS_BASE),
  PHYSICS2D: /* @__PURE__ */ namespaceRow("physics2d", GWEN_DOCS_BASE),
  PHYSICS3D: /* @__PURE__ */ namespaceRow("physics3d", GWEN_DOCS_BASE),
  RENDERER: /* @__PURE__ */ namespaceRow("renderer-core", GWEN_DOCS_BASE),
  CAMERA: /* @__PURE__ */ namespaceRow("camera-core", GWEN_DOCS_BASE),
  CONFORMANCE: /* @__PURE__ */ namespaceRow("plugin-conformance", GWEN_DOCS_BASE),
  AUDIO: /* @__PURE__ */ namespaceRow("audio", "https://gwenjs.github.io/audio"),
  ASSETS: /* @__PURE__ */ namespaceRow("assets", "https://gwenjs.github.io/assets"),
  RENDERER_THREE: /* @__PURE__ */ namespaceRow(
    "renderer-three",
    "https://gwenjs.github.io/renderer-three",
  ),
  INSPECTOR: /* @__PURE__ */ namespaceRow("inspector", "https://gwenjs.github.io/inspector"),
  INPUT: /* @__PURE__ */ namespaceRow("input", "https://gwenjs.github.io/input"),
  RENDERER_HTML: /* @__PURE__ */ namespaceRow(
    "renderer-html",
    "https://gwenjs.github.io/renderer-html",
  ),
  SPRITE: /* @__PURE__ */ namespaceRow("sprite", "https://gwenjs.github.io/sprite"),
  PLATFORMER: /* @__PURE__ */ namespaceRow(
    "platformer-2d",
    "https://gwenjs.github.io/platformer-2d",
  ),
});

/** `CORE:OUTSIDE_ACTOR_CONTEXT` → `core-outside-actor-context`. Pure. */
export function errorDocsAnchor(code: string): string {
  return code.toLowerCase().replace(/[:_]/g, "-");
}

/** Page URL for `code`. `docsBase` defaults to {@link GWEN_DOCS_BASE}. */
export function errorDocsUrl(code: string, docsBase: string = GWEN_DOCS_BASE): string {
  return `${docsBase}/api/errors#${errorDocsAnchor(code)}`;
}

function docsBaseOf(ctor: object): string {
  const docsBase: unknown = "docsBase" in ctor ? ctor.docsBase : undefined;
  return docsBase === undefined || docsBase === null ? GWEN_DOCS_BASE : String(docsBase);
}

/**
 * `[where] what`, then `Fix:` when `hint` is set, then `See`.
 * @internal Exported for MathError parity tests only. Not re-exported from the package index.
 */
export function renderGwenMessage(
  code: string,
  what: string,
  options: GwenErrorOptions,
  docsBase: string = GWEN_DOCS_BASE,
): string {
  const where = options.composable !== undefined ? `${options.composable}()` : "GWEN";
  const fix = options.hint !== undefined ? `\nFix: ${options.hint}` : "";
  return `[${where}] ${what}${fix}\nSee ${errorDocsUrl(code, docsBase)} (${code})`;
}

/**
 * Base class for all GWEN framework errors.
 *
 * Every built-in error class (`GwenPluginNotFoundError`, `GwenActorError`,
 * `GwenConfigError`, …) extends this class, so you can
 * catch any GWEN error with a single `instanceof GwenError` check across
 * package boundaries without importing from `@gwenjs/core`.
 *
 * @example Catch any GWEN error:
 * ```ts
 * import { GwenError } from '@gwenjs/schema'
 *
 * try {
 *   engine.inject('missingService')
 * } catch (e) {
 *   if (e instanceof GwenError) {
 *     console.error(e.message)
 *   }
 * }
 * ```
 *
 * @example Extend for your own plugin errors:
 * ```ts
 * import { GwenError } from '@gwenjs/schema'
 *
 * export class AudioPluginError extends GwenError {
 *   static readonly docsBase = "https://gwenjs.github.io/audio"
 *   constructor(message: string) {
 *     // Two arguments render the grammar too. where is GWEN.
 *     super('AUDIO:ERROR', message)
 *     this.name = 'AudioPluginError'
 *   }
 * }
 * ```
 */
export class GwenError extends Error {
  /**
   * Machine-readable error code in `NAMESPACE:REASON` format.
   * @example `'CORE:OUTSIDE_ACTOR_CONTEXT'`, `'CORE:WASM_LOAD_ERROR'`
   */
  public readonly code: string;

  /** Public function name, when the throw site set one. */
  public readonly composable: string | undefined;

  /** Fix text. `undefined` when the caller omitted it. */
  public readonly hint: string | undefined;

  /** Docs URL derived from {@link code} and the constructing class's `docsBase`. */
  public readonly docsUrl: string;

  /**
   * Renders `[where] what`, an optional `Fix:` line, and a `See` line.
   * Two arguments use `GWEN` as where. `docsUrl` is always set.
   */
  constructor(code: string, what: string, options?: GwenErrorOptions) {
    const docsBase = docsBaseOf(new.target);
    super(
      renderGwenMessage(code, what, options ?? {}, docsBase),
      options?.cause !== undefined ? { cause: options.cause } : undefined,
    );
    this.name = "GwenError";
    this.code = code;
    this.composable = options?.composable;
    this.hint = options?.hint;
    this.docsUrl = errorDocsUrl(code, docsBase);
  }
}

/**
 * Severity level for structured error payloads.
 *
 * - `fatal` — the engine moves to `faulted` and the loop stops. `stop()` is not called.
 * - `error` — the frame continues. A `target`, when present, is isolated.
 * - `warning` — degraded behaviour; no action required.
 * - `info` — informational, not a problem.
 * - `verbose` — fine-grained diagnostic, typically disabled in production.
 */
export type GwenErrorLevel = "fatal" | "error" | "warning" | "info" | "verbose";

/**
 * Owner of a caught failure. Set whenever the engine can name who threw.
 * `reenable(id)` clears isolation for `id`.
 */
export interface GwenErrorTarget {
  /** Who failed. */
  kind: GwenScopeType | "wasm-module";
  /**
   * Stable key. Scope meta id (`"system#3"`) for a system, actor, or scene.
   * Plugin name for a plugin. `"wasm:<name>"` for a community module.
   */
  id: string;
  /** Human-readable name. */
  name: string;
  /** Set for actor targets. */
  entityId?: bigint;
}

/**
 * Structured error payload emitted through {@link GwenErrorBusBase}.
 *
 * Plugins emit payloads (not raw `Error` objects) so monitoring pipelines
 * can process structured data. The optional `error` field carries the original
 * thrown value when one exists.
 */
export interface GwenErrorPayload {
  /** Severity of this event. */
  level: GwenErrorLevel;
  /** Machine-readable code identifying the error type. */
  code: string;
  /** Human-readable description. */
  message: string;
  /** The package or system that produced this event (e.g. `'@gwenjs/physics2d'`). */
  source?: string;
  /** Original thrown value, if any. */
  error?: unknown;
  /** Arbitrary key-value data for debugging (frame number, entity id, …). */
  context?: Record<string, unknown>;
  /** Owner of the failure, when the engine could identify it. */
  target?: GwenErrorTarget;
  /**
   * Dev page only: does nothing in a production build.
   * On the dev server, `true` shows `message` on the page, whatever the level, with the
   * `file:line` that `error` gives. The owner is `target`, else the scope that emits.
   */
  showOnPage?: boolean;
}

/**
 * Minimal engine-level error bus interface.
 *
 * Defined in schema so plugin authors can emit structured errors through the
 * bus without depending on `@gwenjs/core`. `createErrorBus()` in `@gwenjs/core`
 * implements this interface.
 *
 * `createEngine()` always registers a bus. A caller can still pass their own
 * via the `errorBus` option. Read it inside `plugin.setup()` with
 * `engine.tryInject('errors')`.
 *
 * @example Inside a plugin:
 * ```ts
 * import type { GwenErrorBusBase } from '@gwenjs/schema'
 *
 * setup(engine) {
 *   const errors = engine.tryInject('errors') as GwenErrorBusBase
 *   errors.emit({ level: 'warning', code: 'AUDIO:NO_CONTEXT', message: 'AudioContext missing' })
 * }
 * ```
 */
export interface GwenErrorBusBase {
  /**
   * Emit a structured error event.
   * Every `on` handler runs synchronously.
   * When `payload.level === 'fatal'`, every `onFatal` callback runs after those handlers, still inside `emit`.
   * A handler that throws is caught. The other handlers still run.
   */
  emit(payload: GwenErrorPayload): void;

  /**
   * Register a handler invoked for every emitted event, including fatal ones.
   * Required. A custom bus passed as `errorBus` must implement it.
   * `onFatal` callbacks run after these handlers.
   * @returns Unsubscribe. Removing the handler stops later events from reaching it.
   */
  on(handler: (payload: GwenErrorPayload) => void): () => void;

  /**
   * Register a callback to invoke when a fatal error is emitted.
   * Use this to show a crash screen or call `engine.stop()` yourself.
   * The default engine does not register a callback that tears the engine down.
   * Runs after `on` handlers, synchronously inside `emit`.
   * @returns Unsubscribe.
   */
  onFatal(cb: () => void): () => void;
}
