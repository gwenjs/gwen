/**
 * @file Leaving an overlay is not leaving the scene under it: that scene keeps its actors and
 * pools. Replacing the scene still releases them. Real engines.
 */

import { afterEach, describe, expect, it } from "vitest";

import { startScenes } from "../../src/bootstrap.js";
import {
  defineActor,
  defineActorPool,
  definePrefab,
  onDestroy,
  useActor,
  useActorPool,
} from "../../src/actor/index.js";
import { defineScene } from "../../src/scene-entry.js";
import { stubValue } from "../helpers/stub-component";
import { boot, manifestOf, navigatorOf, stopEngines } from "./support/scene-nav-harness.js";

afterEach(stopEngines);

const Prefab = definePrefab([{ def: stubValue("CoverLeaveHp"), defaults: { value: 1 } }]);

describe("scene cover leave", () => {
  it("leaving an overlay despawns nothing of the scene under it", async () => {
    const engine = await boot();
    const destroyed = { actor: 0, pooled: 0 };
    const Thing = defineActor("CoverLeaveThing", Prefab, () => {
      onDestroy(() => {
        destroyed.actor++;
      });
    });
    const Unit = defineActor("CoverLeaveUnit", Prefab, () => {
      onDestroy(() => {
        destroyed.pooled++;
      });
    });
    const UnitPool = defineActorPool(Unit, { size: 2 });
    await engine.use(Thing._plugin);
    await engine.use(Unit._plugin);
    await engine.use(UnitPool.plugin);
    await startScenes(
      engine,
      manifestOf(
        defineScene("Level", () => {
          useActor(Thing).spawn();
          useActorPool(UnitPool).acquire();
        }),
        defineScene("Other", () => {}),
        defineScene("Pause", () => {}, { overlay: "modal" }),
      ),
      "Level",
    );
    const navigator = navigatorOf(engine);

    await navigator.push("Pause");
    await navigator.back();
    const afterBack = { ...destroyed };
    await navigator.replace("Other");

    expect({ afterBack, afterReplace: destroyed }).toEqual({
      afterBack: { actor: 0, pooled: 0 },
      afterReplace: { actor: 1, pooled: 1 },
    });
  });
});
