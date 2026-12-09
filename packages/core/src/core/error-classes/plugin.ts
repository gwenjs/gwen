import {
  GWEN_PLUGIN_LIFECYCLE_HOOKS,
  GwenError,
  type ForbiddenPluginKey,
  type GwenConfigIssue,
  type GwenExtensionApi,
  type GwenPluginRequirement,
} from "@gwenjs/schema";
import { CoreErrorCodes } from "../../errors.generated.js";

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
