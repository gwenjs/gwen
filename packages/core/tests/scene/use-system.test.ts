import { stubComponent } from "../helpers/stub-component";
import { afterEach, describe, it, expect } from "vitest";
import { defineScene } from "../../src/scene/runtime/define-scene";
import { useSystem } from "../../src/scene/runtime/scene-context";
import { GwenContextError } from "../../src/engine/context";
import { startScenes } from "../../src/bootstrap.js";
import { defineSystem, onUpdate, onRender } from "../../src/system/runtime/define-system";
import { defineActor } from "../../src/actor/runtime/define-actor";
import { useActor } from "../../src/actor/runtime/use-actor";
import { definePrefab } from "../../src/actor/runtime/define-prefab";
import type { SystemHandle } from "../../src/scene/runtime/system-handle";
import type { GwenEngine } from "../../src/index.js";
import type { GwenPlugin } from "../../src/engine/engine-types.js";
import { boot, manifestOf, navigatorOf, stopEngines } from "./support/scene-nav-harness.js";

const Position = stubComponent("Position");
const SimplePrefab = definePrefab([{ def: Position, defaults: { x: 0, y: 0 } }]);

afterEach(stopEngines);

function makePlugin(name: string): GwenPlugin {
  return { name, setup() {} };
}

/** A plugin that logs its name into `log` when the engine installs it. */
function loggedPlugin(name: string, log: string[]): GwenPlugin {
  return {
    name,
    setup() {
      log.push(name);
    },
  };
}

/** The names of the plugins `engine` installs from now on, in install order. */
function watchInstalls(engine: GwenEngine): string[] {
  const names: string[] = [];
  engine.hooks.hook("plugin:registered", (name) => void names.push(name));
  return names;
}

describe("useSystem — basic API", () => {
  it("returns a SystemHandle", async () => {
    const engine = await boot();
    let handle!: SystemHandle;

    const MyScene = defineScene("Test", () => {
      handle = useSystem(makePlugin("A"));
    });

    await startScenes(engine, manifestOf(MyScene), "Test");
    expect(typeof handle.pause).toBe("function");
    expect(typeof handle.resume).toBe("function");
    expect(typeof handle.destroy).toBe("function");
  });

  it("throws GwenContextError outside a scene factory", () => {
    expect(() => useSystem(makePlugin("X"))).toThrow(GwenContextError);
  });

  it("installs the wrapped plugin when the scene starts", async () => {
    const engine = await boot();
    const log: string[] = [];
    const MyScene = defineScene("Test", () => {
      useSystem(loggedPlugin("SysA", log));
    });

    await startScenes(engine, manifestOf(MyScene), "Test");

    expect(log).toEqual(["SysA"]);
  });

  it("multiple useSystem calls install independent plugins in order", async () => {
    const engine = await boot();
    const log: string[] = [];
    const MyScene = defineScene("Test", () => {
      useSystem(loggedPlugin("Sys1", log));
      useSystem(loggedPlugin("Sys2", log));
      useSystem(loggedPlugin("Sys3", log));
    });

    await startScenes(engine, manifestOf(MyScene), "Test");

    expect(log).toEqual(["Sys1", "Sys2", "Sys3"]);
  });
});

describe("useSystem — collect pass (auto-install actor deps)", () => {
  it("actor used inside defineSystem is auto-installed before the system", async () => {
    const engine = await boot();
    const installs = watchInstalls(engine);
    const AsteroidActor = defineActor(SimplePrefab, () => {});
    const SpawnSystem = defineSystem("Spawn", () => {
      useActor(AsteroidActor); // actor dep inside system
    });

    const MyScene = defineScene("Test", () => {
      useSystem(SpawnSystem());
    });

    await startScenes(engine, manifestOf(MyScene), "Test");

    // AsteroidActor._plugin must be installed BEFORE SpawnSystem
    const actorIdx = installs.indexOf(AsteroidActor._plugin.name);
    const systemIdx = installs.findIndex((n) => n === "Spawn");
    expect(actorIdx).toBeGreaterThanOrEqual(0);
    expect(actorIdx).toBeLessThan(systemIdx);
  });

  it("actor used in both scene factory and system is installed once", async () => {
    const engine = await boot();
    const installs = watchInstalls(engine);
    const EnemyActor = defineActor(SimplePrefab, () => {});
    const EnemySystem = defineSystem("EnemySys", () => {
      useActor(EnemyActor);
    });

    const MyScene = defineScene("Test", () => {
      useActor(EnemyActor); // direct scene declaration
      useSystem(EnemySystem()); // system also uses it via collect pass
    });

    await startScenes(engine, manifestOf(MyScene), "Test");

    expect(installs.filter((n) => n === EnemyActor._plugin.name)).toHaveLength(1);
  });

  it("system with DI dep does not cause collect pass errors", async () => {
    const engine = await boot();
    let ticks = 0;
    const PlayerActor = defineActor(SimplePrefab, () => {
      return { heal: () => {} };
    });

    const HealSystem = defineSystem((_player: { heal(): void }) => {
      onUpdate(() => {
        ticks += 1;
      });
    });

    const MyScene = defineScene("Test", () => {
      const player = useActor(PlayerActor);
      useSystem(HealSystem(player));
    });

    await startScenes(engine, manifestOf(MyScene), "Test");
    await engine.advance(0.016);

    expect(ticks).toBe(1);
  });
});

describe("useSystem — SystemHandle gating within scene", () => {
  it("paused system's onUpdate does not fire", async () => {
    const engine = await boot();
    const fired: string[] = [];
    let handle!: SystemHandle;

    const Paused = defineSystem("PauseTest", () => {
      onUpdate(() => void fired.push("paused"));
    });
    const Live = defineSystem("LiveTest", () => {
      onUpdate(() => void fired.push("live"));
    });

    const MyScene = defineScene("Test", () => {
      handle = useSystem(Paused());
      useSystem(Live());
    });

    await startScenes(engine, manifestOf(MyScene), "Test");

    handle.pause();
    await engine.advance(0.016);
    expect(fired).toEqual(["live"]);
  });

  it("onRender fires via useSystem + registerScenes pattern (playground scenario)", async () => {
    const engine = await boot();
    const updateLog: string[] = [];
    const renderLog: string[] = [];

    const TitleSystem = defineSystem("TitleSystem", () => {
      onUpdate(() => updateLog.push("update"));
      onRender(() => renderLog.push("render"));
    });

    const GameSystem = defineSystem("GameSystem", () => {
      onUpdate(() => updateLog.push("game-update"));
    });

    const MenuScene = defineScene("menu", () => {
      useSystem(TitleSystem());
    });

    const GameScene = defineScene("game", () => {
      useSystem(GameSystem());
    });

    await startScenes(engine, manifestOf(GameScene, MenuScene), "menu");
    await engine.advance(0.016);

    expect(updateLog).toContain("update");
    expect(renderLog).toContain("render");

    await navigatorOf(engine).replace("game");
    await engine.advance(0.016);

    expect(updateLog).toContain("game-update");
  });
});
