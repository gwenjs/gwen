import { GwenError } from "@gwenjs/schema";
import type { GwenEngineState } from "../../engine/engine-types.js";
import { CoreErrorCodes } from "../../errors.generated.js";

/** Lifecycle call rejected by {@link GwenEngineStateError}. */
export type GwenEngineStateMethod =
  | "start"
  | "startExternal"
  | "advance"
  | "stop"
  | "use"
  | "unuse";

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
