/** @file The build flag of scene navigation (undefined in tests and plain Node: on) and its error. */

import { GwenError } from "@gwenjs/schema";
import type { GwenFeatureName } from "@gwenjs/schema";
import { CoreErrorCodes } from "../../errors.generated.js";

export const NAV: boolean = typeof __GWEN_SCENE_NAV__ !== "undefined" ? __GWEN_SCENE_NAV__ : true;

/**
 * The error of a use of `feature` (`what`, from the public function `composable`) while its build
 * flag is off. The caller throws it. A dev build says how to turn the feature on.
 */
export function featureOff(feature: GwenFeatureName, what: string, composable: string): GwenError {
  return new GwenError(
    CoreErrorCodes.FEATURE_DISABLED,
    __GWEN_DEV__
      ? `${what} needs the build feature "${feature}", which is off in this build. The gwen:features plugin turns it on when it finds the use in src/. Set features.${feature} = true in gwen.config.ts when the use is built at run time.`
      : `features.${feature} is off (${what})`,
    { composable },
  );
}

/** The build flag of overlay scenes, `push` and `close` (undefined in tests and plain Node: on). */
export const STACK: boolean =
  typeof __GWEN_SCENE_STACK__ !== "undefined" ? __GWEN_SCENE_STACK__ : true;

/** The build flag of `push` of a plain scene and `back` (undefined in tests and plain Node: on). */
export const HISTORY: boolean =
  typeof __GWEN_SCENE_HISTORY__ !== "undefined" ? __GWEN_SCENE_HISTORY__ : true;

/** The build flag of `preload` and `onPreload()` (undefined in tests and plain Node: on). */
export const PRELOAD: boolean =
  typeof __GWEN_SCENE_PRELOAD__ !== "undefined" ? __GWEN_SCENE_PRELOAD__ : true;

/** The build flag of `keepAlive` (undefined in tests and plain Node: on). */
export const KEEPALIVE: boolean =
  typeof __GWEN_SCENE_KEEPALIVE__ !== "undefined" ? __GWEN_SCENE_KEEPALIVE__ : true;

/** The build flag of `canEnter` guards (undefined in tests and plain Node: on). */
export const GUARDS: boolean =
  typeof __GWEN_SCENE_GUARDS__ !== "undefined" ? __GWEN_SCENE_GUARDS__ : true;
