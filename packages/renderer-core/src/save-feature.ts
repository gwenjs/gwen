/** @file The build feature `saveStorage` of this package: the storage of a game that gives none. */

declare global {
  /** The build has the default save storage. Undefined when no build defines it: on. */
  var __GWEN_SAVE_STORAGE__: boolean | undefined;
}

/** False in a build where no module uses `useSave`. */
export const SAVE_STORAGE: boolean =
  typeof __GWEN_SAVE_STORAGE__ !== "undefined" ? __GWEN_SAVE_STORAGE__ : true;
