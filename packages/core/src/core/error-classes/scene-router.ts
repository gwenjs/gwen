import { GwenError } from "@gwenjs/schema";
import { CoreErrorCodes } from "../../errors.generated.js";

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
