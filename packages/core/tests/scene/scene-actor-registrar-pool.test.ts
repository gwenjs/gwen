/** @file `useActorPool` in a scene of `startScenes` installs the actor and pool plugins. Real engines. */

import { afterEach, describe, expect, it } from "vitest";
import type { EntityId } from "@gwenjs/schema";

import { startScenes } from "../../src/bootstrap.js";
import { defineActor, defineActorPool, definePrefab, useActorPool } from "../../src/actor/index.js";
import { defineScene, onEnter } from "../../src/scene-entry.js";
import { stubValue } from "../helpers/stub-component";
import {
  boot,
  manifestOf,
  navigatorOf,
  rejectionOf,
  stopEngines,
} from "./support/scene-nav-harness.js";

afterEach(stopEngines);

const Prefab = definePrefab([
  { def: stubValue("SceneActorRegistrarPoolHp"), defaults: { value: 1 } },
]);

describe("scene actor registrar pool", () => {
  it("a pool acquires in onEnter of a pushed scene", async () => {
    const engine = await boot();
    const Unit = defineActor("RegistrarPoolUnit", Prefab, () => {});
    const UnitPool = defineActorPool(Unit, { size: 2 });
    const acquired: EntityId[] = [];
    const Home = defineScene("RegistrarPoolHome", () => {});
    const Game = defineScene("RegistrarPoolGame", () => {
      const pool = useActorPool(UnitPool);
      onEnter(() => {
        acquired.push(pool.acquire());
      });
    });
    await startScenes(engine, manifestOf(Home, Game), "RegistrarPoolHome");

    const result = await rejectionOf(navigatorOf(engine).push("RegistrarPoolGame"));

    expect(result).toMatchObject({ ok: true });
    expect(acquired.length).toBe(1);
  });
});
