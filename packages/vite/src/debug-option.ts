import type { ResolvedGwenConfig } from "@gwenjs/app/resolve";

/** The `debug` option of `gwen()`. */
export interface GwenDebugOption {
  /**
   * When set, replaces `engine.debug` of the loaded `gwen.config.ts`. `logger.minLevel` follows
   * (`debug` / `warn`) unless the config set a level other than the one its own `engine.debug` gives.
   */
  debug?: boolean;
}

/** The log level `engine.debug` gives when `logger.minLevel` is unset. */
function levelOf(debug: boolean): "debug" | "warn" {
  return debug ? "debug" : "warn";
}

/**
 * Sets `engine.debug` on the loaded config object itself and returns it: a copy would lose the
 * symbols that mark the config file and the explicit variant.
 */
export function withDebug(
  config: ResolvedGwenConfig,
  debug: boolean | undefined,
): ResolvedGwenConfig {
  if (debug === undefined) return config;
  if (config.logger.minLevel === levelOf(config.engine.debug)) {
    config.logger.minLevel = levelOf(debug);
  }
  config.engine.debug = debug;
  return config;
}
