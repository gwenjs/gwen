/**
 * @file The scene navigator of one engine: a request queue and `replace`. A request waits in one
 * pending slot and runs at the next microtask, or at the end of the frame when it was asked inside
 * one; one move runs at a time and the last request wins. An identical request shares the promise
 * of the one pending or running. A request on a stopping or stopped engine resolves `stopped`.
 */

import { GwenError } from "@gwenjs/schema";
import type { GwenSceneName, GwenSceneNavigator, NavigationResult } from "@gwenjs/schema";
import type { requireEngine } from "../../engine/context";
import { setAfterFrame } from "../../context/scope-halt.js";
import { readInFrame } from "../../engine/engine-internals.js";
import { unwrapEngine } from "../../engine/engine-local.js";
import { CoreErrorCodes } from "../../errors.generated.js";
import { isRecord } from "../../utils/guards.js";
import type { SceneFactory } from "./define-scene";
import { sameParams } from "./scene-compare";
import { createInstance, enterInstance, leaveInstance, reportFailure } from "./scene-instances";
import type { SceneInstance } from "./scene-instances";

type SceneEngine = ReturnType<typeof requireEngine>;
type Params = Record<string, unknown> | undefined;

interface Request {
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
  void replaceScene(nav, request)
    .then(request.resolve, request.reject)
    .finally(() => {
      nav.running = null;
      queueMicrotask(() => drain(nav));
    });
}

function same(a: Request, b: Pick<Request, "name" | "params" | "clearHistory">): boolean {
  return a.name === b.name && a.clearHistory === b.clearHistory && sameParams(a.params, b.params);
}

/** Queue the call, or give back the promise of an identical one pending or running. */
function submit(
  nav: Navigation,
  name: GwenSceneName,
  params: Params,
  clearHistory: boolean,
): Promise<NavigationResult> {
  if (!nav.scenes.has(name)) return Promise.reject(unknownScene(nav, name));
  const { pending, running } = nav;
  const ask = { name, params, clearHistory };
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

function denied(verb: string): Promise<NavigationResult> {
  return Promise.resolve({ ok: false, reason: "denied", message: `${verb} is not available yet` });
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
    entry: null,
    leaving: null,
    pending: null,
    running: null,
  };
  const stackNames = (): GwenSceneName[] => (nav.current === null ? [] : [nav.current.name]);
  const navigator: GwenSceneNavigator = {
    entries: [],
    kept: 0,
    get current() {
      return nav.current?.name ?? nav.leaving;
    },
    get stack() {
      return stackNames();
    },
    get history() {
      return nav.entry === null ? [] : [nav.entry.name];
    },
    // The public signature is a typed rest tuple per scene: read it as loose arguments here.
    replace(name: GwenSceneName, ...args: readonly unknown[]) {
      const [params, options] = args;
      const clearHistory = isRecord(options) && options.clearHistory === true;
      return submit(nav, name, isRecord(params) ? params : undefined, clearHistory);
    },
    push: () => denied("push"),
    back: () => denied("back"),
    close: () => denied("close"),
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
