// GWEN Engine Core — public API.
// Game-loop primitives live in subpaths:
//   @gwenjs/core/system  — defineSystem, onUpdate, useQuery, ...
//   @gwenjs/core/actor   — defineActor, onStart, onDestroy, definePrefab, ...
//   @gwenjs/core/scene   — defineScene, defineSceneRouter, ...
//   @gwenjs/core/tween   — useTween, useSequence, easing functions
// Framework bootstrap lives in @gwenjs/core/bootstrap, dev hot-reload in @gwenjs/core/hmr.

/// <reference path="./tween/runtime/tween-manager.ts" preserve="true" />
// The reference carries the `GwenProvides["tween:manager"]` augmentation owned by `tween/` into
// the declarations of this entry. A type-only import with no name is dropped from the `.d.ts`.
import { installDev } from "./dev-install.js";

export type {
  EntityId,
  ComponentType,
  ComponentAccessor,
  Vector2D,
  Color,
  EngineConfig,
} from "./types";

export { createEntityId, unpackEntityId } from "./types";

export { Types, defineComponent } from "./schema";
export type {
  SchemaType,
  ComponentSchema,
  SchemaLayout,
  InferSchemaType,
  InferComponent,
  ComponentDefinition,
  ComponentBody,
} from "./schema";

export { useHook, onCleanup, withCleanup, defineHooks } from "./hooks";
export { reportRejectedHook } from "./hooks/report-rejected-hook";
export type { GwenHookable, HookHandlerMap, InferHooks } from "./hooks";

export { emit } from "./hooks";

export { createEngine, setupGwen } from "./engine/engine-factory";
export {
  GwenPluginNotFoundError,
  GwenPluginDependencyError,
  GwenPluginExtensionApiError,
  GwenPluginShapeError,
  GwenPluginOptionsError,
  GwenPluginProvideError,
  GwenComponentLimitError,
  CoreErrorCodes,
  GwenWasmError,
  GwenWasmAbiError,
  GwenCoreAbiError,
  GwenWasmPanicError,
  GwenEngineStateError,
  GwenHookNameError,
  GwenSceneRouterError,
  GwenTransformRefError,
} from "./engine/engine-errors";
export type { GwenCoreGlueFactoryModule } from "./bridge/wasm-bridge-types";
export { GwenScenePreloadError } from "./scene/scene-preload-error";
export type {
  CoreWasmErrorCode,
  GwenEngineStateMethod,
  TransformRefInvalidReason,
} from "./engine/engine-errors";
export { GwenWasmMismatchError } from "./bridge/wasm-contract";
export type { GwenWasmMismatchReason } from "./bridge/wasm-contract";
export { EngineMemory } from "./engine/engine-memory";
export type {
  MemoryView,
  MemoryViewArray,
  MemoryViewDescriptor,
  MemoryViewType,
} from "@gwenjs/schema";
export { createErrorBus } from "./engine/error-bus";
export { GwenConfigError, GwenActorError, ActorErrorCodes } from "./errors";

export type { GwenDisposable } from "@gwenjs/schema";
export type { GwenEngine } from "./engine/types/engine";
export type {
  EngineStateChangePayload,
  GwenEngineState,
  GwenEngineStateChangeReason,
  GwenPlugin,
  GwenProvides,
  GwenWasmModules,
  GwenEngineOptions,
  EngineStats,
  EngineCapacity,
  EngineFrame,
  EngineFramePhaseMs,
  WasmModuleHandle,
  WasmModuleOptions,
  EngineErrorBus,
  PlacementBridge,
  PluginErrorContext,
} from "./engine/engine-types";
export type {
  GwenExtensionApiMismatch,
  GwenPluginNotFoundErrorOptions,
} from "./engine/engine-errors";
export type { WasmMemoryRegion } from "@gwenjs/schema";
export type { WasmMemoryOptions, WasmChannelOptions } from "./engine/wasm-module-handle";
export type { WasmRegionView, WasmRingBuffer } from "./engine/wasm-module-handle";

export { createLogger, GwenLogger, consoleLogProvider } from "./logger/index";
export type { CreateLoggerOptions, IGwenLogger } from "./logger/index";

export type { GwenRuntimeHooks, EngineErrorPayload } from "./engine/runtime-hooks";

export { GwenContextError, withAsyncContext } from "./engine/context";
export { useEngine, asFullEngine } from "./engine/engine-local";
export { createEngineLocal } from "./engine/engine-local";
export { isEntityDormant } from "./engine/entity-dormancy";
export type { EngineLocal } from "./engine/engine-local";

export type { WasmBridge, CoreVariant } from "./bridge/wasm-bridge";

export type { MemoryRegion } from "./bridge/shared-memory";
export { FLAG_TELEPORT } from "./bridge/shared-memory";

installDev();
