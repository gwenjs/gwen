/** @file The build flag of scene navigation (undefined in tests and plain Node: on) and its error. */

export const NAV: boolean = typeof __GWEN_SCENE_NAV__ !== "undefined" ? __GWEN_SCENE_NAV__ : true;

/** The error of a use of a feature whose flag is off, built in `context/scope-halt`. */
export { featureOff } from "../../context/scope-halt.js";

/** The build flag of overlay scenes, `push` and `close` (undefined in tests and plain Node: on). */
export const STACK: boolean =
  typeof __GWEN_SCENE_STACK__ !== "undefined" ? __GWEN_SCENE_STACK__ : true;

/** The build flag of `push` of a plain scene and `back` (undefined in tests and plain Node: on). */
export const HISTORY: boolean =
  typeof __GWEN_SCENE_HISTORY__ !== "undefined" ? __GWEN_SCENE_HISTORY__ : true;

/** The build flag of `preload` and `onPreload()` (undefined in tests and plain Node: on). */
export const PRELOAD: boolean =
  typeof __GWEN_SCENE_PRELOAD__ !== "undefined" ? __GWEN_SCENE_PRELOAD__ : true;

/** The build flag of `keepAlive` (undefined in tests and plain Node: on), read in `context/scope-halt`. */
export { KEEPALIVE } from "../../context/scope-halt.js";

/** The build flag of `canEnter` guards (undefined in tests and plain Node: on). */
export const GUARDS: boolean =
  typeof __GWEN_SCENE_GUARDS__ !== "undefined" ? __GWEN_SCENE_GUARDS__ : true;
