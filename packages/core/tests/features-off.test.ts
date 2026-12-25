/** @file `holdSimulation` and `useScenes` with their build flag off: the code and the message. Each test reloads, the flags are read at load. */

import { afterEach, describe, expect, it, vi } from "vitest";

import { CoreErrorCodes } from "../src/errors.generated.js";
import type { GwenEngine } from "../src/index.js";
import type { ActorDefinition } from "../src/actor/runtime/types.js";

declare const __GWEN_DEV__: boolean;

const engines: GwenEngine[] = [];

afterEach(async () => {
  vi.unstubAllGlobals();
  const stops = await Promise.allSettled(engines.splice(0).map((engine) => engine.stop()));
  const failed = stops.find((stop) => stop.status === "rejected");
  if (failed) throw failed.reason;
});

/** What `run` throws, or `undefined` when it returns. */
function thrown(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  return undefined;
}

/** The message of a thrown value, or a marker when nothing was thrown. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "nothing was thrown";
}

/** The code of a thrown value, or a marker when nothing was thrown. */
function codeOf(error: unknown): unknown {
  return typeof error === "object" && error !== null && "code" in error
    ? error.code
    : "nothing was thrown";
}

/** An engine built after the flag `__GWEN_SIM_HOLD__` was set off. */
async function engineWithoutHold(): Promise<GwenEngine> {
  vi.stubGlobal("__GWEN_SIM_HOLD__", false);
  vi.resetModules();
  const { createEngine } = await import("../src/node.js");
  const engine = await createEngine({ maxEntities: 16 });
  engines.push(engine);
  await engine.startExternal();
  return engine;
}

/** `useScenes()` as it reads with the flag `__GWEN_SCENE_NAV__` off. */
async function useScenesWithoutNavigation(): Promise<() => unknown> {
  vi.stubGlobal("__GWEN_SCENE_NAV__", false);
  vi.resetModules();
  const { useScenes } = await import("../src/scene/runtime/use-scenes.js");
  return useScenes;
}

/** The `init` calls and the `x` row of a spawn of a prefab with an `init`, with `__GWEN_PREFAB_INIT__` set to `flag`. */
async function spawnWithPrefabInit(flag: boolean): Promise<{ inits: number; x: unknown }> {
  vi.stubGlobal("__GWEN_PREFAB_INIT__", flag);
  vi.resetModules();
  const node = await import("../src/node.js");
  const actor = await import("../src/actor/index.js");
  const schema = await import("../src/schema.js");
  const Pos = schema.defineComponent({
    name: "FeaturesOffInitPos",
    schema: { x: schema.Types.f32 },
    defaults: { x: 0 },
  });
  let inits = 0;
  const Unit = actor.defineActor(
    "features-off-init",
    actor.definePrefab([Pos], {
      init: (props: { x: number }, set) => {
        inits += 1;
        set(Pos, { x: props.x });
      },
    }),
    () => {},
  );
  const engine = await node.createEngine({ maxEntities: 16 });
  engines.push(engine);
  await engine.startExternal();
  await engine.use(Unit._plugin);
  const id = Unit._plugin.spawn({ x: 3 });
  return { inits, x: engine.getComponent(id, Pos)?.x };
}

/**
 * One `defineActor` call per form with `__GWEN_ACTOR_WITHOUT_PREFAB__` set to `flag` (`undefined`:
 * not set): `"alive"` once the actor spawned, else the code of the refusal.
 */
async function actorForms(flag: boolean | undefined): Promise<Record<string, unknown>> {
  vi.unstubAllGlobals();
  if (flag !== undefined) vi.stubGlobal("__GWEN_ACTOR_WITHOUT_PREFAB__", flag);
  vi.resetModules();
  const node = await import("../src/node.js");
  const actor = await import("../src/actor/index.js");
  const engine = await node.createEngine({ maxEntities: 16 });
  engines.push(engine);
  await engine.startExternal();
  const spawned = async (build: () => ActorDefinition<void, unknown>): Promise<unknown> => {
    let definition: ActorDefinition<void, unknown>;
    try {
      definition = build();
    } catch (error) {
      return codeOf(error);
    }
    await engine.use(definition.plugin);
    return engine.isAlive(definition._plugin.spawn()) ? "alive" : "dead";
  };
  return {
    prefab: await spawned(() => actor.defineActor(actor.definePrefab([]), () => {})),
    factory: await spawned(() => actor.defineActor(() => {})),
    named: await spawned(() => actor.defineActor("features-off-actor", () => {})),
  };
}

/** The nodes an actor with no prefab gets from `at: [1, 2, 3]`, with `__GWEN_ACTOR_PLACE_3D__` set to `flag`. */
async function barePlaceNodes(flag: boolean | undefined): Promise<Record<string, unknown>> {
  vi.unstubAllGlobals();
  if (flag !== undefined) vi.stubGlobal("__GWEN_ACTOR_PLACE_3D__", flag);
  vi.resetModules();
  const node = await import("../src/node.js");
  const actor = await import("../src/actor/index.js");
  const Unit = actor.defineActor("features-off-place", () => {});
  const engine = await node.createEngine({ maxEntities: 16 });
  engines.push(engine);
  await engine.startExternal();
  await engine.use(Unit.plugin);
  const id = engine.run(() => actor.useActor(Unit).spawn({ at: [1, 2, 3] }));
  const wasm = engine.tryInject("wasm:bridge")?.engine();
  const { entityIndex } = await import("../src/types/entity.js");
  return {
    node2: wasm?.has_entity_transform?.(entityIndex(id)),
    node3: wasm?.transform3d_has?.(entityIndex(id)),
  };
}

describe("a use of a feature whose flag is off", () => {
  it("holdSimulation throws CORE:FEATURE_DISABLED with the flag off and holds nothing", async () => {
    const engine = await engineWithoutHold();

    const error = thrown(() => engine.time.holdSimulation("game"));

    expect({
      code: codeOf(error),
      names: messageOf(error).includes("simulationHold"),
      paused: engine.time.simulationPaused,
      holds: engine.time.simulationHoldReasons,
    }).toEqual({
      code: CoreErrorCodes.FEATURE_DISABLED,
      names: true,
      paused: false,
      holds: [],
    });
  });

  it("the dev message says to set features.<feature> in gwen.config.ts, never src", async () => {
    const useScenes = await useScenesWithoutNavigation();
    const engine = await engineWithoutHold();
    const messages = {
      useScenes: messageOf(thrown(() => useScenes())),
      hold: messageOf(thrown(() => engine.time.holdSimulation("game"))),
    };

    const expected = __GWEN_DEV__
      ? {
          useScenes:
            '[useScenes()] useScenes() needs the build feature "sceneNavigation", which is off in this build. Set features.sceneNavigation = true in gwen.config.ts.',
          hold: '[holdSimulation()] holdSimulation() needs the build feature "simulationHold", which is off in this build. Set features.simulationHold = true in gwen.config.ts.',
        }
      : {
          useScenes: "[useScenes()] features.sceneNavigation is off (useScenes())",
          hold: "[holdSimulation()] features.simulationHold is off (holdSimulation())",
        };
    expect({
      useScenes: messages.useScenes.split("\n")[0],
      hold: messages.hold.split("\n")[0],
      mentionsSrc: Object.values(messages).some((message) => message.includes("src/")),
    }).toEqual({ ...expected, mentionsSrc: false });
  });

  it("prefabInit off runs no init, on writes the rows", async () => {
    const off = await spawnWithPrefabInit(false);
    const on = await spawnWithPrefabInit(true);

    expect({ off, on }).toEqual({ off: { inits: 0, x: 0 }, on: { inits: 1, x: 3 } });
  });

  it("actorWithoutPrefab off and on", async () => {
    const off = await actorForms(false);
    const on = await actorForms(true);
    const unset = await actorForms(undefined);

    const refused = CoreErrorCodes.DEFINITION_INCOMPLETE;
    const works = { prefab: "alive", factory: "alive", named: "alive" };
    expect({ off, on, unset }).toEqual({
      off: { prefab: "alive", factory: refused, named: refused },
      on: works,
      unset: works,
    });
  });

  it("actorPlace3d off and on", async () => {
    const off = await barePlaceNodes(false);
    const on = await barePlaceNodes(true);
    const unset = await barePlaceNodes(undefined);

    const deep = { node2: false, node3: true };
    expect({ off, on, unset }).toEqual({
      off: { node2: true, node3: false },
      on: deep,
      unset: deep,
    });
  });
});
