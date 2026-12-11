/**
 * Names of plugins built by public factories.
 * Members: `CameraCorePlugin` (`packages/camera-core/src/camera-core-plugin.ts:56`),
 * the render host (`packages/renderer-core/src/render-host-plugin.ts:55`), the screen
 * plugin (`packages/renderer-core/src/screen-plugin.ts:56`), and the scene plugin
 * `createRealEngine({ scenes: true })` installs
 * (`packages/core/src/testing/create-real-engine.ts:93`,
 * `packages/core/src/scene/engine-plugin.ts:113`).
 * `gwen:tween` is not a member. `TweenPlugin` is not a public factory
 * (`packages/core/src/bootstrap.ts:10`), and no official plugin should name it.
 */
export const FRAMEWORK_PLUGIN_NAMES: readonly string[] = Object.freeze([
  "camera-core",
  "gwen:scene",
  "gwen:screen",
  "gwen:viewports",
]);
