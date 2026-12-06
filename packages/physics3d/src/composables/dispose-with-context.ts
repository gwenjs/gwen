/**
 * @file Releases a slot with the lifecycle context that created it.
 */
import { onCleanup } from "@gwenjs/core";
import { GwenContextError, GwenContextErrorCodes } from "@gwenjs/kit";

/**
 * Registers `dispose` to run when the active actor, system or plugin scope ends.
 * Inside `engine.run()` no scope is active and nothing is registered: the caller disposes.
 *
 * @param dispose - Releases the slot. Must be safe to run after a manual `dispose()`.
 * @internal
 */
export function disposeWithContext(dispose: () => void): void {
  try {
    onCleanup(dispose);
  } catch (err: unknown) {
    if (
      err instanceof GwenContextError &&
      err.code === GwenContextErrorCodes.OUTSIDE_CLEANUP_CONTEXT
    ) {
      return;
    }
    throw err;
  }
}
