/**
 * @file The guards `canEnter`: the verdict values `deny` and `redirect`, and the walk of the
 * redirects that runs before a scene is entered. Nothing is left, closed or held while it runs.
 */

import { GwenError } from "@gwenjs/schema";
import type { GwenSceneName, NavigationResult, SceneGuardVerdict } from "@gwenjs/schema";
import { CoreErrorCodes } from "../../errors.generated.js";
import type { SceneFactory } from "./define-scene";

type Params = Record<string, unknown> | undefined;

/** How many redirects one navigation follows; the next one rejects `CORE:SCENE_GUARD_LOOP`. */
export const MAX_REDIRECTS = 8;

/**
 * The verdict of a guard that refuses the scene: the navigation resolves `denied`, nothing changes.
 *
 * @param message Why, handed to the caller in the result.
 */
export function deny(message?: string): SceneGuardVerdict {
  return message === undefined ? { kind: "deny" } : { kind: "deny", message };
}

/**
 * The verdict of a guard that sends the navigation to another scene, entered the way the request
 * asked (`replace`, `push` or `back`), with its own guard run first.
 *
 * @param scene  The scene to enter instead.
 * @param params Its params; they reach its guard and its `onEnter`.
 */
export function redirect(
  scene: GwenSceneName,
  params?: Record<string, unknown>,
): SceneGuardVerdict {
  return params === undefined ? { kind: "redirect", scene } : { kind: "redirect", scene, params };
}

/** `CORE:SCENE_UNKNOWN`: `name` is not registered. */
export function unknownScene(
  scenes: ReadonlyMap<GwenSceneName, SceneFactory>,
  name: GwenSceneName,
): GwenError {
  const known = scenes.size === 0 ? "none" : [...scenes.keys()].join(", ");
  return new GwenError(
    CoreErrorCodes.SCENE_UNKNOWN,
    `Scene "${name}" is not registered. Known scenes: ${known}.`,
    { composable: "replace" },
  );
}

/** `CORE:SCENE_REPLACE_OVERLAY`: `name` is an overlay and the move cannot open it. */
export function replaceOverlay(name: GwenSceneName): GwenError {
  return new GwenError(
    CoreErrorCodes.SCENE_REPLACE_OVERLAY,
    `"${name}" is an overlay. Open it with push().`,
    { composable: "replace" },
  );
}

/** What the guards decided: the scene to enter and its params, or the refusal to hand back. */
export type Admission =
  | {
      readonly kind: "enter";
      readonly entry: { readonly name: GwenSceneName; readonly params: Params };
    }
  | { readonly kind: "denied"; readonly result: NavigationResult };

/**
 * Run the guard of `name`, then the guard of each scene it redirects to. `params` is what the
 * guard of the scene being judged gets, `from` the scene in place (the top overlay for an overlay).
 * A redirect from `replace` or `back` to an overlay rejects, and so does one to an unknown scene.
 *
 * @throws {GwenError} `CORE:SCENE_GUARD_LOOP` at the redirect past `MAX_REDIRECTS`.
 */
export async function admit(
  scenes: ReadonlyMap<GwenSceneName, SceneFactory>,
  verb: "replace" | "push" | "back",
  name: GwenSceneName,
  params: Params,
  from: GwenSceneName | null,
): Promise<Admission> {
  let entry = { name, params };
  for (let redirects = 0; ; redirects++) {
    const guard = scenes.get(entry.name)?.options?.canEnter;
    const verdict = guard === undefined ? true : await guard({ params: entry.params, from });
    if (verdict === true || verdict === undefined) return { kind: "enter", entry };
    if (verdict.kind === "deny") {
      const { message } = verdict;
      const result: NavigationResult =
        message === undefined
          ? { ok: false, reason: "denied" }
          : { ok: false, reason: "denied", message };
      return { kind: "denied", result };
    }
    if (redirects >= MAX_REDIRECTS) {
      throw new GwenError(
        CoreErrorCodes.SCENE_GUARD_LOOP,
        `canEnter redirected more than ${MAX_REDIRECTS} times, last to "${verdict.scene}".`,
        { composable: verb },
      );
    }
    const next = scenes.get(verdict.scene);
    if (next === undefined) throw unknownScene(scenes, verdict.scene);
    if (verb !== "push" && next.options?.overlay !== undefined) {
      throw replaceOverlay(verdict.scene);
    }
    entry = { name: verdict.scene, params: verdict.params };
  }
}
