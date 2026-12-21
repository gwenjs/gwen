/**
 * @file Error classes thrown for a missing plugin or service and for an invalid engine config.
 *
 * Declared here so `@gwenjs/core` and the plugins share one class per name.
 */

import * as CoreErrorCodes from "./core-codes.generated";
import { GwenError } from "./errors";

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
 * Thrown by `validateEngineConfig` when a config value is invalid or
 * out of the accepted range.
 *
 * @example
 * ```ts
 * try {
 *   const engine = await createEngine({ maxEntities: -1 });
 * } catch (e) {
 *   if (e instanceof GwenConfigError) {
 *     console.error(`Bad config: ${e.field} = ${e.value}. Hint: ${e.hint}`);
 *   }
 * }
 * ```
 */
export class GwenConfigError extends GwenError {
  /** The name of the invalid config field (e.g. `'maxEntities'`). */
  readonly field: string;
  /** The value that was rejected. */
  readonly value: unknown;

  constructor(field: string, value: unknown, options?: { hint?: string | undefined }) {
    super(CoreErrorCodes.INVALID_CONFIG, `Invalid config "${field}": ${String(value)}.`, {
      composable: "createEngine",
      hint: __GWEN_DEV__ ? options?.hint : undefined,
    });
    this.name = "GwenConfigError";
    this.field = field;
    this.value = value;
  }
}
