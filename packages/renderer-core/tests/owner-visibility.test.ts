/** `useOwnerVisibility`: what `show` gets while an actor, a system or a scene comes and goes. */
import { afterEach, describe, expect, it } from "vitest";
import { createEngine } from "@gwenjs/core/node";
import { hotReplaceActor, startScenes } from "@gwenjs/core/testing";
import { getCurrentScope, GwenContextError } from "@gwenjs/kit";
import { definePlugin } from "@gwenjs/kit/plugin";
import type { GwenSceneNavigator, IGwenScope } from "@gwenjs/schema";
import {
  defineActor,
  defineActorPool,
  definePrefab,
  onReset,
  useActor,
  useActorPool,
  useStates,
} from "#gwen/actor";
import { defineComponent, Types, type GwenEngine } from "#gwen/core";
import { defineScene, onEnter, useSystem } from "#gwen/scene";
import { defineSystem } from "#gwen/system";
import * as api from "../src/index.js";

const Tag = defineComponent({ name: "OwnerSeenTag", schema: { v: Types.f32 } });
const body = definePrefab([{ def: Tag, defaults: { v: 0 } }]);
const bare = definePrefab([]);

const engines: GwenEngine[] = [];

afterEach(async () => {
  for (const engine of engines.splice(0)) await engine.stop();
});

/** `useOwnerVisibility` of the package root. A missing export fails here, on an assertion. */
function visibility(): typeof api.useOwnerVisibility {
  expect(typeof api.useOwnerVisibility, "useOwnerVisibility is exported").toBe("function");
  return api.useOwnerVisibility;
}

/** What one factory heard: each answer of `show`, and the scope of its last run. */
interface Heard {
  readonly answers: boolean[];
  scope: IGwenScope | null;
}

const heard = (): Heard => ({ answers: [], scope: null });

type Option = { readonly sleepHides: boolean };

/** A call of `useOwnerVisibility`, to make in a factory. It records in `into`. */
function watching(into: Heard, option?: Option): () => void {
  const useOwnerVisibility = visibility();
  return () => {
    into.scope = getCurrentScope();
    useOwnerVisibility("useProbe", (shown) => into.answers.push(shown), option);
  };
}

type SceneFactory = ReturnType<typeof defineScene>;

/** A started engine in the first of `scenes`. */
async function open(
  ...scenes: SceneFactory[]
): Promise<{ engine: GwenEngine; go: GwenSceneNavigator }> {
  const engine = await createEngine({ maxEntities: 64 });
  engines.push(engine);
  const main = scenes[0];
  if (main === undefined) throw new Error("no scene");
  await startScenes(
    engine,
    (registry) => scenes.forEach((scene) => registry.register(scene)),
    main.sceneName,
  );
  const go = engine.tryInject("scenes");
  if (go === undefined) throw new Error("no scenes navigator was provided");
  return { engine, go };
}

const pause = () => defineScene("Pause", () => {}, { overlay: "modal" });

/** An actor `name` whose factory watches into `into`, then runs `more`. */
const actorOf = (
  name: string,
  into: Heard,
  more: () => void = () => {},
  option?: Option,
  prefab: typeof body | typeof bare = body,
) => {
  const watch = watching(into, option);
  return defineActor(name, prefab, () => {
    watch();
    more();
    return {};
  });
};

/**
 * A pool of one actor in the scene `Level`, under no modal yet. `acquire` and `release` run in the
 * scene, so that the scene owns the actor; a release is flushed by a frame. A `kept` level sleeps
 * under `Menu`, which uses the pool too: `takeFromMenu` acquires while `Level` sleeps.
 */
async function openPool(
  more: () => void = () => {},
  kept = false,
  option?: Option,
  prefab: typeof body | typeof bare = body,
) {
  const seen = heard();
  const make = () => actorOf("Pooled", seen, more, option, prefab);
  const Actor = make();
  const Pool = defineActorPool(Actor, { size: 1 });
  const level: {
    scope: IGwenScope | null;
    pool?: { acquire(): bigint; release(id: bigint): void };
  } = { scope: null };
  const Level = defineScene(
    "Level",
    () => {
      level.scope = getCurrentScope();
      level.pool = useActorPool(Pool);
    },
    kept ? { keepAlive: true } : {},
  );
  const menu: { pool?: { acquire(): bigint } } = {};
  const Menu = defineScene("Menu", () => {
    if (kept) menu.pool = useActorPool(Pool);
  });
  const { engine, go } = await open(Level, Menu, pause());
  const inScene = <T>(run: () => T): T => {
    const scope = level.scope;
    if (scope === null) throw new Error("the scene has no scope");
    return engine.run(() => scope.run(run));
  };
  const pool = () => {
    if (level.pool === undefined) throw new Error("the scene has no pool");
    return level.pool;
  };
  return {
    engine,
    go,
    seen,
    acquire: () => inScene(() => pool().acquire()),
    async release(id: bigint) {
      inScene(() => pool().release(id));
      await engine.advance(1 / 60);
    },
    reload: () => hotReplaceActor(Actor, make()),
    takeFromMenu() {
      const other = menu.pool;
      if (other === undefined) throw new Error("the menu has no pool");
      engine.run(() => other.acquire());
    },
  };
}

/** A pooled actor acquired in a kept level, and the answers heard at each `step`. */
async function openSleeper(option?: Option, more?: () => void) {
  const game = await openPool(more, true, option);
  const steps: boolean[][] = [];
  const step = (): void => void steps.push(game.seen.answers.splice(0));
  const id = game.acquire();
  step();
  return {
    ...game,
    id,
    steps,
    step,
    async sleep() {
      await game.go.push("Menu");
      step();
    },
    async wake() {
      await game.go.back();
      step();
    },
    pause() {
      game.seen.scope?.pause();
      step();
    },
    resume() {
      game.seen.scope?.resume();
      step();
    },
  };
}

/** What a system and a scene of a kept level hear when it sleeps, then wakes. */
async function sleepOfLevel(option?: Option) {
  const system = heard();
  const scene = heard();
  const watchSystem = watching(system, option);
  const watchScene = watching(scene, option);
  const Level = defineScene(
    "Level",
    () => {
      watchScene();
      useSystem(defineSystem("OwnerKept", watchSystem)());
    },
    { keepAlive: true },
  );
  const { go } = await open(
    Level,
    defineScene("Menu", () => {}),
  );
  const heardNow = () => ({
    system: system.answers.splice(0),
    scene: scene.answers.splice(0),
  });
  heardNow();
  await go.push("Menu");
  const asleep = heardNow();
  await go.back();
  return { asleep, awake: heardNow() };
}

/**
 * What a look hears at the wake of a kept level, then at a second sleep and wake. It is made
 * - `reacting`: in the state an actor enters on the scope change of the wake, before its entity wakes
 * - `entered`: in the state that the `onEnter` of the wake asks for
 * - `born`: in the factory of an actor that the `onEnter` of the wake spawns
 */
async function heardAtWake(made: "reacting" | "entered" | "born", modal: boolean, option?: Option) {
  const seen = heard();
  const watch = watching(seen, option);
  let greet = (): void => {};
  const Actor = defineActor("Woken", body, () => {
    if (made === "born") watch();
    else {
      const states = useStates("idle", { idle: {}, greet: { enter: watch } });
      greet = () => states.go("greet");
      getCurrentScope()?.onStateChange((_state, before) => {
        if (made === "reacting" && before === "asleep") greet();
      });
    }
    return {};
  });
  let spawned = false;
  const Level = defineScene(
    "Level",
    () => {
      const actors = useActor(Actor);
      onEnter((_params, info) => {
        // A `born` actor waits for the wake, the others are there before the sleep
        if (!spawned && info.fresh === (made !== "born")) {
          spawned = true;
          actors.spawn();
        }
        if (made === "entered" && !info.fresh) greet();
      });
    },
    { keepAlive: true },
  );
  const { go } = await open(
    Level,
    defineScene("Menu", () => {}),
    pause(),
  );
  if (modal) await go.push("Pause");
  await go.push("Menu");
  await go.back();
  const woken = seen.answers.splice(0);
  await go.push("Menu");
  await go.back();
  return [woken, seen.answers];
}

/** Each scenario of a sleeping level, the answers of each step. */
async function sleepScenarios(option?: Option) {
  const woken = await openSleeper(option);
  await woken.sleep();
  await woken.wake();

  const released = await openSleeper(option);
  await released.sleep();
  await released.release(released.id);
  released.step();
  await released.wake();
  released.acquire();
  released.step();

  const pausedBefore = await openSleeper(option);
  pausedBefore.pause();
  await pausedBefore.sleep();
  await pausedBefore.wake();
  pausedBefore.resume();

  const pausedAsleep = await openSleeper(option);
  await pausedAsleep.sleep();
  pausedAsleep.pause();
  await pausedAsleep.wake();
  pausedAsleep.resume();

  // Released and acquired during the sleep, paused in its `onReset`
  const takenAsleep = await openSleeper(option, () => {
    const scope = getCurrentScope();
    onReset(() => scope?.pause());
  });
  await takenAsleep.sleep();
  await takenAsleep.release(takenAsleep.id);
  takenAsleep.step();
  takenAsleep.takeFromMenu();
  takenAsleep.step();
  await takenAsleep.wake();
  takenAsleep.resume();

  const resumedAsleep = await openSleeper(option);
  await resumedAsleep.sleep();
  resumedAsleep.pause();
  resumedAsleep.resume();
  await resumedAsleep.wake();

  return {
    level: await sleepOfLevel(option),
    woken: woken.steps,
    released: released.steps,
    pausedBefore: pausedBefore.steps,
    pausedAsleep: pausedAsleep.steps,
    takenAsleep: takenAsleep.steps,
    resumedAsleep: resumedAsleep.steps,
  };
}

describe("useOwnerVisibility", () => {
  it("tells at the call, then each change", async () => {
    const seen = heard();
    const watch = watching(seen);
    const { engine } = await open(defineScene("Level", () => {}));
    // Outside of a scene: no scene pauses it while it enters.
    await engine.use(defineSystem("OwnerAtCall", watch)());
    expect(seen.answers).toEqual([true]);

    seen.scope?.pause();
    seen.scope?.pause();
    expect(seen.answers).toEqual([true, false]);
    seen.scope?.resume();
    expect(seen.answers).toEqual([true, false, true]);
  });

  it("hidden asleep, shown awake and under a modal", async () => {
    const seen = heard();
    const watch = watching(seen);
    const Level = defineScene(
      "Level",
      () => {
        useSystem(defineSystem("OwnerAsleep", watch)());
      },
      { keepAlive: true },
    );
    const Shop = defineScene("Shop", () => {});
    const { go } = await open(Level, Shop, pause());
    // Its scene paused the system while it entered.
    expect(seen.answers).toEqual([true, false, true]);
    seen.answers.length = 0;

    await go.push("Shop");
    expect(seen.scope?.state).toBe("asleep");
    expect(seen.answers).toEqual([false]);
    await go.back();
    expect(seen.answers).toEqual([false, true]);
    await go.push("Pause");
    expect(seen.scope?.state).toBe("covered");
    expect(seen.answers).toEqual([false, true]);
  });

  it("hidden from release to acquire or end", async () => {
    const plain = await openPool();
    const id = plain.acquire();
    await plain.release(id);
    plain.acquire();
    expect(plain.seen.answers).toEqual([true, false, true]);

    const modal = await openPool();
    const first = modal.acquire();
    await modal.go.push("Pause");
    expect(modal.seen.scope?.state).toBe("covered");
    await modal.release(first);
    expect(modal.seen.answers).toEqual([true, false]);
    modal.acquire();
    expect(modal.seen.answers).toEqual([true, false, true]);

    const stopped = await openPool();
    await stopped.release(stopped.acquire());
    await stopped.engine.stop();
    expect(stopped.seen.answers).toEqual([true, false]);

    const left = await openPool();
    await left.release(left.acquire());
    await left.go.replace("Menu");
    expect(left.seen.answers).toEqual([true, false]);

    const leftUnder = await openPool();
    await leftUnder.release(leftUnder.acquire());
    await leftUnder.go.push("Pause");
    await leftUnder.go.replace("Menu");
    expect(leftUnder.seen.answers).toEqual([true, false]);
  });

  // A hot swap runs the new factory in a dev build only
  it.runIf(__GWEN_DEV__)("a pooled actor reloaded stays hidden", async () => {
    for (const modal of [false, true]) {
      const game = await openPool();
      await game.release(game.acquire());
      if (modal) await game.go.push("Pause");
      game.seen.answers.length = 0;
      await game.reload();
      expect(game.seen.answers, `modal: ${modal}`).toEqual([false]);
      game.acquire();
      expect(game.seen.answers, `modal: ${modal}`).toEqual([false, true]);
    }

    // An actor the game paused, in no pool: hidden until it is resumed.
    const held = await openPool();
    held.acquire();
    held.seen.scope?.pause();
    held.seen.answers.length = 0;
    await held.reload();
    expect(held.seen.answers).toEqual([false]);
    held.seen.scope?.resume();
    expect(held.seen.answers).toEqual([false, true]);

    // A live actor of a sleeping scene is dormant too: it is not taken as pooled.
    const seen = heard();
    const make = () => actorOf("Asleep", seen);
    const Actor = make();
    const Live = defineScene(
      "Live",
      () => {
        const actor = useActor(Actor);
        let spawned = false;
        // `onEnter` runs again at the wake.
        onEnter(() => {
          if (!spawned) actor.spawn();
          spawned = true;
        });
      },
      { keepAlive: true },
    );
    const Shop = defineScene("Shop", () => {});
    const { go } = await open(Live, Shop);
    await go.push("Shop");
    seen.answers.length = 0;
    await hotReplaceActor(Actor, make());
    expect(seen.scope?.state).toBe("asleep");
    expect(seen.answers).toEqual([false]);
    await go.back();
    expect(seen.answers).toEqual([false, true]);
  });

  it("a state hides in a pause", async () => {
    const runs: boolean[][] = [];
    for (const modal of [false, true]) {
      const seen = heard();
      const watch = watching(seen);
      const actors: IGwenScope[] = [];
      const Actor = defineActor("OwnerState", body, () => {
        const scope = getCurrentScope();
        if (scope !== null) actors.push(scope);
        useStates("idle", { idle: { enter: watch } });
        return {};
      });
      const Level = defineScene("Level", () => {
        const spawner = useActor(Actor);
        onEnter(() => void spawner.spawn());
      });
      const { go } = await open(Level, pause());
      actors[0]?.pause();
      if (modal) {
        await go.push("Pause");
        await go.back();
      }
      actors[0]?.resume();
      runs.push(seen.answers);
    }
    expect(runs).toEqual([
      [true, false, true],
      [true, false, true],
    ]);
  });

  it("paused in onReset, hidden until resumed", async () => {
    const game = await openPool(() => {
      const scope = getCurrentScope();
      onReset(() => scope?.pause());
    });
    const id = game.acquire();
    await game.release(id);
    game.acquire();
    expect(game.seen.answers).toEqual([true, false]);
    game.seen.scope?.resume();
    expect(game.seen.answers).toEqual([true, false, true]);
  });

  it("follows a paused system, and a scene", async () => {
    const system = heard();
    const scene = heard();
    const watchSystem = watching(system);
    const watchScene = watching(scene);
    const held: { handle?: { pause(): void; resume(): void } } = {};
    const Level = defineScene(
      "Level",
      () => {
        watchScene();
        held.handle = useSystem(defineSystem("OwnerHeld", watchSystem)());
      },
      { keepAlive: true },
    );
    const Shop = defineScene("Shop", () => {});
    const { go } = await open(Level, Shop, pause());

    system.answers.length = 0;
    held.handle?.pause();
    held.handle?.resume();
    expect(system.answers).toEqual([false, true]);
    expect(scene.answers).toEqual([true]);

    await go.push("Shop");
    await go.back();
    await go.push("Pause");
    expect(scene.answers).toEqual([true, false, true]);
  });

  it("no scope: the error names the caller", async () => {
    const useOwnerVisibility = visibility();
    const seen: boolean[] = [];
    const call = () => useOwnerVisibility("useProbe", (shown) => seen.push(shown));
    let zoneType: string | undefined;
    const zoneSeen: boolean[] = [];
    const Level = defineScene("Level", () => {
      onEnter(() => {
        zoneType = getCurrentScope()?.meta.type;
        useOwnerVisibility("useProbe", (shown) => zoneSeen.push(shown));
      });
    });
    const { engine } = await open(Level);
    // The `onEnter` of a scene runs in a zone: not refused
    expect({ zoneType, zoneSeen }).toEqual({ zoneType: "zone", zoneSeen: [true] });

    for (const run of [call, () => engine.run(call)]) {
      let thrown: unknown;
      try {
        run();
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(GwenContextError);
      expect(thrown).toMatchObject({
        code: "CORE:OUTSIDE_CLEANUP_CONTEXT",
        composable: "useProbe",
      });
    }
    expect(seen).toEqual([]);

    // A plugin setup is a scope: the call follows it, with no error.
    await engine.use(definePlugin(() => ({ name: "owner:setup", setup: () => call() }))());
    expect(seen).toEqual([true]);
  });

  it("a late call in an actor: the error names the caller", async () => {
    const useOwnerVisibility = visibility();
    for (const paused of [false, true]) {
      const seen = heard();
      const Actor = actorOf("Late", seen);
      const Level = defineScene("Level", () => {
        const actors = useActor(Actor);
        onEnter(() => void actors.spawn());
      });
      const { engine } = await open(Level);
      const scope = seen.scope;
      if (scope === null) throw new Error("the actor has no scope");
      if (paused) scope.pause();

      const late: boolean[] = [];
      const call = () => useOwnerVisibility("useProbe", (shown) => late.push(shown));
      let thrown: unknown;
      try {
        engine.run(() => scope.run(call));
      } catch (error) {
        thrown = error;
      }
      expect(thrown, `paused: ${paused}`).toBeInstanceOf(GwenContextError);
      expect(thrown, `paused: ${paused}`).toMatchObject({ composable: "useProbe" });

      // Nothing is followed: a later change of state calls nothing
      scope.resume();
      scope.pause();
      scope.resume();
      expect(late, `paused: ${paused}`).toEqual([]);
    }
  });

  it("two actors apart, silent once ended", async () => {
    const one = heard();
    const two = heard();
    const One = actorOf("First", one);
    const Two = actorOf("Second", two);
    let despawnFirst = (): void => {};
    const Level = defineScene("Level", () => {
      const first = useActor(One);
      const second = useActor(Two);
      onEnter(() => {
        const id = first.spawn();
        despawnFirst = () => first.despawn(id);
        second.spawn();
      });
    });
    const { engine, go } = await open(
      Level,
      defineScene("Menu", () => {}),
    );

    two.scope?.pause();
    expect(one.answers).toEqual([true]);
    expect(two.answers).toEqual([true, false]);

    engine.run(despawnFirst);
    one.scope?.pause();
    one.scope?.resume();
    expect(one.answers).toEqual([true]);

    await go.replace("Menu");
    two.scope?.resume();
    expect(two.answers).toEqual([true, false]);
  });

  it("asleep pause, no sleepHides", async () => {
    expect(await sleepScenarios({ sleepHides: false })).toEqual({
      // A scene pauses its systems while it enters, at the wake too
      level: {
        asleep: { system: [], scene: [] },
        awake: { system: [false, true], scene: [] },
      },
      woken: [[true], [], []],
      released: [[true], [], [false], [], [true]],
      pausedBefore: [[true], [false], [], [], [true]],
      // A pause or a resume made while the scene sleeps is told at once
      pausedAsleep: [[true], [], [false], [], [true]],
      // Its `onReset` pause too: no `true` before the game resumes it
      takenAsleep: [[true], [], [false], [], [], [true]],
      resumedAsleep: [[true], [], [false], [true], []],
    });
    expect(await sleepScenarios()).toEqual({
      level: {
        asleep: { system: [false], scene: [false] },
        awake: { system: [true], scene: [true] },
      },
      woken: [[true], [false], [true]],
      released: [[true], [false], [], [], [true]],
      pausedBefore: [[true], [false], [], [], [true]],
      pausedAsleep: [[true], [false], [], [], [true]],
      takenAsleep: [[true], [false], [], [], [], [true]],
      resumedAsleep: [[true], [false], [], [], [true]],
    });
  });

  it("made during a wake, shown", async () => {
    // `reacting` was hidden for good. `entered` and `born` were shown already.
    for (const made of ["reacting", "entered", "born"] as const) {
      for (const modal of [false, true]) {
        const label = `${made}, modal: ${modal}`;
        expect(await heardAtWake(made, modal), label).toEqual([[true], [false, true]]);
        const kept = await heardAtWake(made, modal, { sleepHides: false });
        expect(kept, `${label}, sleepHides: false`).toEqual([[true], []]);
      }
    }
  });

  it("new state hidden", async () => {
    const seen = heard();
    const watch = watching(seen);
    const actors: IGwenScope[] = [];
    let enterNext = (): void => {};
    const Actor = defineActor("OwnerNewState", body, () => {
      const scope = getCurrentScope();
      if (scope !== null) actors.push(scope);
      const states = useStates("idle", { idle: {}, next: { enter: watch } });
      enterNext = () => states.go("next");
      return {};
    });
    const Level = defineScene("Level", () => {
      const spawner = useActor(Actor);
      onEnter(() => void spawner.spawn());
    });
    const { engine, go } = await open(Level, pause());
    actors[0]?.pause();
    await go.push("Pause");
    engine.run(enterNext);
    expect(seen.answers).toEqual([false]);
    await go.back();
    expect(seen.answers).toEqual([false]);
    actors[0]?.resume();
    expect(seen.answers).toEqual([false, true]);
  });

  it("pause, resume, modal", async () => {
    const seen = heard();
    const Actor = actorOf("UnderModal", seen);
    const Level = defineScene("Level", () => {
      const actors = useActor(Actor);
      onEnter(() => void actors.spawn());
    });
    const { go } = await open(Level, pause());
    await go.push("Pause");
    seen.scope?.pause();
    expect(seen.answers).toEqual([true, false]);
    seen.scope?.resume();
    expect(seen.answers).toEqual([true, false, true]);

    // A pooled actor that the game resumes stays hidden
    for (const modal of [false, true]) {
      const game = await openPool();
      const id = game.acquire();
      if (modal) await game.go.push("Pause");
      await game.release(id);
      game.seen.answers.length = 0;
      game.seen.scope?.resume();
      expect(game.seen.answers, `modal: ${modal}`).toEqual([]);
    }

    // So does one whose acquire fails
    let fails = false;
    const failing = await openPool(() => {
      onReset(() => {
        if (fails) throw new Error("reset failed");
      });
    });
    await failing.release(failing.acquire());
    fails = true;
    failing.seen.answers.length = 0;
    expect(() => failing.acquire()).toThrow("reset failed");
    expect(failing.seen.answers).toEqual([]);

    // A first `show` that throws fails the spawn
    const useOwnerVisibility = visibility();
    const boom = new Error("boom");
    const Broken = defineActor("OwnerBroken", body, () => {
      useOwnerVisibility("useProbe", () => {
        throw boom;
      });
      return {};
    });
    let spawn = (): void => {};
    const { engine } = await open(
      defineScene("Level", () => {
        const actors = useActor(Broken);
        spawn = () => void actors.spawn();
      }),
    );
    expect(() => engine.run(spawn)).toThrow(boom);
  });

  // A hot swap runs the new factory in a dev build only
  it.runIf(__GWEN_DEV__)("reload, no component", async () => {
    const game = await openPool(undefined, false, undefined, bare);
    await game.release(game.acquire());
    await game.go.push("Pause");
    game.seen.answers.length = 0;
    await game.reload();
    expect(game.seen.answers).toEqual([false]);
    game.acquire();
    expect(game.seen.answers).toEqual([false, true]);
  });

  it.runIf(__GWEN_DEV__)("reload, paused", async () => {
    const held = await openPool();
    held.acquire();
    held.seen.scope?.pause();
    await held.go.push("Pause");
    held.seen.answers.length = 0;
    await held.reload();
    expect(held.seen.answers).toEqual([false]);
    held.seen.scope?.resume();
    expect(held.seen.answers).toEqual([false, true]);

    // Released, then resumed by the game: it still waits in its pool
    const game = await openPool();
    await game.release(game.acquire());
    game.seen.scope?.resume();
    await game.go.push("Pause");
    game.seen.answers.length = 0;
    await game.reload();
    expect(game.seen.answers).toEqual([false]);
  });
});
