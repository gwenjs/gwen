/**
 * @file The scene navigator of one engine: a request queue, `replace`, `push` and `back` (the
 * history of plain scenes, and the overlays). A request waits in one pending slot and runs at the
 * next microtask, or at the end of the frame when it was asked inside one; one move runs at a
 * time and the last request wins. An identical request shares the promise of the one pending or
 * running. A request on a stopping or stopped engine resolves `stopped`.
 */

import type {
  GwenSceneName,
  GwenSceneNavigator,
  NavigationRefusal,
  NavigationResult,
  SceneOverlayKind,
} from "@gwenjs/schema";
import type { requireEngine } from "../../engine/context";
import { setAfterFrame } from "../../context/scope-halt.js";
import { readInFrame } from "../../engine/engine-internals.js";
import { unwrapEngine } from "../../engine/engine-local.js";
import { isRecord } from "../../utils/guards.js";
import type { SceneFactory } from "./define-scene";
import { same } from "./scene-compare";
import { featureOff, GUARDS, HISTORY, KEEPALIVE, STACK } from "./scene-flags";
import { backTarget, commitMove } from "./scene-history";
import type { Entry, HistoryMove } from "./scene-history";
import { createInstance, enterInstance, leaveInstance, reportFailure } from "./scene-instances";
import type { SceneInstance } from "./scene-instances";
import { dropOrphans, forgetKeptOnStop, sleepingOf, sleepScene, wakeKept } from "./scene-kept";
import { discardBuilt, prepare, takeBuilt } from "./scene-preload";
import type { Built } from "./scene-preload";
import { admit, replaceOverlay, unknownScene } from "./scene-guard";
import { entriesOf, MAX_OVERLAYS, stackNames, syncOverlays } from "./scene-overlays";
import type { Overlay, OverlayStack } from "./scene-overlays";
import { handled, trapped, watchWait } from "./scene-await-trap";
import { transitionGate } from "./scene-transition";
import { hotTurn, hotWaits, registerHot } from "./scene-hot";

type SceneEngine = ReturnType<typeof requireEngine>;
type Params = Record<string, unknown> | undefined;

type Verb = "replace" | "push" | "back" | "close";

interface Request {
  readonly verb: Verb;
  readonly name: GwenSceneName;
  readonly params: Params;
  /** The option `clearHistory`; a missing one is false. */
  readonly clearHistory: boolean;
  /** True once another request was asked while this one ran: a preload then gives way. */
  superseded: boolean;
  readonly promise: Promise<NavigationResult>;
  readonly resolve: (result: NavigationResult) => void;
  readonly reject: (error: unknown) => void;
}

export interface Navigation {
  readonly engine: SceneEngine;
  readonly scenes: Map<GwenSceneName, SceneFactory>;
  /** The scene in place, or null while none is entered. */
  current: SceneInstance | null;
  /** The open overlays over it, and their hold. */
  readonly overlays: OverlayStack;
  /** The entries, last one on top. Changed once the target is in. */
  readonly history: Entry[];
  /** The instances asleep, by the history entry they were left from: they live as long as it does. */
  readonly kept: Map<Entry, SceneInstance>;
  leaving: GwenSceneName | null;
  pending: Request | null;
  running: Request | null;
  /** Dev: the `onEnter` and `onExit` runs in flight, and the frames a request waited behind one. */
  handlers: number;
  waitFrames: number;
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

/** Run an enter or an exit. In dev it counts as a handler in flight, for the await trap. */
function inHandler<T>(nav: Navigation, run: () => Promise<T>): Promise<T> {
  return __GWEN_DEV__ ? handled(nav, run) : run();
}

/** The task runner of `nav`: `inHandler` bound to it. */
function run(nav: Navigation): (task: () => Promise<void>) => Promise<void> {
  return (task) => inHandler(nav, task);
}

/** Leave `from` for `to`. A failed leave drops the top history entry: that scene is gone. */
async function leaveScene(nav: Navigation, from: SceneInstance, to: GwenSceneName): Promise<void> {
  const { engine } = nav;
  await engine.hooks.callHook("scene:beforeLeave", from.name);
  try {
    try {
      await inHandler(nav, () => leaveInstance(engine, from, to));
    } finally {
      nav.current = null; // destroyed or not, it is never left a second time
    }
    await engine.hooks.callHook("scene:leave", from.name);
  } catch (error) {
    nav.history.pop();
    throw error;
  }
}

/**
 * Enter `built`, or make an instance of `scene` and enter it. A factory that throws is reported
 * like an `onEnter`. Resolves null when `engine.stop()` destroyed the instance while it entered.
 */
async function enterScene(
  nav: Navigation,
  scene: SceneFactory,
  from: GwenSceneName | null,
  params: Params,
  built?: Built,
): Promise<SceneInstance | null> {
  const { engine } = nav;
  let instance: SceneInstance;
  try {
    instance =
      built === undefined ? engine.run(() => createInstance(engine, scene)) : takeBuilt(built);
  } catch (error) {
    await reportFailure(engine, scene.sceneName, error);
    throw error;
  }
  const entered = await inHandler(nav, () => enterInstance(engine, instance, from, params));
  return entered ? instance : null;
}

/**
 * The target failed to enter: enter `previous` again as a fresh instance (or wake it, when it was
 * put to sleep for this move), with its own params and `info.from` the failed scene. Never throws.
 * A rollback that fails is reported by `enterScene`:
 * no scene is in then, and the history stays.
 */
async function rollback(
  nav: Navigation,
  previous: Entry | null,
  failed: GwenSceneName,
  slept?: SceneInstance,
) {
  const scene = previous === null ? undefined : nav.scenes.get(previous.name);
  if (previous === null || scene === undefined) return;
  try {
    // A scene put to sleep for this move wakes again: it is not made a second time.
    nav.current =
      !KEEPALIVE || slept === undefined
        ? await enterScene(nav, scene, failed, previous.params)
        : await wakeKept(nav.engine, nav.kept, previous, slept, failed, run(nav));
    if (nav.current === null) return; // the engine stopped: nothing is back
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
 * Preload the target, leave the scene in place, then enter the target, under the hold `navigation`.
 * A target is built and preloaded before the leave, so the scene in place runs meanwhile; the same
 * scene is built and preloaded after it. The history stays as it was until the target is in, then
 * `move` changes it. A target that fails puts the previous scene back and rejects with its error.
 * A failed leave is not rolled back. `ask` is the verb of the request: a preload failure names it.
 */
async function moveScene(
  nav: Navigation,
  target: Entry,
  move: HistoryMove,
  ask: Exclude<Verb, "close">,
): Promise<NavigationResult> {
  const scene = nav.scenes.get(target.name);
  if (scene === undefined) throw unknownScene(nav.scenes, target.name);
  const { engine } = nav;
  const from = nav.current;
  const previous = from === null ? null : (nav.history[nav.history.length - 1] ?? null);
  const same = from?.name === target.name;
  // A `push` leaves a keepAlive scene asleep; a `back` to a scene asleep wakes it instead of making it.
  const keeping =
    KEEPALIVE &&
    move === "push" &&
    from !== null &&
    previous !== null &&
    nav.scenes.get(from.name)?.options?.keepAlive === true;
  const below = nav.history[nav.history.length - 2];
  const sleeper =
    KEEPALIVE && move === "back" && below !== undefined ? nav.kept.get(below) : undefined;
  const waking = KEEPALIVE && sleeper?.name === target.name ? sleeper : undefined;
  let entered: SceneInstance | null = null;
  const early =
    same || waking !== undefined
      ? undefined
      : await prepare(engine, scene, from?.name ?? null, nav.running, ask);
  if (early?.kind === "over") return early.result;
  const release = engine.time.holdSimulation("navigation");
  nav.leaving = from?.name ?? null;
  try {
    try {
      if (from !== null) {
        await transitionGate(engine, "leave", from.name, target.name, from.onTransitionExit);
      }
      if (STACK) await closeAllOverlays(nav);
      if (from !== null) {
        if (!KEEPALIVE || !keeping) await leaveScene(nav, from, target.name);
        else {
          try {
            await sleepScene(engine, nav.kept, from, target.name, previous, run(nav));
          } finally {
            nav.current = null; // asleep or not, it is never left a second time
          }
        }
      }
    } catch (error) {
      await discardBuilt(engine, early); // the target never gets in: it is not left built
      throw error;
    }
    try {
      const prepared =
        same && waking === undefined ? await prepare(engine, scene, nav.leaving, null, ask) : early;
      if (prepared?.kind === "over") return prepared.result;
      const arrived =
        KEEPALIVE && waking !== undefined && below !== undefined
          ? await wakeKept(engine, nav.kept, below, waking, nav.leaving, run(nav))
          : await enterScene(nav, scene, nav.leaving, target.params, prepared?.built);
      if (arrived === null) return STOPPED; // the engine stopped while the target entered
      nav.current = arrived;
      entered = arrived;
      commitMove(nav.history, move, target);
    } catch (error) {
      const slept = keeping && previous !== null ? nav.kept.get(previous) : undefined;
      await rollback(nav, previous, target.name, slept);
      throw error;
    }
  } finally {
    nav.leaving = null;
    release();
  }
  if (KEEPALIVE && nav.kept.size > 0) await dropOrphans(engine, nav.kept, nav.history, run(nav));
  await engine.hooks.callHook("scene:enter", target.name, target.params);
  if (from !== null) {
    const callbacks = entered?.onTransitionEnter ?? [];
    await transitionGate(engine, "enter", from.name, target.name, callbacks);
  }
  return { ok: true, scene: target.name, from: from?.name ?? null };
}

/** The names of the live scenes, bottom first. */
function liveNames(nav: Navigation): GwenSceneName[] {
  return stackNames(nav.current?.name ?? null, nav.overlays);
}

/** The live scenes with their kind and state, bottom first. */
function liveEntries(nav: Navigation) {
  const options = nav.current === null ? undefined : nav.scenes.get(nav.current.name)?.options;
  return entriesOf(nav.current?.name ?? null, options ?? {}, nav.overlays);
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
    await inHandler(nav, () => leaveInstance(engine, overlay.instance));
    await engine.hooks.callHook("scene:leave", overlay.instance.name);
  } finally {
    const at = overlays.list.indexOf(overlay);
    if (at !== -1) overlays.list.splice(at, 1);
    syncOverlays(engine, nav.current, overlays);
  }
}

function topOverlay(nav: Navigation): Overlay | undefined {
  return nav.overlays.list[nav.overlays.list.length - 1];
}

/** Close every overlay, the top one first. The first failure stops the loop and is rethrown. */
async function closeAllOverlays(nav: Navigation): Promise<void> {
  for (let top = topOverlay(nav); top !== undefined; top = topOverlay(nav)) {
    await leaveOverlay(nav, top);
  }
}

const refusal = (reason: NavigationRefusal): NavigationResult => ({ ok: false, reason });

/**
 * Open the overlay `request.name` over the top scene, under the hold `navigation`. A modal covers
 * the scenes below it and takes the hold `overlay` once it is in. An overlay that fails to enter
 * leaves the stack as it was and rejects with its error.
 */
async function pushOverlay(
  nav: Navigation,
  request: Entry,
  kind: SceneOverlayKind,
): Promise<NavigationResult> {
  const scene = nav.scenes.get(request.name);
  if (scene === undefined) throw unknownScene(nav.scenes, request.name);
  const { engine, overlays } = nav;
  if (overlays.list.some((overlay) => overlay.instance.name === request.name)) {
    return refusal("already-open");
  }
  if (overlays.list.length >= MAX_OVERLAYS) return refusal("too-deep");
  const from = topOverlay(nav)?.instance.name ?? nav.current?.name ?? null;
  const prepared = await prepare(engine, scene, from, nav.running, "push");
  if (prepared.kind === "over") return prepared.result;
  const release = engine.time.holdSimulation("navigation");
  try {
    syncOverlays(engine, nav.current, overlays, kind); // a modal covers the scenes before its onEnter
    const instance = await enterScene(nav, scene, from, request.params, prepared.built);
    if (instance === null) return STOPPED; // the engine stopped while the overlay entered
    overlays.list.push({ instance, kind, options: scene.options ?? {} });
  } finally {
    // The overlay is in the stack, or the push failed: each scope is back to what the stack says.
    if (!isStopped(nav)) syncOverlays(engine, nav.current, overlays);
    release();
  }
  await engine.hooks.callHook("scene:enter", request.name, request.params);
  return { ok: true, scene: request.name, from };
}

/** Close `overlay`, under the hold `navigation`. The result names the scene on top and the one closed. */
async function closeOverlay(nav: Navigation, overlay: Overlay): Promise<NavigationResult> {
  const { engine } = nav;
  const closed = overlay.instance.name;
  const release = engine.time.holdSimulation("navigation");
  try {
    await leaveOverlay(nav, overlay);
  } finally {
    release();
  }
  return {
    ok: true,
    scene: topOverlay(nav)?.instance.name ?? nav.current?.name ?? closed,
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

/** Judge the guards of `target` and of its redirects before anything is left, then run `enter`. */
async function guarded(
  nav: Navigation,
  verb: "replace" | "push" | "back",
  target: Entry,
  from: GwenSceneName | null,
  enter: (entry: Entry) => Promise<NavigationResult>,
): Promise<NavigationResult> {
  if (!GUARDS) return enter(target);
  const admission = await admit(nav.scenes, verb, target.name, target.params, from);
  if (isStopped(nav)) return STOPPED; // the engine stopped while a guard ran
  return admission.kind === "denied" ? admission.result : enter(admission.entry);
}

/** The scene in place for the guard of a push: the top overlay when the scene is an overlay. */
function pushedOver(nav: Navigation, name: GwenSceneName): GwenSceneName | null {
  const over = nav.scenes.get(name)?.options?.overlay !== undefined;
  return (over ? topOverlay(nav)?.instance.name : undefined) ?? nav.current?.name ?? null;
}

/**
 * Run one request. `back` is read when it runs, not when it was asked: an open overlay is closed,
 * else the history is walked back, and that needs the flag `sceneHistory`.
 */
function runRequest(nav: Navigation, request: Request): Promise<NavigationResult> {
  switch (request.verb) {
    case "replace":
      return emittingStack(nav, () =>
        guarded(nav, "replace", request, nav.current?.name ?? null, (entry) =>
          moveScene(nav, entry, request.clearHistory ? "clear" : "replace", "replace"),
        ),
      );
    case "push":
      return emittingStack(nav, () =>
        guarded(nav, "push", request, pushedOver(nav, request.name), (entry) => {
          const kind = nav.scenes.get(entry.name)?.options?.overlay;
          return !STACK || kind === undefined
            ? moveScene(nav, entry, "push", "push")
            : pushOverlay(nav, entry, kind);
        }),
      );
    case "back": {
      const top = topOverlay(nav);
      if (STACK && top !== undefined) return emittingStack(nav, () => closeOverlay(nav, top));
      if (!HISTORY) return Promise.reject(featureOff("sceneHistory", "back()", "back"));
      const target = backTarget(nav.history, nav.current !== null);
      return target === undefined
        ? Promise.resolve(refusal("empty-history"))
        : emittingStack(nav, () =>
            guarded(nav, "back", target.entry, nav.current?.name ?? null, (entry) =>
              moveScene(nav, entry, target.move, "back"),
            ),
          );
    }
    case "close": {
      if (!STACK) return Promise.reject(featureOff("sceneStack", "close()", "close"));
      const overlay = nav.overlays.list.find((open) => open.instance.name === request.name);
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
  if (__GWEN_DEV__ ? hotTurn(nav) : false) return; // a swap runs, or starts, before the next move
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

/**
 * Queue the call, or give back the promise of an identical one pending or running. In dev, a
 * request awaited inside the `onEnter` or `onExit` it waits for rejects with
 * `CORE:SCENE_NAV_AWAIT_IN_HANDLER`. A production build has no trap: such an await does not settle
 * (DECISIONS 34); call the navigation without `await` there.
 */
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
  if (running !== null) running.superseded = true;
  let resolve: Request["resolve"] = () => {};
  let reject: Request["reject"] = () => {};
  const executor = (ok: Request["resolve"], fail: Request["reject"]): void => {
    resolve = ok;
    reject = fail;
  };
  const promise: Promise<NavigationResult> = __GWEN_DEV__
    ? trapped(executor, ask, nav, nav.handlers > 0)
    : new Promise<NavigationResult>(executor);
  nav.pending = { ...ask, superseded: false, promise, resolve, reject };
  if (!inFrame(nav)) queueMicrotask(() => drain(nav));
  return promise;
}

/** A name asked of a verb: refused at once when the scene is unknown, or the feature is off. */
function checkAsk(nav: Navigation, verb: Verb, name: GwenSceneName): Promise<never> | null {
  if (!STACK && verb === "close") return Promise.reject(featureOff("sceneStack", "close()", verb));
  if (!nav.scenes.has(name)) return Promise.reject(unknownScene(nav.scenes, name));
  const overlay = nav.scenes.get(name)?.options?.overlay !== undefined;
  if (verb === "push" && (overlay ? !STACK : !HISTORY)) {
    return Promise.reject(featureOff(overlay ? "sceneStack" : "sceneHistory", "push()", verb));
  }
  if (verb === "replace" && overlay) {
    return Promise.reject(replaceOverlay(name));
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
    overlays: { list: [], hold: null },
    history: [],
    kept: new Map(),
    leaving: null,
    pending: null,
    running: null,
    handlers: 0,
    waitFrames: 0,
  };
  const navigator: GwenSceneNavigator = {
    get entries() {
      return liveEntries(nav);
    },
    get kept() {
      return nav.kept.size;
    },
    get sleeping() {
      return sleepingOf(nav.kept);
    },
    get current() {
      return nav.current?.name ?? nav.leaving;
    },
    get stack() {
      return liveNames(nav);
    },
    get history() {
      return nav.history.map((entry) => entry.name);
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
    if (nav.pending !== null || (__GWEN_DEV__ ? hotWaits(nav) : false)) {
      queueMicrotask(() => drain(nav));
    }
    if (__GWEN_DEV__) watchWait(engine, nav, nav.running === null ? null : nav.pending);
  });
  if (__GWEN_DEV__) registerHot(nav, drain);
  forgetKeptOnStop(engine, nav.kept);
  const navigation: SceneNavigation = { navigator, scenes: nav.scenes };
  navigations.set(key, navigation);
  engine.provide("scenes", navigator);
  return navigation;
}
