/**
 * @file The scene navigator of one engine: a request queue and `replace`.
 *
 * A request never runs in the caller. It waits in one pending slot and runs after the code that
 * asked has returned: at the next microtask, or after the frame when it was asked inside one. One
 * navigation runs at a time and the last request wins. An identical request shares the promise of
 * the one pending or running. `replace` runs under the simulation hold `navigation`.
 */

import { GwenError } from "@gwenjs/schema";
import type { GwenSceneName, GwenSceneNavigator, NavigationResult } from "@gwenjs/schema";
import { afterFrame } from "../../context/scope-halt.js";
import type { requireEngine } from "../../engine/context";
import { unwrapEngine } from "../../engine/engine-local.js";
import { CoreErrorCodes } from "../../errors.generated.js";
import { isRecord } from "../../utils/guards.js";
import type { SceneFactory } from "./define-scene";
import { createInstance, enterInstance, leaveInstance } from "./scene-instances";
import type { SceneInstance } from "./scene-instances";
import { sameParams } from "./scene-same";

/** The engine a scene runs on: what `requireEngine` returns. */
type SceneEngine = ReturnType<typeof requireEngine>;

type Params = Record<string, unknown> | undefined;

/** One `replace` call, from its arguments to its promise. */
interface Request {
  readonly name: GwenSceneName;
  readonly params: Params;
  readonly clear: boolean;
  readonly promise: Promise<NavigationResult>;
  readonly resolve: (result: NavigationResult) => void;
  readonly reject: (error: unknown) => void;
}

/** The queue and the scenes of one engine. */
interface Navigation {
  readonly engine: SceneEngine;
  readonly scenes: Map<GwenSceneName, SceneFactory>;
  /** The scene in place, or null while none is entered. */
  current: SceneInstance | null;
  /** The name of the scene being left, until the move ends. */
  leaving: GwenSceneName | null;
  pending: Request | null;
  running: Request | null;
  /** True while a drain is booked and has not run. */
  booked: boolean;
}

const SUPERSEDED: NavigationResult = { ok: false, reason: "superseded" };

/** The error of a request that names a scene no manifest registered. */
function unknownScene(nav: Navigation, name: GwenSceneName): GwenError {
  const known = nav.scenes.size === 0 ? "none" : [...nav.scenes.keys()].join(", ");
  return new GwenError(
    CoreErrorCodes.SCENE_UNKNOWN,
    `Scene "${name}" is not registered. Known scenes: ${known}.`,
    { composable: "replace" },
  );
}

/** Leave the scene in place, then enter the target, under the hold `navigation`. */
async function replaceScene(nav: Navigation, request: Request): Promise<NavigationResult> {
  const scene = nav.scenes.get(request.name);
  if (scene === undefined) throw unknownScene(nav, request.name);
  const { engine } = nav;
  const from = nav.current;
  const release = engine.time.holdSimulation("navigation");
  nav.leaving = from?.name ?? null;
  try {
    if (from !== null) {
      await engine.hooks.callHook("scene:beforeLeave", from.name);
      try {
        await leaveInstance(engine, from);
      } finally {
        nav.current = null; // destroyed or not, it is never left a second time
      }
      await engine.hooks.callHook("scene:leave", from.name);
    }
    const instance = engine.run(() => createInstance(engine, scene));
    await enterInstance(engine, instance, nav.leaving, request.params);
    nav.current = instance;
  } finally {
    nav.leaving = null;
    release();
  }
  await engine.hooks.callHook("scene:enter", request.name, request.params);
  return { ok: true, scene: request.name, from: from?.name ?? null };
}

/** Start the pending request when none runs. Settles its promise, then looks at the next one. */
function drain(nav: Navigation): void {
  const request = nav.pending;
  if (nav.running !== null || request === null) return;
  nav.pending = null;
  nav.running = request;
  void replaceScene(nav, request)
    .then(request.resolve, request.reject)
    .finally(() => {
      nav.running = null;
      if (nav.pending !== null) book(nav);
    });
}

/** Book one drain: after the frame when one is in flight, else at the next microtask. */
function book(nav: Navigation): void {
  if (nav.running !== null || nav.booked) return;
  nav.booked = true;
  const run = (): void => {
    nav.booked = false;
    drain(nav);
  };
  if (!afterFrame(unwrapEngine(nav.engine), run)) queueMicrotask(run);
}

/** The same call asked again: same scene, same `clearHistory`, params equal by structure. */
function same(a: Request, b: Pick<Request, "name" | "params" | "clear">): boolean {
  return a.name === b.name && a.clear === b.clear && sameParams(a.params, b.params);
}

/** Queue the call, or give back the promise of an identical one pending or running. */
function submit(
  nav: Navigation,
  name: GwenSceneName,
  params: Params,
  clear: boolean,
): Promise<NavigationResult> {
  if (!nav.scenes.has(name)) return Promise.reject(unknownScene(nav, name));
  const { pending, running } = nav;
  const ask = { name, params, clear };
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
  book(nav);
  return promise;
}

/** A member the runtime does not run yet: it resolves refused and changes nothing. */
function denied(verb: string): Promise<NavigationResult> {
  return Promise.resolve({ ok: false, reason: "denied", message: `${verb} is not available yet` });
}

/** What the bootstrap needs beside the navigator: the registered scenes. */
export interface SceneNavigation {
  readonly navigator: GwenSceneNavigator;
  readonly scenes: Map<GwenSceneName, SceneFactory>;
}

const navigations = new WeakMap<object, SceneNavigation>();

/**
 * The navigation of `engine`, made and provided as the service `scenes` on the first call.
 * Each engine has its own. It adds no disposable: the service dies with the engine.
 */
export function navigationOf(engine: SceneEngine): SceneNavigation {
  const key = unwrapEngine(engine);
  const known = navigations.get(key);
  if (known !== undefined) return known;
  const nav: Navigation = {
    engine,
    scenes: new Map(),
    current: null,
    leaving: null,
    pending: null,
    running: null,
    booked: false,
  };
  const navigator: GwenSceneNavigator = {
    entries: [],
    kept: 0,
    get current() {
      return nav.current?.name ?? nav.leaving;
    },
    get stack() {
      return nav.current === null ? [] : [nav.current.name];
    },
    get history() {
      return nav.current === null ? [] : [nav.current.name];
    },
    // The public signature takes a typed rest tuple per scene: read it as loose arguments here.
    replace(name: GwenSceneName, ...args: readonly unknown[]) {
      const [params, options] = args;
      const clear = isRecord(options) && options.clearHistory === true;
      return submit(nav, name, isRecord(params) ? params : undefined, clear);
    },
    push: () => denied("push"),
    back: () => denied("back"),
    close: () => denied("close"),
  };
  const navigation: SceneNavigation = { navigator, scenes: nav.scenes };
  navigations.set(key, navigation);
  engine.provide("scenes", navigator);
  return navigation;
}
