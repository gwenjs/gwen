/**
 * @file Engine error types and error codes.
 *
 * Pure type/class definitions with no runtime
 * engine dependencies. Safe to import without pulling in the full engine module.
 */

import {
  GWEN_INTROSPECTION_ERROR_CODES,
  GWEN_PLUGIN_LIFECYCLE_HOOKS,
  GwenError,
  type ForbiddenPluginKey,
  type GwenConfigIssue,
  type GwenErrorOptions,
  type GwenExtensionApi,
  type GwenPluginRequirement,
} from "@gwenjs/schema";
import { GwenContextErrorCodes } from "@gwenjs/kit";
import type { GwenEngineState } from "./engine-types.js";

/** Lifecycle call rejected by {@link GwenEngineStateError}. */
export type GwenEngineStateMethod =
  | "start"
  | "startExternal"
  | "advance"
  | "stop"
  | "use"
  | "unuse";

// ─── Error options ──────────────────────────────────────────────────────────

/**
 * Options object accepted by the {@link GwenPluginNotFoundError} constructor.
 * Use this form when constructing the error from plugin composables.
 */
export interface GwenPluginNotFoundErrorOptions {
  /** The npm package name or service key of the missing plugin. */
  pluginName: string;
  /** Replaces the default sentence. */
  what?: string;
  /** Human-readable hint explaining how to fix the issue. */
  hint?: string | undefined;
  /** Public name rendered in front of the message. */
  composable?: string;
}

export class GwenPluginNotFoundError extends GwenError {
  readonly pluginName: string;

  constructor(opts: GwenPluginNotFoundErrorOptions) {
    const pluginName = opts.pluginName;
    const what = opts.what ?? `Plugin or service "${pluginName}" is not installed.`;
    super(CoreErrorCodes.PLUGIN_NOT_FOUND, what, {
      ...(opts.composable !== undefined ? { composable: opts.composable } : {}),
      hint: __GWEN_DEV__
        ? (opts.hint ?? `Add the "${pluginName}" plugin via engine.use() or in gwen.config.ts.`)
        : undefined,
    });
    this.name = "GwenPluginNotFoundError";
    this.pluginName = pluginName;
  }
}

/**
 * A plugin requirement is missing at `engine.use`, or `engine.unuse` was asked
 * to remove a plugin that an installed plugin still requires.
 * `missing` and `dependents` are frozen.
 */
export class GwenPluginDependencyError extends GwenError {
  override readonly code:
    | typeof CoreErrorCodes.PLUGIN_DEPENDENCY_MISSING
    | typeof CoreErrorCodes.PLUGIN_IN_USE;
  readonly plugin: string;
  readonly missing: readonly GwenPluginRequirement[];
  readonly dependents: readonly string[];

  constructor(init: {
    code: typeof CoreErrorCodes.PLUGIN_DEPENDENCY_MISSING | typeof CoreErrorCodes.PLUGIN_IN_USE;
    plugin: string;
    missing?: readonly GwenPluginRequirement[];
    dependents?: readonly string[];
  }) {
    const plugin = init.plugin;
    const missing = Object.freeze([...(init.missing ?? [])]);
    const dependents = Object.freeze([...(init.dependents ?? [])]);
    const missingNow = init.code === CoreErrorCodes.PLUGIN_DEPENDENCY_MISSING;
    const listed = missingNow
      ? missing.map((item) => `${item.kind} "${item.name}"`).join(", ")
      : dependents.map((name) => `"${name}"`).join(", ");
    const what = missingNow
      ? `Plugin "${plugin}" requires ${listed}, which is not installed.`
      : `Cannot unuse "${plugin}": required by ${listed}.`;
    super(init.code, what, {
      composable: missingNow ? "engine.use" : "engine.unuse",
      hint: __GWEN_DEV__
        ? missingNow
          ? "Call engine.use() for each missing requirement before the plugin that requires it."
          : "Unuse the dependent plugins first, last installed first."
        : undefined,
    });
    this.name = "GwenPluginDependencyError";
    this.code = init.code;
    this.plugin = plugin;
    this.missing = missing;
    this.dependents = dependents;
  }
}

/** A lifecycle key, or one of the two fields whose shape `engine.use` checks. */
type PluginShapeKey = ForbiddenPluginKey | "extensionApi" | "requires";

/**
 * `engine.use` rejected a plugin: a lifecycle key, or an invalid `extensionApi` or `requires`.
 * The engine never calls lifecycle keys. Register the hook from `setup()`.
 */
export class GwenPluginShapeError extends GwenError {
  override readonly code = CoreErrorCodes.PLUGIN_INVALID_SHAPE;
  readonly plugin: string;
  readonly keys: readonly PluginShapeKey[];

  constructor(name: unknown, badKeys: readonly PluginShapeKey[]) {
    const plugin = typeof name === "string" ? name : "<anonymous>";
    const keys = Object.freeze([...badKeys]);
    const head = keys[0];
    const fieldShape = head === "extensionApi" || head === "requires";
    const pairs = keys
      .filter((key) => key !== "extensionApi" && key !== "requires")
      .map((key) => `${GWEN_PLUGIN_LIFECYCLE_HOOKS[key]} for ${key}`)
      .join(" and ");
    const reason =
      head === "extensionApi"
        ? "major must be an integer >= 1 and minor an integer >= 0"
        : "each plugins entry is a name or { name, extensionApi }, once";
    const what = fieldShape
      ? `Plugin "${plugin}" declares an invalid ${head}: ${reason}.`
      : `Plugin "${plugin}" declares ${keys.join(", ")}, which the engine never calls; in setup(), hook ${pairs}.`;
    super(CoreErrorCodes.PLUGIN_INVALID_SHAPE, what, {
      composable: "engine.use",
      hint: __GWEN_DEV__
        ? fieldShape
          ? "extensionApi is { major: integer >= 1, minor: integer >= 0 }; each requires.plugins entry is a name or { name, extensionApi }, once."
          : "Move each frame callback into setup() as engine.hooks.hook(<hook>, fn); the hook table is GWEN_PLUGIN_LIFECYCLE_HOOKS."
        : undefined,
    });
    this.name = "GwenPluginShapeError";
    this.plugin = plugin;
    this.keys = keys;
  }
}

/** One base whose installed extension API does not satisfy the extension. */
export interface GwenExtensionApiMismatch {
  readonly base: string;
  readonly required: GwenExtensionApi;
  readonly actual: GwenExtensionApi | null;
}

/**
 * `engine.use` rejected an extension after its bases were installed.
 * `mismatches` is frozen, holds at least one entry, and lists every incompatible object
 * entry, in declaration order.
 */
export class GwenPluginExtensionApiError extends GwenError {
  override readonly code = CoreErrorCodes.PLUGIN_EXTENSION_API_MISMATCH;
  readonly plugin: string;
  readonly mismatches: readonly GwenExtensionApiMismatch[];

  constructor(init: { plugin: string; mismatches: readonly GwenExtensionApiMismatch[] }) {
    const plugin = init.plugin;
    const mismatches = Object.freeze([...init.mismatches]);
    const clause = (item: GwenExtensionApiMismatch): string => {
      const provided = item.actual === null ? "none" : `${item.actual.major}.${item.actual.minor}`;
      return `extension API ${item.required.major}.${item.required.minor} of "${item.base}", which provides ${provided}`;
    };
    const what = `Plugin "${plugin}" needs ${mismatches.map(clause).join("; ")}.`;
    super(CoreErrorCodes.PLUGIN_EXTENSION_API_MISMATCH, what, {
      composable: "engine.use",
      hint: __GWEN_DEV__
        ? "Install a version of the base whose extension API has the same major and an equal or higher minor, or a version of the extension built for the installed base."
        : undefined,
    });
    this.name = "GwenPluginExtensionApiError";
    this.plugin = plugin;
    this.mismatches = mismatches;
  }
}

/**
 * `engine.use` rejected a plugin whose `validateOptions()` returned issues.
 * `setup` was not called. `issues` is frozen and holds at least one entry.
 */
export class GwenPluginOptionsError extends GwenError {
  override readonly code: typeof CoreErrorCodes.PLUGIN_OPTIONS_INVALID;
  readonly plugin: string;
  readonly issues: readonly GwenConfigIssue[];

  constructor(plugin: string, issues: readonly GwenConfigIssue[]) {
    const listed = Object.freeze([...issues]);
    const lines = listed.map(
      (issue) => `  "${issue.path}" expected ${issue.expected}, received ${issue.received}`,
    );
    // One issue per line, as the ticket words it.
    const what = `Plugin "${plugin}" has invalid options:\n${lines.join("\n")}`;
    super(CoreErrorCodes.PLUGIN_OPTIONS_INVALID, what, {
      composable: "engine.use",
      hint: __GWEN_DEV__ ? "Fix the listed options; validation runs before setup()." : undefined,
    });
    this.name = "GwenPluginOptionsError";
    this.code = CoreErrorCodes.PLUGIN_OPTIONS_INVALID;
    this.plugin = plugin;
    this.issues = listed;
  }
}

/**
 * A plugin's provided keys broke a rule of `engine.use` or of `provide` on the setup engine.
 * `DUPLICATE`: a declared key is already held, `owner` is that plugin or `"<engine>"`.
 * `UNDECLARED`: `provide` of a key outside `provides`, thrown from the setup engine.
 * `MISSING`: `setup` resolved without providing every declared key; `keys` holds the absent ones.
 * `keys` is frozen. `owner` is `null` unless the code is `DUPLICATE`.
 */
export class GwenPluginProvideError extends GwenError {
  override readonly code:
    | typeof CoreErrorCodes.PLUGIN_PROVIDE_DUPLICATE
    | typeof CoreErrorCodes.PLUGIN_PROVIDE_UNDECLARED
    | typeof CoreErrorCodes.PLUGIN_PROVIDE_MISSING;
  readonly plugin: string;
  readonly keys: readonly string[];
  readonly owner: string | null;

  constructor(init: {
    code:
      | typeof CoreErrorCodes.PLUGIN_PROVIDE_DUPLICATE
      | typeof CoreErrorCodes.PLUGIN_PROVIDE_UNDECLARED
      | typeof CoreErrorCodes.PLUGIN_PROVIDE_MISSING;
    plugin: string;
    keys: readonly string[];
    owner?: string | null;
    /** Every declared key, for the `MISSING` sentence. Defaults to `keys`. */
    declared?: readonly string[];
  }) {
    const plugin = init.plugin;
    const keys = Object.freeze([...init.keys]);
    const owner = init.owner ?? null;
    const quote = (list: readonly string[]): string => list.map((key) => `"${key}"`).join(", ");
    let what: string;
    let hint: string;
    let composable = "engine.use";
    if (init.code === CoreErrorCodes.PLUGIN_PROVIDE_DUPLICATE) {
      const holder = owner === "<engine>" ? "the engine" : `plugin "${owner}"`;
      what = `Plugin "${plugin}" provides ${quote(keys)}, already provided by ${holder}.`;
      hint = "Declare each service in one plugin only, or unuse its current provider first.";
    } else if (init.code === CoreErrorCodes.PLUGIN_PROVIDE_UNDECLARED) {
      what = `Plugin "${plugin}" provided "${keys[0]}" without declaring it.`;
      hint = "Add the key to the plugin's provides, or do not provide it.";
      composable = "engine.provide";
    } else {
      what = `Plugin "${plugin}" declared ${quote(init.declared ?? keys)} but did not provide ${quote(keys)}.`;
      hint = "Call engine.provide() in setup() for every declared key, or remove it from provides.";
    }
    super(init.code, what, { composable, hint: __GWEN_DEV__ ? hint : undefined });
    this.name = "GwenPluginProvideError";
    this.code = init.code;
    this.plugin = plugin;
    this.keys = keys;
    this.owner = owner;
  }
}

// ─── Error codes ────────────────────────────────────────────────────────────

/** Error codes emitted by the GWEN core engine. */
export const CoreErrorCodes = {
  FRAME_LOOP_ERROR: "CORE:FRAME_LOOP_ERROR",
  PLUGIN_SETUP_ERROR: "CORE:PLUGIN_SETUP_ERROR",
  PLUGIN_RUNTIME_ERROR: "CORE:PLUGIN_RUNTIME_ERROR",
  WASM_LOAD_ERROR: "CORE:WASM_LOAD_ERROR",
  WASM_TIMEOUT: "CORE:WASM_TIMEOUT",
  WASM_PANIC: "CORE:WASM_PANIC",
  QUERY_CAPACITY_EXCEEDED: "CORE:QUERY_CAPACITY_EXCEEDED",
  ENTITY_LIMIT_REACHED: "CORE:ENTITY_LIMIT_REACHED",
  /** Thrown by `GwenComponentLimitError`. */
  COMPONENT_TYPE_LIMIT_REACHED: "CORE:COMPONENT_TYPE_LIMIT_REACHED",
  COMPONENT_TYPE_IN_USE: "CORE:COMPONENT_TYPE_IN_USE",
  INVALID_PARENT: "CORE:INVALID_PARENT",
  INVALID_MAX_ENTITIES: "CORE:INVALID_MAX_ENTITIES",
  BUFFER_LENGTH_MISMATCH: "CORE:BUFFER_LENGTH_MISMATCH",
  INVALID_COMPONENT_SCHEMA: "CORE:INVALID_COMPONENT_SCHEMA",
  WASM_MODULE_REGION_TOO_SMALL: "CORE:WASM_MODULE_REGION_TOO_SMALL",
  WASM_MODULE_REGION_INVALID: "CORE:WASM_MODULE_REGION_INVALID",
  INVALID_SHARED_BUFFER: "CORE:INVALID_SHARED_BUFFER",
  ENTITY_NOT_ALIVE: "CORE:ENTITY_NOT_ALIVE",
  COMPONENT_WRITE_REJECTED: "CORE:COMPONENT_WRITE_REJECTED",
  UNCAUGHT_ERROR: "CORE:UNCAUGHT_ERROR",
  UNHANDLED_REJECTION: "CORE:UNHANDLED_REJECTION",
  /** Logged when an `on` / `onFatal` / hook handler throws. Never emitted on the bus. */
  ERROR_HANDLER_FAILED: "CORE:ERROR_HANDLER_FAILED",
  MEMORY_VIEW_INVALID: "CORE:MEMORY_VIEW_INVALID",
  MEMORY_VIEW_DETACHED: "CORE:MEMORY_VIEW_DETACHED",
  /** Thrown by `GwenTransformRefError`. */
  TRANSFORM_REF_INVALID: "CORE:TRANSFORM_REF_INVALID",
  WASM_NOT_INITIALIZED: "CORE:WASM_NOT_INITIALIZED",
  /** `requireExports()` found a declared name the live glue does not export. */
  WASM_EXPORT_MISSING: "CORE:WASM_EXPORT_MISSING",
  WASM_VARIANT_MISMATCH: "CORE:WASM_VARIANT_MISMATCH",
  SHARED_BUFFER_ALLOC_FAILED: "CORE:SHARED_BUFFER_ALLOC_FAILED",
  SHARED_MEMORY_INVALID_SIZE: "CORE:SHARED_MEMORY_INVALID_SIZE",
  SHARED_MEMORY_EXHAUSTED: "CORE:SHARED_MEMORY_EXHAUSTED",
  SHARED_MEMORY_SENTINEL_OVERWRITE: "CORE:SHARED_MEMORY_SENTINEL_OVERWRITE",
  INVALID_ENTITY_ID: "CORE:INVALID_ENTITY_ID",
  WASM_MODULE_ABI_MISMATCH: "CORE:WASM_MODULE_ABI_MISMATCH",
  INVALID_COMPONENT_TYPE: "CORE:INVALID_COMPONENT_TYPE",
  /** Thrown by `GwenSceneRouterError`. */
  INVALID_SCENE_ROUTE: "CORE:INVALID_SCENE_ROUTE",
  /** Thrown by `GwenScenePreloadError`. */
  SCENE_PRELOAD_FAILED: "CORE:SCENE_PRELOAD_FAILED",
  ADVANCE_REENTRANT: "CORE:ADVANCE_REENTRANT",
  INVALID_STATE_TRANSITION: "CORE:INVALID_STATE_TRANSITION",
  WASM_MODULE_NO_MEMORY: "CORE:WASM_MODULE_NO_MEMORY",
  WASM_REGION_NOT_FOUND: "CORE:WASM_REGION_NOT_FOUND",
  WASM_CHANNEL_NOT_FOUND: "CORE:WASM_CHANNEL_NOT_FOUND",
  WASM_MODULE_NOT_FOUND: "CORE:WASM_MODULE_NOT_FOUND",
  OUTSIDE_CLEANUP_CONTEXT: GwenContextErrorCodes.OUTSIDE_CLEANUP_CONTEXT,
  OUTSIDE_ENGINE_CONTEXT: GwenContextErrorCodes.OUTSIDE_ENGINE_CONTEXT,
  ACTOR_POOL_EXHAUSTED: "CORE:ACTOR_POOL_EXHAUSTED",
  /** `useLayout({ chunkSize })` received a value that is not a positive integer. */
  INVALID_CHUNK_SIZE: "CORE:INVALID_CHUNK_SIZE",
  /** A chunked layout handle was read before its entity was spawned. */
  LAYOUT_HANDLE_NOT_SPAWNED: "CORE:LAYOUT_HANDLE_NOT_SPAWNED",
  /** A non-lazy `useLayout()` load failed and was emitted on the error bus. */
  LAYOUT_LOAD_FAILED: "CORE:LAYOUT_LOAD_FAILED",
  /** Destroying layout entities failed where no caller can receive the error. */
  LAYOUT_DISPOSE_FAILED: "CORE:LAYOUT_DISPOSE_FAILED",
  COMPONENT_LAYOUT_INVALID: "CORE:COMPONENT_LAYOUT_INVALID",
  ARCHETYPE_LIMIT_REACHED: "CORE:ARCHETYPE_LIMIT_REACHED",
  /**
   * The chunk store rejected an empty type list or an unknown handle, or
   * TypeScript rejected a released query, a chunk kept after its loop step
   * (including after the iterator has moved to a later chunk), or an entity
   * row outside the awake prefix.
   */
  QUERY_INVALID: "CORE:QUERY_INVALID",
  /**
   * Dev-only warning on `engine.errors`. Not thrown and not fatal.
   * Once per engine per api (`Query.each`, `useComponent` or a `createLiveQuery` iteration) from a system or a plugin's own update hook.
   */
  QUERY_PER_ENTITY_PATH: "CORE:QUERY_PER_ENTITY_PATH",
  /** The chunk store broke an invariant. `site` is in the Rust error. Report the bug. */
  STORAGE_INCONSISTENT: "CORE:STORAGE_INCONSISTENT",
  /** Thrown by `GwenConfigError`. */
  INVALID_CONFIG: "CORE:INVALID_CONFIG",
  /** Thrown by `GwenPluginNotFoundError`. */
  PLUGIN_NOT_FOUND: "CORE:PLUGIN_NOT_FOUND",
  /** Thrown by `GwenPluginShapeError`. */
  PLUGIN_INVALID_SHAPE: "CORE:PLUGIN_INVALID_SHAPE",
  /** `engine.use` rejected because a required plugin or service is not installed. */
  PLUGIN_DEPENDENCY_MISSING: "CORE:PLUGIN_DEPENDENCY_MISSING",
  /** `engine.use` rejected an extension whose required extension API the installed base does not provide. */
  PLUGIN_EXTENSION_API_MISMATCH: "CORE:PLUGIN_EXTENSION_API_MISMATCH",
  /** `engine.unuse` rejected: an installed plugin still requires this plugin or one of its services. */
  PLUGIN_IN_USE: "CORE:PLUGIN_IN_USE",
  /** `engine.use` rejected a plugin whose `validateOptions()` returned issues. Thrown by `GwenPluginOptionsError`. */
  PLUGIN_OPTIONS_INVALID: "CORE:PLUGIN_OPTIONS_INVALID",
  /** `engine.use` rejected a plugin that declares a key an installed plugin or the engine already holds. */
  PLUGIN_PROVIDE_DUPLICATE: "CORE:PLUGIN_PROVIDE_DUPLICATE",
  /** `provide` on the setup engine received a key the plugin did not declare in `provides`. */
  PLUGIN_PROVIDE_UNDECLARED: "CORE:PLUGIN_PROVIDE_UNDECLARED",
  /** `setup` resolved without providing every key the plugin declared in `provides`. */
  PLUGIN_PROVIDE_MISSING: "CORE:PLUGIN_PROVIDE_MISSING",
  /** Thrown by `GwenHookNameError`. A hook name is not `namespace:action`, or an emit used a reserved namespace. */
  HOOK_NAME_INVALID: "CORE:HOOK_NAME_INVALID",
  /**
   * `defineSystem(name)`, `defineComponent(name)`, `defineActor(name, prefab)` or `defineActor(prefab)`
   * was called without its setup function or factory. `defineSystem` throws when the system is set up;
   * the other three throw at the define call.
   */
  DEFINITION_INCOMPLETE: "CORE:DEFINITION_INCOMPLETE",
  /** Thrown by `TweenPool.claim`, and by `useSequence` when its wait step cannot claim a slot. */
  TWEEN_POOL_EXHAUSTED: "CORE:TWEEN_POOL_EXHAUSTED",
  /** Thrown by `init` when the compiled module does not match its glue contract (#260). */
  WASM_GLUE_MISMATCH: "CORE:WASM_GLUE_MISMATCH",
  /** Thrown by `GwenCoreAbiError` when the core binary abi is missing or unexpected (#712). */
  WASM_ABI_MISMATCH: "CORE:WASM_ABI_MISMATCH",
  /**
   * Thrown by `createEngineLocal().get()` when it would create a value after
   * `engine.stop()` began disposing, and by engine dispose (#261).
   */
  ENGINE_DISPOSED: "CORE:ENGINE_DISPOSED",
  /** `createEngineLocal().get()` received a value that is not an engine. */
  INVALID_ENGINE: "CORE:INVALID_ENGINE",
  /** A `createEngineLocal` `init` read the same local for the engine it is building. */
  ENGINE_LOCAL_REENTRANT: "CORE:ENGINE_LOCAL_REENTRANT",
  /** Thrown by WASM instance capacity (#263). */
  WASM_CAPACITY_EXHAUSTED: "CORE:WASM_CAPACITY_EXHAUSTED",
  /** An introspection `entities` request is outside the limits. The value is the schema constant. */
  INTROSPECTION_PAGE_INVALID: GWEN_INTROSPECTION_ERROR_CODES.PAGE_INVALID,
  /**
   * Dev only. `lookup.columns` of `useComponentLookup` was read after the entity storage changed
   * since the last `locate` that found a row: a component was gained or lost (this includes
   * spawning with components and destroying an entity that has some), or an entity was put to
   * sleep or woken. A component of any type counts. Call `locate` again, then read `columns`.
   */
  COMPONENT_LOOKUP_STALE: "CORE:COMPONENT_LOOKUP_STALE",
} as const;

/**
 * Codes a core WASM export puts on the thrown `Error`.
 * Panic is not in this set: a trap is `GwenWasmPanicError`, not `GwenWasmError`.
 */
export type CoreWasmErrorCode =
  | typeof CoreErrorCodes.ENTITY_LIMIT_REACHED
  | typeof CoreErrorCodes.QUERY_CAPACITY_EXCEEDED
  | typeof CoreErrorCodes.COMPONENT_TYPE_LIMIT_REACHED
  | typeof CoreErrorCodes.COMPONENT_TYPE_IN_USE
  | typeof CoreErrorCodes.INVALID_PARENT
  | typeof CoreErrorCodes.INVALID_MAX_ENTITIES
  | typeof CoreErrorCodes.BUFFER_LENGTH_MISMATCH
  | typeof CoreErrorCodes.INVALID_SHARED_BUFFER
  | typeof CoreErrorCodes.ENTITY_NOT_ALIVE
  | typeof CoreErrorCodes.COMPONENT_WRITE_REJECTED
  | typeof CoreErrorCodes.COMPONENT_LAYOUT_INVALID
  | typeof CoreErrorCodes.ARCHETYPE_LIMIT_REACHED
  | typeof CoreErrorCodes.QUERY_INVALID
  | typeof CoreErrorCodes.STORAGE_INCONSISTENT;

const CORE_WASM_ERROR_CODE_LIST: readonly CoreWasmErrorCode[] = [
  CoreErrorCodes.ENTITY_LIMIT_REACHED,
  CoreErrorCodes.QUERY_CAPACITY_EXCEEDED,
  CoreErrorCodes.COMPONENT_TYPE_LIMIT_REACHED,
  CoreErrorCodes.COMPONENT_TYPE_IN_USE,
  CoreErrorCodes.INVALID_PARENT,
  CoreErrorCodes.INVALID_MAX_ENTITIES,
  CoreErrorCodes.BUFFER_LENGTH_MISMATCH,
  CoreErrorCodes.INVALID_SHARED_BUFFER,
  CoreErrorCodes.ENTITY_NOT_ALIVE,
  CoreErrorCodes.COMPONENT_WRITE_REJECTED,
  CoreErrorCodes.COMPONENT_LAYOUT_INVALID,
  CoreErrorCodes.ARCHETYPE_LIMIT_REACHED,
  CoreErrorCodes.QUERY_INVALID,
  CoreErrorCodes.STORAGE_INCONSISTENT,
];

/** True when `code` is one of the recoverable core WASM codes. */
export function isCoreWasmErrorCode(code: unknown): code is CoreWasmErrorCode {
  return typeof code === "string" && CORE_WASM_ERROR_CODE_LIST.some((known) => known === code);
}

/**
 * Adds a period unless the text already ends with `.`, `?`, or `!`.
 * @internal Shared by the WASM load wrap. Not re-exported from the package index.
 */
export function toSentence(text: string): string {
  if (text.endsWith(".") || text.endsWith("?") || text.endsWith("!")) return text;
  return `${text}.`;
}

/**
 * Recoverable failure of one core WASM export.
 *
 * The type parameter defaults to `` `CORE:${string}` `` so other packages can
 * instantiate it with their own code union. Core never names a physics code.
 */
export class GwenWasmError<C extends string = `CORE:${string}`> extends GwenError {
  override readonly code: C;
  readonly exportName: string;
  readonly cause: unknown;

  constructor(code: C, message: string, exportName: string, cause: unknown) {
    super(code, toSentence(message), { cause });
    this.name = "GwenWasmError";
    this.code = code;
    this.exportName = exportName;
    this.cause = cause;
  }
}

/**
 * The 129th component type was refused.
 * `cause` is set only when the WASM export refused before the count check.
 */
export class GwenComponentLimitError extends GwenError {
  override readonly code: typeof CoreErrorCodes.COMPONENT_TYPE_LIMIT_REACHED;
  readonly component: string;
  readonly owner: string | null;
  readonly max: number;
  readonly used: number;
  readonly cause: unknown;

  constructor(init: {
    component: string;
    owner: string | null;
    max: number;
    used: number;
    cause?: unknown;
  }) {
    const plugin = init.owner !== null ? ` (plugin "${init.owner}")` : "";
    super(
      CoreErrorCodes.COMPONENT_TYPE_LIMIT_REACHED,
      `Component "${init.component}"${plugin} cannot register: ${init.used} of ${init.max} component types are in use.`,
      {
        composable: "defineComponent",
        hint: __GWEN_DEV__
          ? "Remove unused component definitions, or unuse the plugin that owns the types you no longer need; see /essentials/engine#limits."
          : undefined,
        ...(init.cause !== undefined ? { cause: init.cause } : {}),
      },
    );
    this.name = "GwenComponentLimitError";
    this.code = CoreErrorCodes.COMPONENT_TYPE_LIMIT_REACHED;
    this.component = init.component;
    this.owner = init.owner;
    this.max = init.max;
    this.used = init.used;
    this.cause = init.cause;
  }
}

/**
 * The core binary's `gwen.fingerprint` has no single `abi` number, or not the
 * number this package expects. Thrown by `init` before any instance (#712).
 */
export class GwenCoreAbiError extends GwenError {
  override readonly code: typeof CoreErrorCodes.WASM_ABI_MISMATCH;
  readonly expected: number;
  readonly actual: number | null;

  constructor(expected: number, actual: number | null) {
    const code = CoreErrorCodes.WASM_ABI_MISMATCH;
    const shown = actual === null ? "null" : String(actual);
    super(code, `abi ${shown}, expected ${expected}.`, {
      composable: "initWasm",
      hint: __GWEN_DEV__
        ? "Rebuild the core WASM so its abi matches this package (pnpm build:wasm)."
        : undefined,
    });
    this.name = "GwenCoreAbiError";
    this.code = code;
    this.expected = expected;
    this.actual = actual;
  }
}

/**
 * A plugin WASM module declared an ABI version other than the core's.
 *
 * `actual` is null when `gwen_plugin_api_version` is absent, not a function,
 * or does not return a number. The module is not registered. The engine keeps
 * running. This is not emitted on the error bus.
 */
export class GwenWasmAbiError extends GwenError {
  override readonly code: typeof CoreErrorCodes.WASM_MODULE_ABI_MISMATCH;
  readonly module: string;
  readonly expected: number;
  readonly actual: number | null;

  constructor(
    moduleName: string,
    expected: number,
    actual: number | null,
    composable = "engine.loadWasmModule",
  ) {
    const shown = actual === null ? "none declared" : String(actual);
    super(
      CoreErrorCodes.WASM_MODULE_ABI_MISMATCH,
      `Plugin "${moduleName}" declares ABI version ${shown}, expected ${expected}.`,
      {
        composable,
        hint: __GWEN_DEV__
          ? "recompile the plugin against the current gwen-wasm-utils / ABI version."
          : undefined,
      },
    );
    this.name = "GwenWasmAbiError";
    this.code = CoreErrorCodes.WASM_MODULE_ABI_MISMATCH;
    this.module = moduleName;
    this.expected = expected;
    this.actual = actual;
  }
}

/**
 * A core WASM trap. This does not extend {@link GwenWasmError}: a catch of the
 * recoverable class must not swallow a panic.
 */
export class GwenWasmPanicError extends GwenError {
  override readonly code: typeof CoreErrorCodes.WASM_PANIC;
  readonly exportName: string | undefined;
  readonly cause: WebAssembly.RuntimeError;

  constructor(exportName: string | undefined, cause: WebAssembly.RuntimeError) {
    super(CoreErrorCodes.WASM_PANIC, toSentence(cause.message), { cause });
    this.name = "GwenWasmPanicError";
    this.code = CoreErrorCodes.WASM_PANIC;
    this.exportName = exportName;
    this.cause = cause;
  }
}

/**
 * Rejected lifecycle call. `code` is `CORE:INVALID_STATE_TRANSITION`.
 * `from` is the state at the call. The message names that state.
 */
export class GwenEngineStateError extends GwenError {
  override readonly code: typeof CoreErrorCodes.INVALID_STATE_TRANSITION;
  readonly from: GwenEngineState;
  readonly method: GwenEngineStateMethod;

  constructor(from: GwenEngineState, method: GwenEngineStateMethod) {
    super(CoreErrorCodes.INVALID_STATE_TRANSITION, `Not allowed while the engine is ${from}.`, {
      composable: `engine.${method}`,
    });
    this.name = "GwenEngineStateError";
    this.code = CoreErrorCodes.INVALID_STATE_TRANSITION;
    this.from = from;
    this.method = method;
  }
}

/** Why the `transform:2d` or `transform:3d` reader rejected a call. */
export type TransformRefInvalidReason = "dead-entity" | "foreign-engine" | "engine-stopped";

/** Which reader threw. Not re-exported from the package root. */
export type TransformReaderKind = "2D" | "3D";

function transformReaderName(reader: TransformReaderKind): string {
  return reader === "3D" ? "TransformReader3D" : "TransformReader2D";
}

const TRANSFORM_REF_WHAT: Record<
  TransformRefInvalidReason,
  (reader: TransformReaderKind) => string
> = {
  "dead-entity": (reader) => `${transformReaderName(reader)}.track() needs a live entity`,
  "foreign-engine": (reader) =>
    `${transformReaderName(reader)}.read() got a ref tracked on another engine`,
  "engine-stopped": (reader) =>
    `${transformReaderName(reader)}.track() called after the engine stopped`,
};

const TRANSFORM_REF_HINT: Record<TransformRefInvalidReason, string> = {
  "dead-entity":
    "Track an entity that is still alive, and release the ref when the entity is destroyed.",
  "foreign-engine": "Read a ref with the reader of the engine that tracked it.",
  "engine-stopped": "Track before the engine stops, or create a new engine.",
};

/**
 * The `transform:2d` or `transform:3d` reader rejected a call. `code` is
 * `CORE:TRANSFORM_REF_INVALID`. `reason` is `dead-entity` (`track` of an entity that is not
 * alive), `foreign-engine` (`read` of a ref tracked on another engine, or by the other reader)
 * or `engine-stopped` (`track` after `stop()`). The second argument names the reader. It
 * defaults to `"2D"`, so an existing one-argument call keeps the `TransformReader2D` message.
 */
export class GwenTransformRefError extends GwenError {
  override readonly code: typeof CoreErrorCodes.TRANSFORM_REF_INVALID;
  readonly reason: TransformRefInvalidReason;

  constructor(reason: TransformRefInvalidReason, reader: TransformReaderKind = "2D") {
    super(CoreErrorCodes.TRANSFORM_REF_INVALID, TRANSFORM_REF_WHAT[reason](reader), {
      hint: __GWEN_DEV__ ? TRANSFORM_REF_HINT[reason] : undefined,
    });
    this.name = "GwenTransformRefError";
    this.code = CoreErrorCodes.TRANSFORM_REF_INVALID;
    this.reason = reason;
  }
}

/** Error codes emitted by the GWEN actor system. */
export const ActorErrorCodes = {
  PLUGIN_NOT_READY: "CORE:ACTOR_PLUGIN_NOT_READY",
  /** A PublicAPI method was called via the `useActor` handle but no live instance exists. */
  NO_LIVE_INSTANCE: "CORE:ACTOR_NO_LIVE_INSTANCE",
  /** Circular actor ownership detected via `useChildren()`. */
  CIRCULAR_OWNERSHIP: "CORE:ACTOR_CIRCULAR_OWNERSHIP",
  /** An api was read before the factory ran: an open chunk loop deferred it. */
  SPAWN_PENDING: "CORE:ACTOR_SPAWN_PENDING",
} as const;

/**
 * Thrown when an actor operation fails.
 * Renders the GWEN grammar; `options` adds composable, hint and cause.
 *
 * @example
 * ```ts
 * if (err instanceof GwenActorError && err.code === 'CORE:ACTOR_PLUGIN_NOT_READY') {
 *   // actor plugin was not installed before spawning
 * }
 * ```
 */
export class GwenActorError extends GwenError {
  constructor(code: string, what: string, options?: GwenErrorOptions) {
    super(code, what, options);
    this.name = "GwenActorError";
  }
}

/**
 * A hook name is not `namespace:action`, or an emit used a reserved namespace.
 * `reason` is `format` or `reserved`.
 */
export class GwenHookNameError extends GwenError {
  override readonly code: typeof CoreErrorCodes.HOOK_NAME_INVALID;
  readonly hookName: string;
  readonly reason: "format" | "reserved";

  constructor(hookName: string, reason: "format" | "reserved", composable: string) {
    super(
      CoreErrorCodes.HOOK_NAME_INVALID,
      reason === "format"
        ? `Hook name "${hookName}" is invalid.`
        : `Hook "${hookName}" uses the reserved namespace "${hookName.slice(0, hookName.indexOf(":"))}:".`,
      {
        composable,
        hint: __GWEN_DEV__
          ? reason === "format"
            ? 'Use "namespace:action", for example "enemy:died".'
            : "Only the engine emits engine, entity, scene, plugin, actor, prefab and service hooks. Listen with useHook(); emit your own namespace declared with defineHooks."
          : undefined,
      },
    );
    this.name = "GwenHookNameError";
    this.code = CoreErrorCodes.HOOK_NAME_INVALID;
    this.hookName = hookName;
    this.reason = reason;
  }
}

/**
 * `defineSceneRouter` rejected an `initial` state or a transition target
 * that is not a key of `routes`.
 */
export class GwenSceneRouterError extends GwenError {
  override readonly code: typeof CoreErrorCodes.INVALID_SCENE_ROUTE;
  readonly route: string;
  readonly from: string | undefined;
  readonly event: string | undefined;
  readonly validRoutes: readonly string[];

  constructor(
    what: string,
    route: string,
    validRoutes: readonly string[],
    from?: string,
    event?: string,
    composable: string = "defineSceneRouter",
  ) {
    const frozen = Object.freeze([...validRoutes]);
    super(CoreErrorCodes.INVALID_SCENE_ROUTE, what, {
      composable,
      hint: __GWEN_DEV__ ? `Valid states: ${frozen.join(", ")}.` : undefined,
    });
    this.name = "GwenSceneRouterError";
    this.code = CoreErrorCodes.INVALID_SCENE_ROUTE;
    this.route = route;
    this.from = from;
    this.event = event;
    this.validRoutes = frozen;
  }
}
