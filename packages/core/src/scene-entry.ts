/**
 * @file `@gwenjs/core/scene` entry. Re-exports `scene/` and the scene router, and installs the
 * dev side before any user code runs.
 *
 * The router sits in a higher layer than `scene/`, so `scene/index.ts` cannot re-export it.
 *
 * @module
 */

import { installDev } from "./dev-install.js";

export * from "./scene/index.js";
export { defineSceneRouter, useSceneRouter } from "./router/index.js";
export type {
  RouteConfig,
  SceneRouterOptions,
  SceneRouterDefinition,
  SceneRouterHandle,
  EventsOf,
  StatesOf,
  TransitionEffect,
  SceneInput,
} from "./router/index.js";

installDev();
