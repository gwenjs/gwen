// packages/core/src/scene/index.ts
// Scope: scene definition only. The scene runtime is re-exported by `../scene-entry.ts`.
// Actor, prefab, layout, and emit exports live in @gwenjs/core/actor.
export { defineScene } from "./runtime/define-scene";
export { deny, redirect } from "./runtime/scene-guard";
export { useOwnerScene, useScenes } from "./runtime/use-scenes";
export type {
  SceneDefinition,
  SceneFactory,
  SceneOptions,
  SceneOptionsRefusal,
  SceneRegistry,
  SceneSelf,
} from "./runtime/define-scene";

export {
  useSystem,
  onEnter,
  onExit,
  onPreload,
  onTransitionExit,
  onTransitionEnter,
} from "./runtime/scene-context";
export type { SystemHandle } from "./runtime/system-handle";
