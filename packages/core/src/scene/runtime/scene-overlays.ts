/** @file The overlay stack of one engine: what each open overlay covers, and the one `overlay` hold. */

import type { GwenSceneName, GwenSceneOptions, SceneStackEntry } from "@gwenjs/schema";
import type { SceneOverlayKind } from "@gwenjs/schema";
import type { requireEngine } from "../../engine/context";
import { unwrapEngine } from "../../engine/engine-local.js";
import type { SceneInstance } from "./scene-instances";

type SceneEngine = ReturnType<typeof requireEngine>;

/** The overlay stack of each engine that took a hold, for `releaseHold`. */
const stacks = new WeakMap<object, OverlayStack>();

/** How many overlays are open at most, the base scene not counted. */
export const MAX_OVERLAYS = 8;

/** An open overlay: its instance, its kind and the options its scene was defined with. */
export interface Overlay {
  readonly instance: SceneInstance;
  readonly kind: SceneOverlayKind;
  readonly options: GwenSceneOptions;
}

/** The open overlays of an engine, bottom first, and the release of the hold they share. */
export interface OverlayStack {
  readonly list: Overlay[];
  /** The release of the hold `overlay`, or null while no modal is open. */
  hold: (() => void) | null;
}

/** True when a modal sits above the scene at `index` (the base is -1). */
function modalAbove(list: readonly Overlay[], index: number, incoming?: SceneOverlayKind): boolean {
  return incoming === "modal" || list.some((overlay, at) => at > index && overlay.kind === "modal");
}

/** The names of the live scenes, bottom first. `base` is the scene in place, or null. */
export function stackNames(base: GwenSceneName | null, stack: OverlayStack): GwenSceneName[] {
  const names = stack.list.map((overlay) => overlay.instance.name);
  return base === null ? names : [base, ...names];
}

/** The live scenes with their kind and state, bottom first. None while no base scene is in. */
export function entriesOf(
  base: GwenSceneName | null,
  baseOptions: GwenSceneOptions,
  stack: OverlayStack,
): SceneStackEntry[] {
  if (base === null) return [];
  return [
    {
      name: base,
      kind: "scene",
      state: modalAbove(stack.list, -1) ? "covered" : "active",
      options: baseOptions,
    },
    ...stack.list.map(
      (overlay, at): SceneStackEntry => ({
        name: overlay.instance.name,
        kind: overlay.kind,
        state: modalAbove(stack.list, at) ? "covered" : "active",
        options: overlay.options,
      }),
    ),
  ];
}

/**
 * Cover every scene under a modal and take or free the hold `overlay`: one hold while at least one
 * modal is open, none otherwise. A scene that nothing covers runs again. `incoming` is the kind of
 * an overlay about to enter: a modal covers every scene already in, before it is in the stack.
 */
export function syncOverlays(
  engine: SceneEngine,
  base: SceneInstance | null,
  stack: OverlayStack,
  incoming?: SceneOverlayKind,
): void {
  base?.scope._halt(modalAbove(stack.list, -1, incoming) ? 1 : 0);
  stack.list.forEach((overlay, at) => {
    overlay.instance.scope._halt(modalAbove(stack.list, at, incoming) ? 1 : 0);
  });
  const modal = modalAbove(stack.list, -1, incoming);
  if (modal && stack.hold === null) {
    stack.hold = engine.time.holdSimulation("overlay");
    stacks.set(unwrapEngine(engine), stack);
  }
  if (!modal && stack.hold !== null) {
    stack.hold();
    stack.hold = null;
  }
}

/** Free the hold `overlay` of `engine`, once: `engine.stop()` ends every modal. */
export function releaseHold(engine: SceneEngine): void {
  const stack = stacks.get(unwrapEngine(engine));
  const hold = stack?.hold;
  if (stack === undefined || hold === null || hold === undefined) return;
  stack.hold = null;
  hold();
}
