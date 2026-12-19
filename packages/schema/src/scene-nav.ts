/**
 * Shared scene navigation types. Satellites take them from here, never from core.
 *
 * Error codes of the scene runtime, in `CoreErrorCodes`. This package only types them; the
 * runtime throws them:
 * - `CORE:SCENE_UNKNOWN`: a navigation named a scene that is not registered.
 * - `CORE:SCENE_REPLACE_OVERLAY`: `replace` (or a guard redirect) targeted an overlay scene.
 * - `CORE:SCENE_NAV_AWAIT_IN_HANDLER`: a navigation was awaited inside `onEnter` or `onExit`.
 * - `CORE:SCENE_KEEPALIVE_OVERLAY`: a scene sets both `keepAlive` and `overlay`.
 * - `CORE:SCENE_GUARD_LOOP`: `canEnter` guards redirected more than 8 times in one navigation.
 * - `CORE:FEATURE_DISABLED`: a feature was used while its build flag is off.
 */
import type { GwenOverlaySceneName, GwenSceneName } from "./scene-names.js";
import type { GwenSceneOptions } from "./scene-options.js";

/** `modal`: holds the simulation, stops the scenes below. `passthrough`: the game keeps running. */
export type SceneOverlayKind = "modal" | "passthrough";

/**
 * Params per scene. Augment it:
 * `declare module "@gwenjs/schema" { interface GwenSceneParams { Level: { index: number } } }`
 */
export interface GwenSceneParams {}

/** The params of scene `N`: its entry in `GwenSceneParams`, else a loose record. */
export type SceneParamsOf<N extends string> = N extends keyof GwenSceneParams
  ? GwenSceneParams[N]
  : Record<string, unknown> | undefined;

/** Arguments after the scene name: required when the scene declares required params. */
export type SceneParamsArgs<N extends string> = N extends keyof GwenSceneParams
  ? undefined extends GwenSceneParams[N]
    ? [params?: GwenSceneParams[N]]
    : [params: GwenSceneParams[N]]
  : [params?: Record<string, unknown>];

/** Why a navigation did nothing. */
export type NavigationRefusal =
  | "denied"
  | "superseded"
  | "stopped"
  | "empty-history"
  | "already-open"
  | "not-open"
  | "too-deep";

/** The one result of every navigation. Unknown scene and failures reject instead. */
export type NavigationResult =
  | { readonly ok: true; readonly scene: GwenSceneName; readonly from: GwenSceneName | null }
  | { readonly ok: false; readonly reason: NavigationRefusal; readonly message?: string };

/** Second argument of `onEnter`. */
export interface SceneEnterInfo {
  /** The scene left, or null at start. */
  readonly from: GwenSceneName | null;
  /** False when a kept instance (`keepAlive`) is entered again. */
  readonly fresh: boolean;
}

/** Argument of `onExit`. */
export interface SceneExitInfo {
  /** The scene entered next, or null at engine stop. */
  readonly to: GwenSceneName | null;
  /** True when the instance is kept (`keepAlive`) and will be entered again by `back()`. */
  readonly kept: boolean;
}

/** What `canEnter` returns. */
export type SceneGuardVerdict =
  | true
  | undefined
  | { readonly kind: "deny"; readonly message?: string }
  | {
      readonly kind: "redirect";
      readonly scene: GwenSceneName;
      readonly params?: Record<string, unknown>;
    };

/** Guard: runs before a scene is entered by `push`, `replace` or `back`. */
export type SceneGuard = (context: {
  readonly params: Record<string, unknown> | undefined;
  readonly from: GwenSceneName | null;
}) => SceneGuardVerdict | Promise<SceneGuardVerdict>;

/** Arguments of `replace` after the scene name. */
export type SceneReplaceArgs<N extends string> = [
  ...SceneParamsArgs<N>,
  options?: { readonly clearHistory?: boolean },
];

/** One live scene of the stack, bottom first. */
export interface SceneStackEntry {
  readonly name: GwenSceneName;
  /** `scene`: the base scene. Otherwise the kind of overlay. */
  readonly kind: "scene" | SceneOverlayKind;
  /** `covered`: under a modal overlay (its update phases are stopped). */
  readonly state: "active" | "covered";
  /** The options the scene was defined with, satellite keys included. */
  readonly options: GwenSceneOptions;
}

/**
 * Scene navigation. Game code gets it from `useScenes()`; a plugin from `engine.tryInject("scenes")`,
 * which is `undefined` until the scene runtime provides it.
 * Every call resolves with one `NavigationResult`. An unknown scene and a failure reject.
 */
export interface GwenSceneNavigator {
  /** The live scenes with their kind and state, bottom first. */
  readonly entries: readonly SceneStackEntry[];
  /** The scenes `back()` can return to, oldest first; the last one is the current scene. */
  readonly history: readonly GwenSceneName[];
  /** How many scenes of the history sleep (`keepAlive`). */
  readonly kept: number;
  /** The names of the scenes that sleep (`keepAlive`), oldest first. `kept` is its length. */
  readonly sleeping: readonly string[];
  /** The base scene, or null when none is entered. */
  readonly current: GwenSceneName | null;
  /** Base scene, then the open overlays. Bottom first. */
  readonly stack: readonly GwenSceneName[];
  /** Enter `name` in place of the current scene. Closes every overlay. An overlay name is a type error. */
  replace<N extends Exclude<GwenSceneName, GwenOverlaySceneName>>(
    name: N,
    ...args: SceneReplaceArgs<N>
  ): Promise<NavigationResult>;
  /** Open an overlay, or enter `name` and keep the current scene in the history. */
  push<N extends GwenSceneName>(name: N, ...args: SceneParamsArgs<N>): Promise<NavigationResult>;
  /** Close the top overlay, else go back one history entry. */
  back(): Promise<NavigationResult>;
  /** Close the overlay `name`, wherever it sits in the stack. `not-open` when it is not open. */
  close(name: GwenSceneName): Promise<NavigationResult>;
}
