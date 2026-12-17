/**
 * @file The error of a build feature that is off, for a satellite that imports kit only.
 */

import { GwenError, GWEN_ERROR_NAMESPACES } from "@gwenjs/schema";
import { KitErrorCodes } from "./errors.generated.js";

/** Why `featureDisabled` refuses an argument. */
function refusal(argument: string, received: string, reason: string): GwenError {
  return new GwenError(
    KitErrorCodes.FEATURE_DISABLED_INVALID,
    `featureDisabled(): ${argument} ${JSON.stringify(received)} ${reason}.`,
    { composable: "featureDisabled" },
  );
}

/**
 * Builds the error a satellite throws when it is used while its build feature is off.
 * The code is `<NAMESPACE>:FEATURE_DISABLED` and the docs link uses the base of that namespace.
 * The caller throws the result. In a dev build the message tells how to turn the feature on.
 *
 * @param namespace - A key of `GWEN_ERROR_NAMESPACES`: the namespace of the package that throws.
 * @param feature - The key in `features` of `gwen.config.ts`, for example `"audioTimeScale"`.
 * @param what - What the caller used, for example `"followTimeScale"`.
 * @returns A `GwenError`. It is not thrown here.
 * @throws {GwenError} `KIT:FEATURE_DISABLED_INVALID` when an argument is empty or `namespace` is
 * not a key of `GWEN_ERROR_NAMESPACES`.
 *
 * @example
 * ```ts
 * if (!timeScaleOn) throw featureDisabled("AUDIO", "audioTimeScale", "followTimeScale");
 * ```
 */
export function featureDisabled(namespace: string, feature: string, what: string): GwenError {
  if (namespace === "") throw refusal("namespace", namespace, "is empty");
  if (feature === "") throw refusal("feature", feature, "is empty");
  if (what === "") throw refusal("what", what, "is empty");
  const row = Object.hasOwn(GWEN_ERROR_NAMESPACES, namespace)
    ? GWEN_ERROR_NAMESPACES[namespace]
    : undefined;
  if (row === undefined) {
    throw refusal("namespace", namespace, "is not a key of GWEN_ERROR_NAMESPACES");
  }
  const docsBase = row.docsBase;
  // `GwenError` reads the docs origin from the static `docsBase` of the class that is built.
  class FeatureDisabledError extends GwenError {
    static readonly docsBase = docsBase;
  }
  return new FeatureDisabledError(
    `${namespace}:FEATURE_DISABLED`,
    __GWEN_DEV__
      ? `${what} needs the build feature "${feature}", which is off in this build. Set features.${feature} = true in gwen.config.ts.`
      : `features.${feature} is off (${what})`,
  );
}
