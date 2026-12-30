/**
 * @file Dev only: swap a scene in the scene runtime of an engine started with `startScenes`.
 *
 * A save of a scene file asks each engine for a `hot` request. It waits in a queue of its own and
 * runs when no navigation runs and no frame is in flight, so it never interleaves with a move and
 * never supersedes one. The swap runs under the hold `hmr`: the live base instance and the live
 * overlays of the scene are left, destroyed and built again from the new definition with their
 * params, a sleeping instance is dropped (its history entry stays: `back()` builds the new code),
 * and a top history entry a broken save left with no instance is entered. A broken save rejects with
 * its error, reports `scene:error` once and leaves the entry with no instance until the next save.
 * The new instance takes over the store states of the one it replaces, also after a broken save:
 * the scope they hang on is held by history entry, so leaving the entry drops them.
 * The navigator reaches this file behind `__GWEN_DEV__` only: a production build holds none of it.
 */

import { saveBuild } from "../../engine/builds.js";
import { unwrapEngine } from "../../engine/engine-local.js";
import { readInFrame } from "../../engine/engine-internals.js";
import type { GwenEngineContextFacet } from "../../engine/types/engine";
import type { IGwenScope } from "@gwenjs/schema";
import type { SceneFactory } from "./define-scene";
import { emitHookFailure } from "../../hooks/report-rejected-hook.js";
import { handled } from "./scene-await-trap";
import type { Entry } from "./scene-history";
import { createInstance, enterInstance, leaveInstance, reportFailure } from "./scene-instances";
import type { SceneInstance } from "./scene-instances";
import { release } from "./scene-kept";
import { notifyStack } from "./scene-notify";
import type { Navigation } from "./scene-navigator";
import { entriesOf, stackNames, syncOverlays } from "./scene-overlays";

/** Told of the new instance of a swap once its factory ran, before it enters. */
export type BuiltHook = (instance: SceneInstance) => Promise<void>;

/** A swap asked and not run yet. */
interface HotRequest {
  readonly next: SceneFactory;
  readonly built: BuiltHook;
  readonly resolve: (count: number) => void;
  readonly reject: (error: unknown) => void;
}

/** The hot swaps of one navigation: the requests waiting, and whether one runs. */
interface HotQueue {
  readonly waiting: HotRequest[];
  /** The scope of the instance a swap took from a history entry, until a new one is in. */
  readonly held: WeakMap<Entry, IGwenScope>;
  readonly drain: (nav: Navigation) => void;
  busy: boolean;
}

const queues = new WeakMap<Navigation, HotQueue>();
/** Every navigation made in dev: what a save of a scene file swaps. A stopped one is dropped when one is made or met. */
const navigations = new Set<Navigation>();

/** What a test or a dev tool drives. */
export interface SceneRuntimeDev {
  /** Swap `next` on this engine: the number of instances rebuilt or dropped. 0 in a production build. */
  hotReplace(next: SceneFactory, built?: BuiltHook): Promise<number>;
}

function isStopped(nav: Navigation): boolean {
  const { state } = nav.engine;
  return state === "stopping" || state === "stopped";
}

function inFrame(nav: Navigation): boolean {
  return readInFrame(unwrapEngine(nav.engine));
}

/** Made with the navigation of an engine: its queue of swaps. `drain` runs the navigator's queue. */
export function registerHot(nav: Navigation, drain: (nav: Navigation) => void): void {
  liveNavigations();
  queues.set(nav, { waiting: [], held: new WeakMap(), drain, busy: false });
  navigations.add(nav);
}

/** True while a swap waits at the end of the frame. */
export function hotWaits(nav: Navigation): boolean {
  const queue = queues.get(nav);
  return queue !== undefined && !queue.busy && queue.waiting.length > 0;
}

/**
 * The turn of the swaps in the navigator's drain. True while one runs or when this call starts one:
 * no navigation starts then. False when none waits, a navigation runs, or a frame is in flight.
 */
export function hotTurn(nav: Navigation): boolean {
  const queue = queues.get(nav);
  if (queue === undefined) return false;
  if (queue.busy) return true;
  const request = queue.waiting[0];
  if (request === undefined || nav.running !== null || inFrame(nav)) return false;
  queue.waiting.shift();
  queue.busy = true;
  void swap(nav, request.next, request.built).then(
    (count) => finish(nav, queue, () => request.resolve(count)),
    (error: unknown) => finish(nav, queue, () => request.reject(error)),
  );
  return true;
}

/** Free the turn before the caller wakes: a call made right after the await is a new request. */
function finish(nav: Navigation, queue: HotQueue, settle: () => void): void {
  queue.busy = false;
  queueMicrotask(() => queue.drain(nav));
  settle();
}

/** Ask `nav` to swap `next`. Resolves with the number of instances rebuilt or dropped. */
function submit(nav: Navigation, next: SceneFactory, built: BuiltHook): Promise<number> {
  const queue = queues.get(nav);
  if (queue === undefined) return Promise.resolve(0);
  const asked = new Promise<number>((resolve, reject) => {
    queue.waiting.push({ next, built, resolve, reject });
  });
  if (!inFrame(nav)) queueMicrotask(() => queue.drain(nav));
  return asked;
}

/** The live names, bottom first. */
function namesOf(nav: Navigation): string {
  return stackNames(nav.current?.name ?? null, nav.overlays).join("\n");
}

/** Tell `scene:stack` the open scenes changed. A handler that throws is on the error bus. */
function tellStack(nav: Navigation): void {
  const base = nav.current?.name ?? null;
  const options = base === null ? undefined : nav.scenes.get(base)?.options;
  notifyStack(
    nav.engine,
    stackNames(base, nav.overlays),
    entriesOf(base, options ?? {}, nav.overlays),
    "scene-hot:stack",
  );
}

/** Destroy the instances of `name` asleep. Their history entries stay. */
async function dropKept(nav: Navigation, name: string): Promise<number> {
  let dropped = 0;
  for (const [entry, instance] of [...nav.kept]) {
    if (instance.name !== name) continue;
    await release(nav.engine, nav.kept, entry, instance, (task) => handled(nav, task));
    dropped += 1;
  }
  return dropped;
}

/**
 * Make the new instance of `next` and enter it with `params`. `built` hears of it first: the actors
 * of the new code take over those the old code spawned before `onEnter` can spawn one. A factory that
 * throws is reported as a setup failure of the scene, and rejects. Null when `stop()` came first.
 * `old` is the scope whose store states the new instance takes over.
 */
async function enterNew(
  nav: Navigation,
  next: SceneFactory,
  from: string,
  params: Record<string, unknown> | undefined,
  built: BuiltHook,
  old: IGwenScope | undefined,
): Promise<SceneInstance | null> {
  const { engine } = nav;
  let instance: SceneInstance;
  try {
    instance = engine.run(() => createInstance(engine, next, params, { from: old }));
  } catch (error) {
    reportFailure(engine, next.sceneName, error, true);
    throw error;
  }
  await built(instance);
  const entered = await handled(nav, () => enterInstance(engine, instance, from, params));
  return entered ? instance : null;
}

/**
 * Leave and destroy `instance` for a swap. A cleanup of its scope that throws does not stop the
 * swap: it is reported once on the error bus, with the hook `hot-replace`.
 */
async function leaveForSwap(nav: Navigation, instance: SceneInstance, name: string): Promise<void> {
  try {
    await handled(nav, () => leaveInstance(nav.engine, instance, name));
  } catch (error) {
    emitHookFailure(nav.engine, `scene:${name}`, "hot-replace", error);
  }
}

/**
 * Leave and destroy the base instance of `name`, then enter the new one with the same params. A
 * top history entry with no instance (a broken save left it) is entered with no leave. 1 when
 * one was entered, 0 when the base is another scene or `stop()` came first.
 */
async function rebuildBase(nav: Navigation, next: SceneFactory, built: BuiltHook): Promise<number> {
  const name = next.sceneName;
  const old = nav.current;
  const entry = nav.history[nav.history.length - 1];
  const held = queues.get(nav)?.held;
  let params = entry?.params;
  if (old === null) {
    if (entry?.name !== name) return 0;
  } else {
    if (old.name !== name) return 0;
    params = old.params;
    if (entry !== undefined) held?.set(entry, old.scope);
    try {
      await leaveForSwap(nav, old, name);
    } finally {
      nav.current = null; // destroyed or not, it is never left a second time
    }
  }
  const from = entry === undefined ? undefined : held?.get(entry);
  nav.current = await enterNew(nav, next, name, params, built, from);
  if (nav.current === null) return 0;
  if (entry !== undefined) held?.delete(entry);
  return 1;
}

/**
 * Leave and destroy each open overlay of `name`, then enter a new one in its place. The overlay is
 * out of the stack from its leave on: a broken save closes it, the instance it left half in is destroyed.
 */
async function rebuildOverlays(
  nav: Navigation,
  next: SceneFactory,
  built: BuiltHook,
): Promise<number> {
  const name = next.sceneName;
  let rebuilt = 0;
  for (const overlay of [...nav.overlays.list]) {
    if (overlay.instance.name !== name) continue;
    const { list } = nav.overlays;
    const at = list.indexOf(overlay);
    list.splice(at, 1);
    await leaveForSwap(nav, overlay.instance, name);
    const { params, scope } = overlay.instance;
    const fresh = await enterNew(nav, next, name, params, built, scope);
    if (fresh === null) return rebuilt;
    list.splice(at, 0, { instance: fresh, kind: overlay.kind, options: next.options ?? {} });
    rebuilt += 1;
  }
  return rebuilt;
}

/** The swap of `next` on `nav`, under the hold `hmr`. Never runs beside a navigation. */
async function swap(nav: Navigation, next: SceneFactory, built: BuiltHook): Promise<number> {
  const name = next.sceneName;
  if (isStopped(nav) || !nav.scenes.has(name)) return 0;
  nav.scenes.set(name, next);
  // What this engine built from the old file is replaced, also a scene that was left.
  if (__GWEN_DEV__) saveBuild(nav.engine, `scene:${name}`);
  const before = namesOf(nav);
  const free = nav.engine.time.holdSimulation("hmr");
  try {
    const dropped = await dropKept(nav, name);
    const base = await rebuildBase(nav, next, built);
    return dropped + base + (await rebuildOverlays(nav, next, built));
  } catch (error) {
    if (!isStopped(nav) && namesOf(nav) !== before) tellStack(nav);
    throw error;
  } finally {
    if (!isStopped(nav)) syncOverlays(nav.engine, nav.current, nav.overlays);
    free();
  }
}

/** The navigations of the engines that run. A stopped one is dropped, a stopping one is not listed. */
function liveNavigations(): Navigation[] {
  const live: Navigation[] = [];
  for (const nav of navigations) {
    if (nav.engine.state === "stopped") navigations.delete(nav);
    else if (!isStopped(nav)) live.push(nav);
  }
  return live;
}

/**
 * The live engines whose scene runtime holds scene `name`, for `hotReplaceScene`. Empty in a
 * production build and when no engine was started with `startScenes`.
 *
 * @param name - The name of the scene a save of its file replaces.
 */
export function sceneEnginesHolding(name: string): Navigation["engine"][] {
  return __GWEN_DEV__
    ? liveNavigations()
        .filter((nav) => nav.scenes.has(name))
        .map((nav) => nav.engine)
    : [];
}

/**
 * The engines whose scene runtime holds scene `name` and whose `stop()` runs: a swap cannot land.
 *
 * @param name - The name of the scene a save of its file replaces.
 */
export function sceneEnginesStopping(name: string): Navigation["engine"][] {
  return __GWEN_DEV__
    ? [...navigations]
        .filter((nav) => nav.engine.state === "stopping" && nav.scenes.has(name))
        .map((nav) => nav.engine)
    : [];
}

/**
 * The live instances of scene `name` on `engine`: the base, the open overlays and the sleeping ones.
 * A swap reads what each installed and which actors its factory asked for.
 *
 * @param engine - An engine started with `startScenes`.
 * @param name - The name of the scene a save of its file replaces.
 */
export function sceneInstancesOf(engine: GwenEngineContextFacet, name: string): SceneInstance[] {
  const key = unwrapEngine(engine);
  const nav = liveNavigations().find((live) => unwrapEngine(live.engine) === key);
  if (nav === undefined) return [];
  const found: SceneInstance[] = [];
  if (nav.current?.name === name) found.push(nav.current);
  for (const overlay of nav.overlays.list) {
    if (overlay.instance.name === name) found.push(overlay.instance);
  }
  for (const instance of nav.kept.values()) {
    if (instance.name === name) found.push(instance);
  }
  return found;
}

/**
 * The dev driver of the scene runtime of `engine`, for tests and the dev tools. An engine with no
 * scene runtime (no `startScenes`, or the feature `sceneNavigation` off) swaps nothing: 0.
 *
 * @param engine - An engine, started with `startScenes` or not.
 */
export function sceneRuntimeOf(engine: GwenEngineContextFacet): SceneRuntimeDev {
  return {
    hotReplace: (next, built = async () => {}) =>
      __GWEN_DEV__ ? hotReplaceOn(engine, next, built) : Promise.resolve(0),
  };
}

function hotReplaceOn(
  engine: GwenEngineContextFacet,
  next: SceneFactory,
  built: BuiltHook,
): Promise<number> {
  const key = unwrapEngine(engine);
  const nav = liveNavigations().find((live) => unwrapEngine(live.engine) === key);
  return nav === undefined ? Promise.resolve(0) : submit(nav, next, built);
}
