/**
 * @gwenjs/core/testing — real WASM engine harness.
 *
 * No semver guarantee. Do not import this from production code.
 * The entry does not pull vitest into the runtime bundle.
 * `createRealEngine` reads the wasm artifacts with `node:fs`. Node and jsdom can import this file. A browser test runner cannot.
 */

import { installDev } from "./dev-install.js";
export { createRealEngine, resetAutoFallbackLog } from "./testing/create-real-engine";
export { isFrameBudgetAdvisory } from "./testing/is-frame-budget-advisory";
export type { CreateRealEngineOptions, RealEngineHandle } from "./testing/create-real-engine";
export { setActiveEngine, clearActiveEngine } from "./testing/active-engine";
export { measureAllocations } from "./testing/measure-allocations";
export type { AllocationReport, MeasureAllocOptions } from "./testing/measure-allocations";
export { NO_MEMORY_WASM, wasmDataUrl } from "./testing/wasm-fixtures";
export { wasmArtifactPath, wasmArtifactDir, nodeArtefactUrls } from "./testing/wasm-artifacts";
export { computeSchemaLayout } from "./schema";
export type { SchemaLayout } from "./schema";
export { componentRegistryFor } from "./engine/engine-component-registry";
export { setEntityDormant } from "./engine/engine-internals";
export { WasmBridgeImpl } from "./bridge/wasm-bridge";
export { invalidateWasmModule } from "./bridge/wasm-module-cache";
export { createDisposable } from "./disposable";
export { StringPoolManager } from "./utils/string-pool";
export {
  FRAME_LOOP_BOX_HALF,
  FRAME_LOOP_MAX_ENTITIES,
  measureFrameLoop,
} from "./testing/frame-loop-scene";
export type { FrameScene } from "./testing/frame-loop-scene";
export { startScenes } from "./scene/runtime/scene-setup";
export type { SceneManifestRegistry } from "./scene/runtime/scene-setup";
export { hotReplaceActor, hotReplaceScene } from "./hmr/index";

installDev();
