/**
 * @file `useActor(X).spawn()` and `spawnOnce()` while a `defineScene` factory runs reject with
 * `CORE:SCENE_SPAWN_IN_FACTORY`, through `startScenes` on a real engine. Public API only. The
 * dev and prod projects of `vitest.wasm.config.ts` both run it.
 */

import { afterEach, describe, expect, it } from "vitest";
import type { GwenSceneNavigator } from "@gwenjs/schema";
import { defineComponent, Types } from "@gwenjs/core";
import type { GwenEngine } from "@gwenjs/core";
import { startScenes } from "@gwenjs/core/bootstrap";
import { createEngine } from "@gwenjs/core/node";
import { defineActor, definePrefab, useActor } from "@gwenjs/core/actor";
import { defineScene, onEnter, useSystem } from "@gwenjs/core/scene";
import type { SceneFactory } from "@gwenjs/core/scene";
import { defineSystem, onUpdate } from "@gwenjs/core/system";

const CODE = "CORE:SCENE_SPAWN_IN_FACTORY";

const engines: GwenEngine[] = [];

afterEach(async () => {
  const stops = await Promise.allSettled(engines.splice(0).map((engine) => engine.stop()));
  const failed = stops.find((stop) => stop.status === "rejected");
  if (failed) throw failed.reason;
});

async function boot(): Promise<GwenEngine> {
  const engine = await createEngine({ maxEntities: 128 });
  engines.push(engine);
  await engine.startExternal();
  return engine;
}

function manifestOf(...scenes: SceneFactory[]): (r: { register(s: SceneFactory): void }) => void {
  return (registry) => scenes.forEach((scene) => registry.register(scene));
}

function navOf(engine: GwenEngine): GwenSceneNavigator {
  const navigator = engine.tryInject("scenes");
  expect(navigator, "scenes navigator").toBeDefined();
  if (navigator === undefined) throw new Error("no navigator");
  return navigator;
}

/** What a start gives: the scene in place, or the code and message of the error it rejected with. */
async function outcome(
  start: () => Promise<unknown>,
  read: () => Record<string, unknown>,
): Promise<Record<string, unknown>> {
  try {
    await start();
    return { ...read(), error: null };
  } catch (error) {
    if (error instanceof Error) {
      const code = "code" in error ? error.code : undefined;
      return { error: { code, message: error.message } };
    }
    return { error: String(error) };
  }
}

/** The code, and whether the message names the scene and `onEnter`, of a rejected start. */
function refusal(got: Record<string, unknown>, scene: string): unknown {
  const error = got.error;
  if (typeof error !== "object" || error === null) return got;
  const code = "code" in error ? error.code : undefined;
  const message = "message" in error ? String(error.message) : "";
  return { code, namesScene: message.includes(scene), namesOnEnter: message.includes("onEnter") };
}

const Hp = defineComponent({ name: "SpawnInFactoryHp", schema: { value: Types.f32 } });
const Prefab = definePrefab([{ def: Hp, defaults: { value: 1 } }]);
const REFUSED = { code: CODE, namesScene: true, namesOnEnter: true };

describe("spawn in a scene factory", () => {
  it("a factory spawn rejects startScenes with SCENE_SPAWN_IN_FACTORY naming the scene and onEnter", async () => {
    const engine = await boot();
    const Mover = defineActor("SpawnInFactoryMoverA", Prefab, () => {});
    const Level = defineScene("SpawnInFactoryLevelA", () => {
      useActor(Mover).spawn();
    });
    const got = await outcome(
      () => startScenes(engine, manifestOf(Level), "SpawnInFactoryLevelA"),
      () => ({ current: navOf(engine).current }),
    );
    expect(refusal(got, "SpawnInFactoryLevelA")).toEqual(REFUSED);
  });

  it("a factory spawn after an earlier scene installed the actor rejects and rolls back to the first scene", async () => {
    const engine = await boot();
    const Mover = defineActor("SpawnInFactoryMoverB", Prefab, () => {});
    const First = defineScene("SpawnInFactoryFirstB", () => {
      const mover = useActor(Mover);
      onEnter(() => void mover.spawn());
    });
    const Second = defineScene("SpawnInFactorySecondB", () => {
      useActor(Mover).spawn();
    });
    await startScenes(engine, manifestOf(First, Second), "SpawnInFactoryFirstB");
    const got = await outcome(
      () => navOf(engine).replace("SpawnInFactorySecondB"),
      () => ({ current: navOf(engine).current }),
    );
    expect({
      refused: refusal(got, "SpawnInFactorySecondB"),
      current: navOf(engine).current,
    }).toEqual({ refused: REFUSED, current: "SpawnInFactoryFirstB" });
  });

  it("a factory spawnOnce rejects with SCENE_SPAWN_IN_FACTORY", async () => {
    const engine = await boot();
    const Mover = defineActor("SpawnInFactoryMoverC", Prefab, () => {});
    const Level = defineScene("SpawnInFactoryLevelC", () => {
      useActor(Mover).spawnOnce();
    });
    const got = await outcome(
      () => startScenes(engine, manifestOf(Level), "SpawnInFactoryLevelC"),
      () => ({ current: navOf(engine).current }),
    );
    expect(refusal(got, "SpawnInFactoryLevelC")).toEqual(REFUSED);
  });

  it("scene X spawns from onUpdate and a system on frame 1 while a factory spawn in scene Y rejects", async () => {
    const engine = await boot();
    const Mover = defineActor("SpawnInFactoryMoverD", Prefab, () => {});
    let count = (): number => -1;
    const X = defineScene("SpawnInFactoryXD", () => {
      const mover = useActor(Mover);
      count = () => mover.count();
      let once = false;
      onUpdate(() => {
        if (once) return;
        once = true;
        mover.spawn();
      });
    });
    const RejectedMover = defineActor("SpawnInFactoryMoverF", Prefab, () => {});
    const Y = defineScene("SpawnInFactoryYD", () => {
      useActor(RejectedMover).spawn();
    });
    const started = await outcome(
      () => startScenes(engine, manifestOf(X, Y), "SpawnInFactoryXD"),
      () => ({ current: navOf(engine).current }),
    );
    await engine.advance(1 / 60);
    const afterFrame = count();

    const SystemMover = defineActor("SpawnInFactoryMoverE", Prefab, () => {});
    const Z = defineScene("SpawnInFactoryZD", () => {
      const mover = useActor(SystemMover);
      count = () => mover.count();
      useSystem(
        defineSystem("SpawnInFactorySystemD", () => {
          let once = false;
          onUpdate(() => {
            if (once) return;
            once = true;
            mover.spawn();
          });
        })(),
      );
    });
    const second = await boot();
    const ZStarted = await outcome(
      () => startScenes(second, manifestOf(Z), "SpawnInFactoryZD"),
      () => ({ current: navOf(second).current }),
    );
    await second.advance(1 / 60);
    const afterSystem = count();

    const third = await boot();
    const rejected = await outcome(
      () => startScenes(third, manifestOf(Y), "SpawnInFactoryYD"),
      () => ({ current: navOf(third).current }),
    );

    expect({
      x: started,
      frameOne: afterFrame,
      z: ZStarted,
      systemFrameOne: afterSystem,
      y: refusal(rejected, "SpawnInFactoryYD"),
    }).toEqual({
      x: { current: "SpawnInFactoryXD", error: null },
      frameOne: 1,
      z: { current: "SpawnInFactoryZD", error: null },
      systemFrameOne: 1,
      y: { code: CODE, namesScene: true, namesOnEnter: true },
    });
  });
});
