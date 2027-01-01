/** On real wasm, `watchPause` tells when a scope is paused on its own, and nothing else. */
import { afterEach, describe, expect, it } from "vitest";
import { getCurrentScope } from "@gwenjs/kit";
import type { GwenScopeState, IGwenScope } from "@gwenjs/schema";

import * as core from "../../src/index.js";
import type { GwenEngine } from "../../src/index.js";
import { startScenes } from "../../src/bootstrap.js";
import {
  defineActor,
  defineActorPool,
  definePrefab,
  useActor,
  useActorPool,
  useStates,
} from "../../src/actor/index.js";
import { defineSystem } from "../../src/system/index.js";
import { defineScene, onEnter, useSystem } from "../../src/scene-entry.js";
import { CoreErrorCodes } from "../../src/errors.generated.js";
import { stubValue } from "../helpers/stub-component";
import { boot, manifestOf, navigatorOf, stopEngines } from "../scene/support/scene-nav-harness.js";

afterEach(stopEngines);

const body = definePrefab([{ def: stubValue("WatchPauseBody"), defaults: { value: 1 } }]);

/** `watchPause` of the package root. A missing export fails here, on an assertion. */
function watching(): typeof core.watchPause {
  expect(typeof core.watchPause, "watchPause is exported").toBe("function");
  return core.watchPause;
}

/** What `watchPause` told of `scope`, from now on. */
function told(scope: IGwenScope): boolean[] {
  const answers: boolean[] = [];
  watching()(scope, (paused) => answers.push(paused));
  return answers;
}

function current(): IGwenScope {
  const scope = getCurrentScope();
  if (scope === null) throw new Error("no scope is current");
  return scope;
}

function kept(scope: IGwenScope | undefined): IGwenScope {
  if (scope === undefined) throw new Error("no scope was kept");
  return scope;
}

/** The scope of a system of `engine`, outside of any scene. */
async function systemScope(engine: GwenEngine, name: string): Promise<IGwenScope> {
  let scope: IGwenScope | undefined;
  await engine.use(defineSystem(name, () => void (scope = current()))());
  return kept(scope);
}

/** A live actor, its scope and what ends it. */
async function actorScope(name: string, factory: () => void = () => {}) {
  const engine = await boot();
  let scope: IGwenScope | undefined;
  const Actor = defineActor(name, body, () => {
    scope = current();
    factory();
  });
  await engine.use(Actor._plugin);
  const actors = engine.run(() => useActor(Actor));
  const id = engine.run(() => actors.spawn());
  return { scope: kept(scope), despawn: () => engine.run(() => actors.despawn(id)) };
}

/** A scope that no engine made: `move` plays its states. */
function handMade(real: IGwenScope) {
  let state: GwenScopeState = "active";
  const listeners = new Set<(state: GwenScopeState, previous: GwenScopeState) => void>();
  const scope: IGwenScope = {
    meta: real.meta,
    engine: real.engine,
    parent: null,
    owner: null,
    scene: null,
    realTime: false,
    paused: false,
    hookCount: 0,
    childCount: 0,
    cleanupCount: 0,
    get state() {
      return state;
    },
    onStateChange(fn) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    hook: (name, fn) => real.hook(name, fn),
    onCleanup: () => {},
    run: (fn) => fn(),
    pause: () => {},
    resume: () => {},
    dispose: () => {},
  };
  const move = (next: GwenScopeState): void => {
    const previous = state;
    state = next;
    for (const fn of listeners) fn(next, previous);
  };
  return { scope, move, listeners };
}

describe("watchPause", () => {
  it("at once", async () => {
    watching();
    const scope = await systemScope(await boot(), "PauseAtOnce");
    const live = told(scope);
    expect(live).toEqual([false]);

    scope.pause();
    const late = told(scope);
    expect(late).toEqual([true]);
    expect(live).toEqual([false, true]);
  });

  it("twice, one step", async () => {
    watching();
    const engine = await boot();
    const twice = await systemScope(engine, "PauseTwice");
    const heardTwice = told(twice);
    twice.pause();
    twice.pause();
    expect(heardTwice).toEqual([false, true]);

    const step = await systemScope(engine, "PauseStep");
    const heardStep = told(step);
    step.pause();
    step.resume();
    expect(heardStep).toEqual([false, true, false]);
  });

  it("under a modal", async () => {
    watching();
    const engine = await boot();
    let scope: IGwenScope | undefined;
    const Probe = defineSystem("PauseModal", () => void (scope = current()));
    const Level = defineScene("Level", () => {
      useSystem(Probe());
    });
    const Pause = defineScene("Pause", () => {}, { overlay: "modal" });
    await startScenes(engine, manifestOf(Level, Pause), "Level");
    const heard = told(kept(scope));

    await navigatorOf(engine).push("Pause");
    expect(kept(scope).state).toBe("covered");
    expect(heard).toEqual([false]);
    kept(scope).pause();
    expect(heard).toEqual([false, true]);
    await navigatorOf(engine).back();
    expect(heard).toEqual([false, true]);
  });

  it("sleep", async () => {
    watching();
    const engine = await boot();
    const scopes: IGwenScope[] = [];
    const Actor = defineActor("PauseSleeper", body, () => void scopes.push(current()));
    await engine.use(Actor._plugin);
    const Level = defineScene(
      "Level",
      () => {
        scopes.push(current());
        const actors = useActor(Actor);
        onEnter((_params, info) => {
          if (info.fresh) actors.spawn();
        });
      },
      { keepAlive: true },
    );
    const Menu = defineScene("Menu", () => {});
    await startScenes(engine, manifestOf(Level, Menu), "Level");
    const answers = scopes.map(told);
    expect(answers).toEqual([[false], [false]]);

    await navigatorOf(engine).push("Menu");
    expect(scopes.map((scope) => scope.state)).toEqual(["asleep", "asleep"]);
    await navigatorOf(engine).back();
    expect(answers).toEqual([[false], [false]]);
  });

  it("pool", async () => {
    watching();
    const engine = await boot();
    let scope: IGwenScope | undefined;
    const Actor = defineActor("PausePooled", body, () => void (scope = current()));
    await engine.use(Actor._plugin);
    const definition = defineActorPool(Actor, { size: 1 });
    await engine.use(definition.plugin);
    const pool = engine.run(() => useActorPool(definition));
    const id = engine.run(() => pool.acquire());
    const heard = told(kept(scope));

    engine.run(() => pool.release(id));
    await engine.advance(1 / 60);
    expect(heard).toEqual([false, true]);
    engine.run(() => pool.acquire());
    expect(heard).toEqual([false, true, false]);
  });

  it("state", async () => {
    watching();
    let inState: boolean[] = [];
    let next = (): void => {};
    let pauseAtExit = (): void => {};
    const { scope } = await actorScope("PauseState", () => {
      const states = useStates("a", {
        a: {
          enter: () => {
            inState = told(current());
          },
          exit: () => pauseAtExit(),
        },
        b: {},
      });
      next = () => states.go("b");
    });
    const ofActor = told(scope);

    scope.pause();
    scope.resume();
    expect(inState).toEqual([false, true, false]);

    // The state is left: what its `exit` does is not its own any more
    pauseAtExit = () => scope.pause();
    next();
    expect(ofActor).toEqual([false, true, false, true]);
    expect(inState).toEqual([false, true, false]);
  });

  it("entering", async () => {
    watching();
    const engine = await boot();
    let heard: boolean[] = [];
    const Probe = defineSystem("PauseEntering", () => {
      heard = told(current());
    });
    const Level = defineScene(
      "Level",
      () => {
        useSystem(Probe());
      },
      { keepAlive: true },
    );
    const Menu = defineScene("Menu", () => {});
    await startScenes(engine, manifestOf(Level, Menu), "Level");
    expect(heard).toEqual([false, true, false]);

    await navigatorOf(engine).push("Menu");
    await navigatorOf(engine).back();
    expect(heard).toEqual([false, true, false, true, false]);
  });

  it("pause in fn", async () => {
    const watchPause = watching();
    const engine = await boot();
    const scope = await systemScope(engine, "PauseInFn");
    const before = told(scope);
    let again = false;
    const during: boolean[] = [];
    watchPause(scope, (paused) => {
      during.push(paused);
      if (again && !paused) scope.pause();
    });
    const after = told(scope);
    scope.pause();
    again = true;
    scope.resume();
    // The last watcher never hears the `false` that no longer holds
    expect([before, during, after]).toEqual([
      [false, true, false, true],
      [false, true, false, true],
      [false, true],
    ]);

    const other = await systemScope(engine, "PauseInFirstCall");
    const first: boolean[] = [];
    watchPause(other, (paused) => {
      first.push(paused);
      other.pause();
    });
    expect(first).toEqual([false, true]);
  });

  it("fn throws", async () => {
    const watchPause = watching();
    const engine = await boot();
    const scope = await systemScope(engine, "PauseThrows");
    const reported: unknown[] = [];
    engine.errors.on((event) => void reported.push([event.code, event.source, event.error]));

    const atFirst = new Error("first");
    const refused: boolean[] = [];
    let thrown: unknown;
    try {
      watchPause(scope, (paused) => {
        refused.push(paused);
        throw atFirst;
      });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBe(atFirst);

    const later = new Error("later");
    watchPause(scope, (paused) => {
      if (paused) throw later;
    });
    const behind = told(scope);
    scope.pause();
    expect(refused).toEqual([false]);
    expect(behind).toEqual([false, true]);
    expect(reported).toEqual([[CoreErrorCodes.PLUGIN_RUNTIME_ERROR, scope.meta.id, later]]);
  });

  it("ended scope", async () => {
    const watchPause = watching();
    const before = await actorScope("PauseEndedBefore");
    before.despawn();
    const never = told(before.scope);
    before.scope.pause();
    expect(never).toEqual([]);

    const during = await actorScope("PauseEndedDuring");
    const ends: boolean[] = [];
    watchPause(during.scope, (paused) => {
      ends.push(paused);
      if (paused) during.despawn();
    });
    const behind = told(during.scope);
    during.scope.pause();
    during.scope.resume();
    expect([ends, behind]).toEqual([[false, true], [false]]);

    const atFirst = await actorScope("PauseEndedAtFirst");
    const once: boolean[] = [];
    watchPause(atFirst.scope, (paused) => {
      once.push(paused);
      atFirst.despawn();
    });
    atFirst.scope.pause();
    expect(once).toEqual([false]);
  });

  it("stopped", async () => {
    const watchPause = watching();
    const scope = await systemScope(await boot(), "PauseStopped");
    const stopped: boolean[] = [];
    // A chain that grew at each watch would overflow the stack at the pause below
    for (let i = 0; i < 20_000; i++) watchPause(scope, () => {})();
    const stop = watchPause(scope, (paused) => stopped.push(paused));
    stop();
    stop();

    // A watcher that stops the next one, during the call
    let stopNext = (): void => {};
    watchPause(scope, (paused) => {
      if (paused) stopNext();
    });
    const next: boolean[] = [];
    stopNext = watchPause(scope, (paused) => next.push(paused));
    const live = told(scope);
    scope.pause();
    expect([stopped, next, live]).toEqual([[false], [false], [false, true]]);
  });

  it("two engines", async () => {
    watching();
    const one = await systemScope(await boot(), "PauseApart");
    const two = await systemScope(await boot(), "PauseApart");
    const heardOne = told(one);
    const heardTwo = told(two);

    one.pause();
    expect([heardOne, heardTwo]).toEqual([[false, true], [false]]);
    two.pause();
    one.resume();
    expect([heardOne, heardTwo]).toEqual([
      [false, true, false],
      [false, true],
    ]);
  });

  it("hand-made scope", async () => {
    const watchPause = watching();
    const real = await systemScope(await boot(), "PauseHandMade");
    const made = handMade(real);
    const heard: boolean[] = [];
    const stop = watchPause(made.scope, (paused) => heard.push(paused));
    made.move("active");
    made.move("dormant");
    made.move("covered");
    made.move("asleep");
    // Neither says anything of a pause: the last answer holds
    expect(heard).toEqual([false, true]);
    made.move("active");
    expect(heard).toEqual([false, true, false]);
    made.move("covered");
    expect(heard).toEqual([false, true, false]);
    made.move("active");

    made.move("dormant");
    expect(told(made.scope)).toEqual([true]);
    stop();
    made.move("active");
    expect(heard).toEqual([false, true, false, true]);

    const refused = handMade(real);
    const boom = new Error("boom");
    expect(() =>
      watchPause(refused.scope, () => {
        throw boom;
      }),
    ).toThrow(boom);
    expect(refused.listeners.size).toBe(0);
  });
});
