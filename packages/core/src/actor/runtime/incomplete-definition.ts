import { GwenError } from "@gwenjs/schema";
import { CoreErrorCodes } from "../../engine/engine-errors";

/** The arguments of `defineActor` do not hold a prefab followed by a factory. */
export function incompleteActorDefinition(name: string | undefined): GwenError {
  return new GwenError(
    CoreErrorCodes.DEFINITION_INCOMPLETE,
    `defineActor(${name === undefined ? "" : `"${name}", `}prefab, factory) needs a prefab, then a factory function.`,
    { composable: "defineActor" },
  );
}
