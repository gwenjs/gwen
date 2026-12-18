/** @file `useActor` in a scene of `startScenes` installs the actor plugin. Real engines. */

import { afterEach, describe, expect, it } from "vitest";

import { startScenes } from "../../src/bootstrap.js";
import { defineActor, definePrefab, useActor } from "../../src/actor/index.js";
import type { ActorHandle } from "../../src/actor/index.js";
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

const Prefab = definePrefab([{ def: stubValue("SceneActorRegistrarHp"), defaults: { value: 1 } }]);

/** Count the `plugin:registered` events of `name` on `engine`. */
function registrations(engine: Awaited<ReturnType<typeof boot>>, name: string): () => number {
  let count = 0;
  engine.hooks.hook("plugin:registered", (registered) => {
    if (registered === name) count++;
  });
  return () => count;
}

describe("scene actor registrar", () => {
  it("push enters a scene whose useActor actor spawns in onEnter", async () => {
    const engine = await boot();
    const Player = defineActor("RegistrarPlayer", Prefab, () => {});
    const handles: ActorHandle<void, void>[] = [];
    const Home = defineScene("RegistrarHome", () => {});
    const Game = defineScene("RegistrarGame", () => {
      const player = useActor(Player);
      handles.push(player);
      onEnter(() => {
        player.spawnOnce();
      });
    });
    await startScenes(engine, manifestOf(Home, Game), "RegistrarHome");

    const result = await rejectionOf(navigatorOf(engine).push("RegistrarGame"));

    expect(result).toMatchObject({ ok: true });
    expect(handles[0]?.count()).toBe(1);
  });

  it("a dep plugin is installed and a twice used actor installs once", async () => {
    const engine = await boot();
    const Bullet = defineActor("RegistrarBullet", Prefab, () => {});
    const Gun = defineActor("RegistrarGun", Prefab, () => {}, { deps: [Bullet] });
    const gun = registrations(engine, "RegistrarGun");
    const bullet = registrations(engine, "RegistrarBullet");
    const Home = defineScene("RegistrarDepHome", () => {});
    const Game = defineScene("RegistrarDepGame", () => {
      useActor(Gun);
      const again = useActor(Gun);
      onEnter(() => {
        again.spawnOnce();
      });
    });
    await startScenes(engine, manifestOf(Home, Game), "RegistrarDepHome");

    const result = await rejectionOf(navigatorOf(engine).push("RegistrarDepGame"));

    expect(result).toMatchObject({ ok: true });
    expect({
      gun: gun(),
      bullet: bullet(),
      installed: engine.getStats().plugins.filter((name) => name.startsWith("Registrar")),
    }).toEqual({ gun: 1, bullet: 1, installed: ["RegistrarGun", "RegistrarBullet"] });
  });

  it("push, back, push again installs the actor plugin once and keeps it", async () => {
    const engine = await boot();
    const Player = defineActor("RegistrarAgainPlayer", Prefab, () => {});
    const player = registrations(engine, "RegistrarAgainPlayer");
    const Home = defineScene("RegistrarAgainHome", () => {});
    const Game = defineScene("RegistrarAgainGame", () => {
      const handle = useActor(Player);
      onEnter(() => {
        handle.spawnOnce();
      });
    });
    await startScenes(engine, manifestOf(Home, Game), "RegistrarAgainHome");
    const navigator = navigatorOf(engine);

    const first = await rejectionOf(navigator.push("RegistrarAgainGame"));
    await navigator.back();
    const keptAfterBack = engine.getStats().plugins.includes("RegistrarAgainPlayer");
    const second = await rejectionOf(navigator.push("RegistrarAgainGame"));

    expect([first, second]).toMatchObject([{ ok: true }, { ok: true }]);
    expect({ keptAfterBack, registered: player() }).toEqual({ keptAfterBack: true, registered: 1 });
  });
});
