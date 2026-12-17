/**
 * @file The scene navigator of one engine: a request queue, `replace` and the overlays (`push`,
 * `back`, `close`). A request waits in one pending slot and runs at the next microtask, or at the end of the frame when it was asked inside
 * one; one move runs at a time and the last request wins. An identical request shares the promise
 * of the one pending or running. A request on a stopping or stopped engine resolves `stopped`.
 */

import { GwenError } from "@gwenjs/schema";
import type {
  GwenSceneName,
  GwenSceneNavigator,
  NavigationRefusal,
  NavigationResult,
} from "@gwenjs/schema";
import type { requireEngine } from "../../engine/context";
import { setAfterFrame } from "../../context/scope-halt.js";
import { readInFrame } from "../../engine/engine-internals.js";
import { unwrapEngine } from "../../engine/engine-local.js";
import { CoreErrorCodes } from "../../errors.generated.js";
import { isRecord } from "../../utils/guards.js";
import type { SceneFactory } from "./define-scene";
import { sameParams } from "./scene-compare";
import { featureOff, STACK } from "./scene-flags";
import { createInstance, enterInstance, leaveInstance, reportFailure } from "./scene-instances";
import type { SceneInstance } from "./scene-instances";
import {
  createOverlayStack,
  entriesOf,
  MAX_OVERLAYS,
  stackNames,
  syncOverlays,
} from "./scene-overlays";
import type { Overlay, OverlayStack } from "./scene-overlays";

type SceneEngine = ReturnType<typeof requireEngine>;
type Params = Record<string, unknown> | undefined;

/** What a request asks for. `back` names no scene: its `name` is empty. */
type Verb = "replace" | "push" | "back" | "close";

interface Request {
  readonly verb: Verb;
  readonly name: GwenSceneName;
  readonly params: Params;
  /** The option `clearHistory`; a missing one is false. */
  readonly clearHistory: boolean;
  readonly promise: Promise<NavigationResult>;
  readonly resolve: (result: NavigationResult) => void;
  readonly reject: (error: unknown) => void;
}

/** The history entry: the scene last entered and the params it got. It outlives a failed rollback. */
interface Entry {
  readonly name: GwenSceneName;
  readonly params: Params;
}

interface Navigation {
  readonly engine: SceneEngine;
  readonly scenes: Map<GwenSceneName, SceneFactory>;
  /** The scene in place, or null while none is entered. */
  current: SceneInstance | null;
  /** The open overlays over it, and their hold. */
  readonly overlays: OverlayStack;
  /** The last good entry. Set when a scene is in, kept while the target enters, cleared by a failed leave. */
  entry: Entry | null;
  leaving: GwenSceneName | null;
  pending: Request | null;
  running: Request | null;
}

const SUPERSEDED: NavigationResult = { ok: false, reason: "superseded" };
const STOPPED: NavigationResult = { ok: false, reason: "stopped" };

/** True once `engine.stop()` started: a navigation is refused from then on. */
function isStopped(nav: Navigation): boolean {
  const { state } = nav.engine;
  return state === "stopping" || state === "stopped";
}

/** True while a frame of the engine runs: the after-frame call drains then, not a microtask. */
function inFrame(nav: Navigation): boolean {
  return readInFrame(unwrapEngine(nav.engine));
}

function unknownScene(nav: Navigation, name: GwenSceneName): GwenError {
  const known = nav.scenes.size === 0 ? "none" : [...nav.scenes.keys()].join(", ");
  return new GwenError(
    CoreErrorCodes.SCENE_UNKNOWN,
    `Scene "${name}" is not registered. Known scenes: ${known}.`,
    { composable: "replace" },
  );
}

/** Leave `from`. A failed leave clears the history entry: there is nothing to go back to. */
async function leaveScene(nav: Navigation, from: SceneInstance): Promise<void> {
  const { engine } = nav;
  await engine.hooks.callHook("scene:beforeLeave", from.name);
  try {
    try {
      await leaveInstance(engine, from);
    } finally {
      nav.current = null; // destroyed or not, it is never left a second time
    }
    await engine.hooks.callHook("scene:leave", from.name);
  } catch (error) {
    nav.entry = null;
    throw error;
  }
}

/** Make an instance of `scene` and enter it. A factory that throws is reported like an `onEnter`. */
async function enterScene(
  nav: Navigation,
  scene: SceneFactory,
  from: GwenSceneName | null,
  params: Params,
): Promise<SceneInstance> {
  const { engine } = nav;
  let instance: SceneInstance;
  try {
    instance = engine.run(() => createInstance(engine, scene));
  } catch (error) {
    await reportFailure(engine, scene.sceneName, error);
    throw error;
  }
  await enterInstance(engine, instance, from, params);
  return instance;
}

/**
 * The target failed to enter: enter `previous` again as a fresh instance, with its own params and
 * `info.from` the failed scene. Never throws. A rollback that fails is reported by `enterScene`:
 * no scene is in then, and the history entry stays.
 */
async function rollback(nav: Navigation, previous: Entry | null, failed: GwenSceneName) {
  const scene = previous === null ? undefined : nav.scenes.get(previous.name);
  if (previous === null || scene === undefined) return;
  try {
    nav.current = await enterScene(nav, scene, failed, previous.params);
  } catch {
    return; // already reported once, by `enterScene`
  }
  try {
    await nav.engine.hooks.callHook("scene:enter", previous.name, previous.params);
  } catch (error) {
    nav.engine.logger
      .child("scene-setup")
      .error("a scene:enter handler threw after a rollback", { error: String(error) });
  }
}

/**
 * Leave the scene in place, then enter the target, under the hold `navigation`. The history entry
 * stays until the target is in. A target that fails puts the previous scene back and rejects with
 * its error. A failed leave is not rolled back.
 */
async function replaceScene(nav: Navigation, request: Request): Promise<NavigationResult> {
  const scene = nav.scenes.get(request.name);
  if (scene === undefined) throw unknownScene(nav, request.name);
  const { engine } = nav;
  const from = nav.current;
  const previous = from === null ? null : nav.entry;
  const release = engine.time.holdSimulation("navigation");
  nav.leaving = from?.name ?? null;
  try {
    await closeAllOverlays(nav);
    if (from !== null) await leaveScene(nav, from);
    try {
      nav.current = await enterScene(nav, scene, nav.leaving, request.params);
      nav.entry = { name: request.name, params: request.params };
    } catch (error) {
      await rollback(nav, previous, request.name);
      throw error;
    }
  } finally {
    nav.leaving = null;
    release();
  }
  await engine.hooks.callHook("scene:enter", request.name, request.params);
  return { ok: true, scene: request.name, from: from?.name ?? null };
}

/** The names of the live scenes, bottom first. */
function liveNames(nav: Navigation): GwenSceneName[] {
  return stackNames(nav.current?.name ?? null, nav.overlays);
}

/** The live scenes with their kind and state, bottom first. */
function liveEntries(nav: Navigation) {
  const base = nav.current;
  const options = base === null ? undefined : nav.scenes.get(base.name)?.options;
  return entriesOf(
    base === null ? null : { name: base.name, options: options ?? {} },
    nav.overlays,
  );
}

/** Tell `scene:stack` that an overlay opened or closed. */
async function emitStack(nav: Navigation): Promise<void> {
  await nav.engine.hooks.callHook("scene:stack", liveNames(nav), liveEntries(nav));
}

/** Leave `overlay`: the hooks around its exit, its exit, its destruction. It never stays in the stack. */
async function leaveOverlay(nav: Navigation, overlay: Overlay): Promise<void> {
  const { engine, overlays } = nav;
  try {
    await engine.hooks.callHook("scene:beforeLeave", overlay.instance.name);
    await leaveInstance(engine, overlay.instance);
    await engine.hooks.callHook("scene:leave", overlay.instance.name);
  } finally {
    const at = overlays.list.indexOf(overlay);
    if (at !== -1) overlays.list.splice(at, 1);
    syncOverlays(engine, nav.current, overlays);
  }
}

/** Close every overlay, the top one first. The first failure stops the loop and is rethrown. */
async function closeAllOverlays(nav: Navigation): Promise<void> {
  for (
    let top = nav.overlays.list[nav.overlays.list.length - 1];
    top !== undefined;
    top = nav.overlays.list[nav.overlays.list.length - 1]
  ) {
    await leaveOverlay(nav, top);
  }
}

function refusal(reason: NavigationRefusal, message?: string): NavigationResult {
  return message === undefined ? { ok: false, reason } : { ok: false, reason, message };
}

/**
 * Open the overlay `request.name` over the top scene, under the hold `navigation`. A modal covers
 * the scenes below it and takes the hold `overlay` once it is in. An overlay that fails to enter
 * leaves the stack as it was and rejects with its error.
 */
async function pushOverlay(nav: Navigation, request: Request): Promise<NavigationResult> {
  const scene = nav.scenes.get(request.name);
  if (scene === undefined) throw unknownScene(nav, request.name);
  const kind = scene.options?.overlay;
  const { engine, overlays } = nav;
  if (kind === undefined) return refusal("denied", "push is not available yet");
  if (nav.current === null) return refusal("denied", "push needs a scene in place");
  if (overlays.list.some((overlay) => overlay.instance.name === request.name)) {
    return refusal("already-open");
  }
  if (overlays.list.length >= MAX_OVERLAYS) {
    return refusal("too-deep");
  }
  const from = overlays.list[overlays.list.length - 1]?.instance.name ?? nav.current.name;
  const release = engine.time.holdSimulation("navigation");
  try {
    const instance = await enterScene(nav, scene, from, request.params);
    overlays.list.push({ instance, kind, options: scene.options ?? {} });
    syncOverlays(engine, nav.current, overlays);
  } finally {
    release();
  }
  await engine.hooks.callHook("scene:enter", request.name, request.params);
  return { ok: true, scene: request.name, from };
}

/** Close `overlay`, under the hold `navigation`. The result names the scene on top and the one closed. */
async function closeOverlay(nav: Navigation, overlay: Overlay): Promise<NavigationResult> {
  const { engine, overlays } = nav;
  const closed = overlay.instance.name;
  const release = engine.time.holdSimulation("navigation");
  try {
    await leaveOverlay(nav, overlay);
  } finally {
    release();
  }
  return {
    ok: true,
    scene: overlays.list[overlays.list.length - 1]?.instance.name ?? nav.current?.name ?? closed,
    from: closed,
  };
}

/** The names of the open overlays, bottom first. */
function overlayNames(nav: Navigation): string {
  return nav.overlays.list.map((overlay) => overlay.instance.name).join("\n");
}

/**
 * Run `move`, then tell `scene:stack` when the open overlays are not the ones from before it.
 * A move that fails tells it too, as the stack may have changed before the failure: the error
 * of the move is the one that rejects, a `scene:stack` handler that throws then is logged.
 */
async function emittingStack(
  nav: Navigation,
  move: () => Promise<NavigationResult>,
): Promise<NavigationResult> {
  const before = overlayNames(nav);
  let result: NavigationResult;
  try {
    result = await move();
  } catch (error) {
    if (overlayNames(nav) !== before) {
      try {
        await emitStack(nav);
      } catch (hookError) {
        nav.engine.logger
          .child("scene-setup")
          .error("a scene:stack handler threw after a failed move", { error: String(hookError) });
      }
    }
    throw error;
  }
  if (overlayNames(nav) !== before) await emitStack(nav);
  return result;
}

/** Run one request: `replace`, or a move of the overlay stack. */
function runRequest(nav: Navigation, request: Request): Promise<NavigationResult> {
  const { list } = nav.overlays;
  switch (request.verb) {
    case "replace":
      return emittingStack(nav, () => replaceScene(nav, request));
    case "push":
      return emittingStack(nav, () => pushOverlay(nav, request));
    case "back": {
      const top = list[list.length - 1];
      return top === undefined
        ? Promise.resolve(refusal("empty-history"))
        : emittingStack(nav, () => closeOverlay(nav, top));
    }
    case "close": {
      const overlay = list.find((open) => open.instance.name === request.name);
      return overlay === undefined
        ? Promise.resolve(refusal("not-open"))
        : emittingStack(nav, () => closeOverlay(nav, overlay));
    }
  }
}

/**
 * Run the pending request when none runs, then look at the next one. Extra calls do nothing. A
 * frame in flight keeps the request: the after-frame call drains it. A stopped engine refuses it.
 */
function drain(nav: Navigation): void {
  const request = nav.pending;
  if (nav.running !== null || request === null || inFrame(nav)) return;
  nav.pending = null;
  if (isStopped(nav)) {
    request.resolve(STOPPED);
    return;
  }
  nav.running = request;
  // Free the slot before the caller wakes: a call made right after the await is a new request.
  const settle = (): void => {
    nav.running = null;
    queueMicrotask(() => drain(nav));
  };
  void runRequest(nav, request).then(
    (result) => {
      settle();
      request.resolve(result);
    },
    (error: unknown) => {
      settle();
      request.reject(error);
    },
  );
}

function same(a: Request, b: Pick<Request, "verb" | "name" | "params" | "clearHistory">): boolean {
  return (
    a.verb === b.verb &&
    a.name === b.name &&
    a.clearHistory === b.clearHistory &&
    sameParams(a.params, b.params)
  );
}

/** Queue the call, or give back the promise of an identical one pending or running. */
function submit(
  nav: Navigation,
  verb: Verb,
  name: GwenSceneName,
  params: Params,
  clearHistory: boolean,
): Promise<NavigationResult> {
  const { pending, running } = nav;
  const ask = { verb, name, params, clearHistory };
  if (pending !== null && same(pending, ask)) return pending.promise;
  if (pending === null && running !== null && same(running, ask)) return running.promise;
  pending?.resolve(SUPERSEDED);
  let resolve: Request["resolve"] = () => {};
  let reject: Request["reject"] = () => {};
  const promise = new Promise<NavigationResult>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  nav.pending = { ...ask, promise, resolve, reject };
  if (!inFrame(nav)) queueMicrotask(() => drain(nav));
  return promise;
}

/** A name asked of a verb: refused at once when the scene is unknown, or the feature is off. */
function checkAsk(nav: Navigation, verb: Verb, name: GwenSceneName): Promise<never> | null {
  if (!STACK && (verb === "push" || verb === "close")) {
    return Promise.reject(featureOff("sceneStack", `${verb}()`, verb));
  }
  if (!nav.scenes.has(name)) return Promise.reject(unknownScene(nav, name));
  const overlay = nav.scenes.get(name)?.options?.overlay !== undefined;
  if (verb === "replace" && overlay) {
    return Promise.reject(
      new GwenError(
        CoreErrorCodes.SCENE_REPLACE_OVERLAY,
        `"${name}" is an overlay. Open it with push().`,
        { composable: "replace" },
      ),
    );
  }
  return null;
}

export interface SceneNavigation {
  readonly navigator: GwenSceneNavigator;
  readonly scenes: Map<GwenSceneName, SceneFactory>;
}

const navigations = new WeakMap<object, SceneNavigation>();

/** The navigation of `engine`, made and provided as the service `scenes` on the first call. */
export function navigationOf(engine: SceneEngine): SceneNavigation {
  const key = unwrapEngine(engine);
  const known = navigations.get(key);
  if (known !== undefined) return known;
  const nav: Navigation = {
    engine,
    scenes: new Map(),
    current: null,
    overlays: createOverlayStack(),
    entry: null,
    leaving: null,
    pending: null,
    running: null,
  };
  const navigator: GwenSceneNavigator = {
    get entries() {
      return liveEntries(nav);
    },
    kept: 0,
    get current() {
      return nav.current?.name ?? nav.leaving;
    },
    get stack() {
      return liveNames(nav);
    },
    get history() {
      return nav.entry === null ? [] : [nav.entry.name];
    },
    // The public signature is a typed rest tuple per scene: read it as loose arguments here.
    replace(name: GwenSceneName, ...args: readonly unknown[]) {
      const [params, options] = args;
      const clearHistory = isRecord(options) && options.clearHistory === true;
      return (
        checkAsk(nav, "replace", name) ??
        submit(nav, "replace", name, isRecord(params) ? params : undefined, clearHistory)
      );
    },
    push(name: GwenSceneName, ...args: readonly unknown[]) {
      const [params] = args;
      return (
        checkAsk(nav, "push", name) ??
        submit(nav, "push", name, isRecord(params) ? params : undefined, false)
      );
    },
    back: () => submit(nav, "back", "", undefined, false),
    close: (name: GwenSceneName) =>
      checkAsk(nav, "close", name) ?? submit(nav, "close", name, undefined, false),
  };
  // Made once: a frame of this engine calls it at its end and allocates only when a request waits.
  setAfterFrame(key, () => {
    if (nav.pending !== null) queueMicrotask(() => drain(nav));
  });
  const navigation: SceneNavigation = { navigator, scenes: nav.scenes };
  navigations.set(key, navigation);
  engine.provide("scenes", navigator);
  return navigation;
}
