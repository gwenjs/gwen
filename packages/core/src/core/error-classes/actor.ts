import { GwenError, type GwenErrorOptions } from "@gwenjs/schema";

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
