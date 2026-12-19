import { describe, expect, it } from "vitest";

import { defineActor, definePrefab, useActor } from "../../src/actor/index.js";
import { startScenes } from "../../src/bootstrap.js";
import { defineScene, onEnter, useScenes, useSystem } from "../../src/scene-entry.js";
import { defineSystem, onUpdate } from "../../src/system/index.js";
import { createRealEngine } from "./harness.js";

const MAIN = "menu";

interface ActivationCounts {
  onEnterBeforeFrame: number;
  onEnterCount: number;
  actorCount: number;
  sceneEnterCount: number;
  menuTicks: number;
  otherTicks: number;
  currentFromSystem: string | null | undefined;
}

/**
 * Boots a real engine as the generated bootstrap does: `startScenes(engine, manifest, main)`,
 * then `startExternal` and one frame. The `other` scene is registered and never entered.
 */
async function bootMenu(): Promise<ActivationCounts> {
  const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
  const { engine } = handle;
  const seenEnter: string[] = [];
  const onSceneEnter = (name: string): void => {
    seenEnter.push(name);
  };
  engine.hooks.hook("scene:enter", onSceneEnter);

  let onEnterCount = 0;
  let menuTicks = 0;
  let otherTicks = 0;
  let currentFromSystem: string | null | undefined;

  try {
    const Prefab = definePrefab([]);
    const Player = defineActor(Prefab, () => ({ tag: "player" }));
    const OtherTick = defineSystem("other-tick", () => {
      onUpdate(() => {
        otherTicks += 1;
      });
    });
    const MenuTick = defineSystem("menu-tick", () => {
      onUpdate(() => {
        menuTicks += 1;
        currentFromSystem = useScenes().current;
      });
    });

    const Menu = defineScene(MAIN, () => {
      const player = useActor(Player);
      useSystem(MenuTick());
      onEnter(() => {
        onEnterCount += 1;
        player.spawnOnce();
      });
    });
    const Other = defineScene("other", () => {
      useSystem(OtherTick());
    });

    await startScenes(
      engine,
      (registry) => {
        registry.register(Menu);
        registry.register(Other);
      },
      MAIN,
    );
    const onEnterBeforeFrame = onEnterCount;
    await engine.startExternal();
    await engine.advance(1 / 60);

    return {
      onEnterBeforeFrame,
      onEnterCount,
      actorCount: Player._instances.size,
      sceneEnterCount: seenEnter.length,
      menuTicks,
      otherTicks,
      currentFromSystem,
    };
  } finally {
    engine.hooks.removeHook("scene:enter", onSceneEnter);
    await handle.dispose();
  }
}

describe("initial scene activation", () => {
  it("startScenes enters the main scene once before the first frame", async () => {
    const counts = await bootMenu();
    expect({
      onEnterBeforeFrame: counts.onEnterBeforeFrame,
      onEnterCount: counts.onEnterCount,
      sceneEnterCount: counts.sceneEnterCount,
      actorCount: counts.actorCount,
      menuTicks: counts.menuTicks,
      otherTicks: counts.otherTicks,
    }).toEqual({
      onEnterBeforeFrame: 1,
      onEnterCount: 1,
      sceneEnterCount: 1,
      actorCount: 1,
      menuTicks: 1,
      otherTicks: 0,
    });
  });

  it("useScenes().current is the main scene when read from a system", async () => {
    const counts = await bootMenu();
    expect(counts.currentFromSystem).toBe(MAIN);
  });
});
