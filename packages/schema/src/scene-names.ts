/**
 * Scene names discovered from `src/scenes/`.
 *
 * Augmented only by the generated `.gwen/types/scenes.d.ts`.
 * Fix: add a file under `src/scenes/` that exports this scene.
 */
export interface GwenSceneRegistry {}

/**
 * Names of the scenes defined as overlays (`overlay` in their options).
 *
 * Augmented only by the generated `.gwen/types/scenes.d.ts`, with the same keys the scene
 * has in {@link GwenSceneRegistry}. `replace` refuses these names; `push` accepts them.
 */
export interface GwenSceneOverlays {}

/**
 * A scene name.
 *
 * `string` while {@link GwenSceneRegistry} has no keys (library and test code).
 * Otherwise the keys of that registry.
 */
export type GwenSceneName = [keyof GwenSceneRegistry] extends [never]
  ? string
  : keyof GwenSceneRegistry & string;

/** The names of the overlay scenes: the keys of {@link GwenSceneOverlays}. `never` when there are none. */
export type GwenOverlaySceneName = keyof GwenSceneOverlays & string;
