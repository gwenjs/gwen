/** Dev only: a hot swap in a covered or sleeping scene does not leave the new scope paused. */
import { afterEach, describe, expect, it } from "vitest";
import type { GwenPlugin, GwenSceneNavigator } from "@gwenjs/schema";

import { defineActor, onStart } from "../../src/actor/runtime/define-actor";
import { definePrefab } from "../../src/actor/runtime/define-prefab";
import { defineActorPool } from "../../src/actor/runtime/pool/define-actor-pool";
import { useActorPool } from "../../src/actor/runtime/pool/use-actor-pool";
import { useActor } from "../../src/actor/runtime/use-actor";
import { useActorLookup } from "../../src/actor/runtime/use-actor-lookup";
import { useChildren } from "../../src/actor/runtime/use-children";
import type { ActorDefinition } from "../../src/actor/runtime/types";
import * as bootstrap from "../../src/bootstrap.js";
import type { GwenEngine } from "../../src/index.js";
import { hotReplaceActor, hotReplaceSystem } from "../../src/hmr-entry.js";
import { defineScene, onEnter, useSystem } from "../../src/scene-entry.js";
import type { SceneFactory, SystemHandle } from "../../src/scene-entry.js";
import { defineComponent, Types } from "../../src/schema";
import { defineSystem, onUpdate } from "../../src/system/runtime/define-system";
import {
  boot,
  manifestOf,
  navigatorOf,
  plainScenes,
  stopEngines,
} from "../scene/support/scene-nav-harness.js";

const log: string[] = [];

afterEach(async () => {
  log.length = 0;
  await stopEngines();
});

const Hp = defineComponent({ name: "CoveredHp", schema: { hp: Types.f32 } });
const prefab = definePrefab([{ def: Hp, defaults: { hp: 1 } }]);

/** An actor that logs its start and each tick under `name:tag`. */
const unit = (name: string, tag: string) =>
  defineActor(name, prefab, () => {
    onStart(() => void log.push(`${name}:${tag}:start`));
    onUpdate(() => void log.push(`${name}:${tag}:tick`));
    return { tag: (): string => tag };
  });

/** A `Parent` of `child` that spawns one in its `onStart` when `spawns` is true. */
const parentOf = (child: ReturnType<typeof unit>, spawns: boolean) =>
  defineActor("Parent", prefab, () => {
    const handle = useActor(child);
    if (spawns) onStart(() => void handle.spawn());
  });

const system = (name: string, tag: string) =>
  defineSystem(name, () => {
    onUpdate(() => void log.push(`${name}:${tag}:tick`));
  });

/** A `Game` scene that spawns one `actor` on its first entry: a wake spawns nothing. */
const spawning = <Api>(actor: ActorDefinition<void, Api>, keepAlive = false) =>
  defineScene(
    "Game",
    () => {
      const handle = useActor(actor);
      onEnter((_params, { fresh }) => {
        if (fresh) handle.spawn();
      });
    },
    { keepAlive },
  );

/** `game` running on a new engine, next to a modal overlay `Pause` and a plain scene `Side`. */
async function play(plugins: GwenPlugin[], game: SceneFactory) {
  const engine = await boot();
  for (const plugin of plugins) await engine.use(plugin);
  const Pause = defineScene("Pause", () => {}, { overlay: "modal" });
  await bootstrap.startScenes(engine, manifestOf(game, Pause, ...plainScenes("Side")), "Game");
  await engine.advance(0.016);
  return { engine, nav: navigatorOf(engine) };
}

/** What the next frame logs. */
async function frame(engine: GwenEngine): Promise<string[]> {
  log.length = 0;
  await engine.advance(0.016);
  return log.splice(0);
}

/** Run `swap` under the modal overlay, then close it. */
async function swapCovered(
  engine: GwenEngine,
  nav: GwenSceneNavigator,
  swap: () => Promise<unknown>,
) {
  await nav.push("Pause");
  log.length = 0;
  await swap();
  const atSwap = log.splice(0);
  const covered = await frame(engine);
  await nav.close("Pause");
  return { atSwap, covered };
}

describe.runIf(__GWEN_DEV__)("a hot swap in a covered or sleeping scene", () => {
  it("a covered actor runs its new onUpdate", async () => {
    const Unit = unit("unit", "old");
    const { engine, nav } = await play([Unit._plugin], spawning(Unit));

    await swapCovered(engine, nav, () => hotReplaceActor(Unit, unit("unit", "new")));

    expect(await frame(engine)).toEqual(["unit:new:tick"]);
  });

  it("a covered actor runs its new onStart once", async () => {
    const Unit = unit("unit", "old");
    const { engine, nav } = await play([Unit._plugin], spawning(Unit));

    const { atSwap } = await swapCovered(engine, nav, () =>
      hotReplaceActor(Unit, unit("unit", "new")),
    );
    await engine.advance(0.016);
    await engine.advance(0.016);

    expect({ atSwap, later: log.filter((line) => line.endsWith(":start")) }).toEqual({
      atSwap: ["unit:new:start"],
      later: [],
    });
  });

  it("useActor and useActorLookup find a covered actor", async () => {
    const Unit = unit("unit", "old");
    const { engine, nav } = await play([Unit._plugin], spawning(Unit));
    const [id] = [...Unit._instances.keys()];

    await swapCovered(engine, nav, () => hotReplaceActor(Unit, unit("unit", "new")));

    const found = engine.run(() => ({
      handle: useActor(Unit)
        .getAll()
        .map((api) => api.tag()),
      lookup: id === undefined ? undefined : useActorLookup(Unit).get(id)?.tag(),
    }));
    expect(found).toEqual({ handle: ["new"], lookup: "new" });
  });

  it("a sleeping pooled actor stays asleep beside its awake sibling", async () => {
    const Unit = unit("unit", "old");
    const Pool = defineActorPool(Unit, { size: 2 });
    let acquire = (): void => {};
    const Game = defineScene("Game", () => {
      const pool = useActorPool(Pool);
      onEnter(() => {
        pool.acquire();
        pool.release(pool.acquire());
      });
      acquire = () => void pool.acquire();
    });
    const { engine, nav } = await play([Unit._plugin, Pool.plugin], Game);

    const { atSwap } = await swapCovered(engine, nav, () =>
      hotReplaceActor(Unit, unit("unit", "new")),
    );
    const asleep = await frame(engine);
    acquire();
    const acquired = await frame(engine);

    expect({ atSwap, asleep, acquired }).toEqual({
      atSwap: ["unit:new:start"],
      asleep: ["unit:new:tick"],
      acquired: ["unit:new:tick", "unit:new:tick"],
    });
  });

  it("a swapped actor runs only after the close", async () => {
    const Unit = unit("unit", "old");
    const { engine, nav } = await play([Unit._plugin], spawning(Unit));

    const { covered } = await swapCovered(engine, nav, () =>
      hotReplaceActor(Unit, unit("unit", "new")),
    );

    expect({ covered, closed: await frame(engine) }).toEqual({
      covered: [],
      closed: ["unit:new:tick"],
    });
  });

  it("a covered system runs its new onUpdate", async () => {
    const Ticker = system("ticker", "old");
    const Game = defineScene("Game", () => void useSystem(Ticker()));
    const { engine, nav } = await play([], Game);

    await swapCovered(engine, nav, () => hotReplaceSystem(Ticker, system("ticker", "new")));

    expect(await frame(engine)).toEqual(["ticker:new:tick"]);
  });

  it("an awake covered pooled actor runs again", async () => {
    const Unit = unit("unit", "old");
    const Pool = defineActorPool(Unit, { size: 1 });
    const Game = defineScene("Game", () => {
      const pool = useActorPool(Pool);
      onEnter(() => void pool.acquire());
    });
    const { engine, nav } = await play([Unit._plugin, Pool.plugin], Game);

    await swapCovered(engine, nav, () => hotReplaceActor(Unit, unit("unit", "new")));

    expect(await frame(engine)).toEqual(["unit:new:tick"]);
  });

  it("a child swapped without its parent runs again", async () => {
    const Child = unit("child", "old");
    const Parent = defineActor("Parent", prefab, () => {
      const children = useChildren();
      onStart(() => void children.add(Child));
    });
    const { engine, nav } = await play([Child._plugin, Parent._plugin], spawning(Parent));

    await swapCovered(engine, nav, () => hotReplaceActor(Child, unit("child", "new")));

    expect(await frame(engine)).toEqual(["child:new:tick"]);
  });

  it("an actor swapped in a keepAlive scene runs after back", async () => {
    const Unit = unit("unit", "old");
    const { engine, nav } = await play([Unit._plugin], spawning(Unit, true));
    await nav.push("Side");

    await hotReplaceActor(Unit, unit("unit", "new"));
    const asleep = await frame(engine);
    await nav.back();

    expect({ asleep, awake: await frame(engine) }).toEqual({
      asleep: [],
      awake: ["unit:new:tick"],
    });
  });

  it("a developer paused system stays paused beside a running one", async () => {
    const Held = system("held", "old");
    const Witness = system("witness", "old");
    const handles: SystemHandle[] = [];
    const Game = defineScene("Game", () => {
      handles.push(useSystem(Held()));
      useSystem(Witness());
    });
    const { engine, nav } = await play([], Game);
    for (const handle of handles) handle.pause();

    await swapCovered(engine, nav, async () => {
      await hotReplaceSystem(Held, system("held", "new"));
      await hotReplaceSystem(Witness, system("witness", "new"));
    });
    const paused = await frame(engine);
    for (const handle of handles) handle.resume();
    const resumed = await frame(engine);

    expect({ paused, resumed }).toEqual({
      paused: ["witness:new:tick"],
      resumed: ["held:new:tick", "witness:new:tick"],
    });
  });

  it("a child spawned by a covered parent swap waits for the close", async () => {
    const Child = unit("child", "old");
    const Parent = parentOf(Child, false);
    const { engine, nav } = await play([Child._plugin, Parent._plugin], spawning(Parent));

    const { covered } = await swapCovered(engine, nav, () =>
      hotReplaceActor(Parent, parentOf(Child, true)),
    );

    expect({ covered, closed: await frame(engine) }).toEqual({
      covered: [],
      closed: ["child:old:tick"],
    });
  });

  it("a spawn in onStart under a sleeping scene is refused", async () => {
    const Child = unit("child", "old");
    const Parent = parentOf(Child, false);
    const { engine, nav } = await play([Child._plugin, Parent._plugin], spawning(Parent, true));
    const errors: unknown[] = [];
    engine.errors.on((event) => void errors.push({ code: event.code, cause: event.error }));
    await nav.push("Side");

    const report = await hotReplaceActor(Parent, parentOf(Child, true));
    await nav.back();

    expect({ report, errors, children: Child._instances.size }).toEqual({
      report: { status: "applied", kind: "actor", name: "Parent", count: 0, failed: 1 },
      errors: [
        {
          code: "CORE:PLUGIN_RUNTIME_ERROR",
          cause: expect.objectContaining({ code: "CORE:ACTOR_SPAWN_AFTER_SCOPE_END" }),
        },
      ],
      children: 0,
    });
  });
});
