import { describe, expect, it } from "vitest";

import { startScenes } from "../../src/bootstrap.js";
import { defineScene, onEnter } from "../../src/scene-entry.js";
import type { RealEngineHandle } from "./harness.js";
import { createRealEngine } from "./harness.js";

/** Names of the scene plugins an engine holds. */
function scenePluginsOf(handle: RealEngineHandle): string[] {
  return handle.engine.getStats().plugins.filter((name) => name.startsWith("gwen:scene"));
}

/** Enters `level` on `handle` through `startScenes`, and counts its `onEnter` calls. */
async function enterLevel(handle: RealEngineHandle): Promise<number> {
  let entered = 0;
  const Level = defineScene("level", () => {
    onEnter(() => {
      entered += 1;
    });
  });
  await startScenes(
    handle.engine,
    (registry) => {
      registry.register(Level);
    },
    "level",
  );
  return entered;
}

describe("createRealEngine with scenes and no bridge plugin", () => {
  it("createRealEngine with scenes lists no scene plugin and two engines run onEnter once each through startScenes", async () => {
    const first = await createRealEngine({ variant: "light", maxEntities: 64, scenes: true });
    try {
      const second = await createRealEngine({ variant: "light", maxEntities: 64, scenes: true });
      try {
        const plugins = { first: scenePluginsOf(first), second: scenePluginsOf(second) };
        const entered = { first: await enterLevel(first), second: await enterLevel(second) };
        expect({ plugins, entered }).toEqual({
          plugins: { first: [], second: [] },
          entered: { first: 1, second: 1 },
        });
      } finally {
        await second.dispose();
      }
    } finally {
      await first.dispose();
    }
  });
});
