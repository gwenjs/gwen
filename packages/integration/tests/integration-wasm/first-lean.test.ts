/**
 * The first picture of the scene of a lean build (`sceneNavigation` off), started on a running
 * engine: its actors are drawn at their place, also when no step ran since it entered. Real WASM.
 */
import { describe, expect, it, vi } from "vitest";
import type { EntityId } from "@gwenjs/schema";

import { defineScene, onEnter } from "#gwen/scene";
import { openRig } from "../fixtures/first-pose-rig";
import { runScenes } from "../fixtures/scene-driver/index";

// Read once, when the core loads: set before any import.
vi.hoisted(() => vi.stubGlobal("__GWEN_SCENE_NAV__", false));

describe("the first picture of a lean build", () => {
  it("lean first scene", async () => {
    const seen: Record<string, unknown> = {};
    for (const dim of ["2d", "3d"] as const) {
      for (const fps of [60, 144]) {
        const rig = await openRig(dim, 60, fps);
        try {
          await rig.frames(1);
          while (rig.engine.frame.steps === 0) await rig.frames(1);
          const level = defineScene("Level", () => {
            let id: EntityId;
            onEnter(() => {
              id = rig.spawn(1, 2);
              rig.follow("hero", id);
            });
          });
          await runScenes(rig.engine, [level], "Level");
          await rig.frames(3);
          seen[`${dim} ${fps}`] = {
            navigator: rig.engine.tryInject("scenes") !== undefined,
            steps: rig.clock[0],
            pictures: rig.pictures,
          };
        } finally {
          await rig.dispose();
        }
      }
    }
    const drawn = (steps: number) => ({ navigator: false, steps, pictures: ["1,2", "1,2", "1,2"] });
    expect(seen).toEqual({
      "2d 60": drawn(1),
      "2d 144": drawn(0),
      "3d 60": drawn(1),
      "3d 144": drawn(0),
    });
  });
});
