/**
 * @gwenjs/core/bootstrap — no semver guarantee, except `asyncContext`, `asyncEach` and
 * `executeAsync`, imported by published packages (`executeAsync` only by an older build's
 * output). They keep their shape until the next major: a new shape takes a new name.
 * The list is in `packages/vite/src/pipeline/built-imports.ts`.
 * Framework packages and generated code only. Re-exports, nothing else.
 */

import { installDev } from "./dev-install.js";
export { asyncContext, asyncEach, executeAsync } from "./engine/context";
export { holdWhenHidden } from "./engine/hold-when-hidden";
export type { VisibilitySource } from "./engine/hold-when-hidden";
export { WasmBridgeImpl } from "./bridge/wasm-bridge";
export { startScenes } from "./scene/runtime/scene-setup";
export { runScenePreload } from "./scene/run-scene-preload";
export { TweenPlugin } from "./tween/engine-plugin";
export type { TweenPluginOptions } from "./tween/engine-plugin";
export { sceneRuntimeOf } from "./scene/runtime/scene-hot";

installDev();
