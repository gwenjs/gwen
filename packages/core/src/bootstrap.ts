/**
 * @gwenjs/core/bootstrap — no semver guarantee.
 * Framework packages and generated code only. Re-exports, nothing else.
 */

import { installDev } from "./dev-install.js";
export { executeAsync } from "./engine/context";
export { holdWhenHidden } from "./engine/hold-when-hidden";
export type { VisibilitySource } from "./engine/hold-when-hidden";
export { WasmBridgeImpl } from "./bridge/wasm-bridge";
export { SceneEnginePlugin } from "./scene/engine-plugin";
export { startScenes } from "./scene/runtime/scene-setup";
export { runScenePreload } from "./scene/run-scene-preload";
export { TweenPlugin } from "./tween/engine-plugin";
export type { TweenPluginOptions } from "./tween/engine-plugin";
export { sceneRuntimeOf } from "./scene/runtime/scene-hot";
export { registerSceneHandles } from "./hmr/scene-handles";

installDev();
