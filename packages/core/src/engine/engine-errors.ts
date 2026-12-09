/**
 * @file Engine error types and error codes.
 *
 * Pure type/class definitions with no runtime
 * engine dependencies. Safe to import without pulling in the full engine module.
 */

// The constants and the engine code list are generated from packages/core/errors.table.json.
export { ActorErrorCodes, CoreErrorCodes } from "../errors.generated.js";

export { GwenTransformRefError } from "../core/error-classes/transform";
export type {
  TransformReaderKind,
  TransformRefInvalidReason,
} from "../core/error-classes/transform";

export {
  GwenPluginDependencyError,
  GwenPluginExtensionApiError,
  GwenPluginNotFoundError,
  GwenPluginOptionsError,
  GwenPluginProvideError,
  GwenPluginShapeError,
} from "../core/error-classes/plugin";
export type {
  GwenExtensionApiMismatch,
  GwenPluginNotFoundErrorOptions,
} from "../core/error-classes/plugin";
export {
  GwenCoreAbiError,
  GwenWasmAbiError,
  GwenWasmError,
  GwenWasmPanicError,
  isCoreWasmErrorCode,
  toSentence,
} from "../core/error-classes/wasm";
export type { CoreWasmErrorCode } from "../core/error-classes/wasm";
export { GwenComponentLimitError } from "../core/error-classes/component";
export { GwenEngineStateError } from "../core/error-classes/engine-state";
export type { GwenEngineStateMethod } from "../core/error-classes/engine-state";
export { GwenActorError } from "../core/error-classes/actor";
export { GwenHookNameError } from "../core/error-classes/hooks";
export { GwenSceneRouterError } from "../core/error-classes/scene-router";
