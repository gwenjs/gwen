/**
 * @file SceneRegistrar — the service interface for registering plugins with
 * the active scene context.
 *
 * `useActor()` and `useActorPool()` use this service instead of importing
 * directly from `scene-context.ts`, breaking the actor→scene coupling.
 *
 * The scene module provides the service via `engine.provide(SCENE_REGISTRAR_KEY, impl)`.
 *
 * @module
 */

export type { SceneRegistrar } from "../../actor/runtime/scene-registrar-key.js";
