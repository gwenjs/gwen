/**
 * @file RFC-005 — Typed error classes for @gwenjs/core
 *
 * Central module for all engine-level error types.
 * Import from here in plugin packages and application code.
 */

export { GwenTransformRefError } from "./core/error-classes/transform";
export { GwenContextError } from "./engine/context";
export { GwenPluginNotFoundError } from "./core/error-classes/plugin";
export { GwenConfigError } from "./engine/config-error.js";
export { GwenWasmError, GwenWasmAbiError, GwenWasmPanicError } from "./core/error-classes/wasm";
export { GwenActorError } from "./core/error-classes/actor";
export { ActorErrorCodes, CoreErrorCodes } from "./errors.generated.js";
export type { CoreWasmErrorCode } from "./core/error-classes/wasm";
