import { GwenError } from "@gwenjs/schema";
import { CoreErrorCodes } from "../../errors.generated.js";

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
