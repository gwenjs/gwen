/**
 * @file Two definitions of one actor name: the second is refused with `CORE:ACTOR_NAME_DUPLICATE`,
 * the same definition stays valid. Real engines, both builds.
 */

import { definePlugin } from "@gwenjs/kit/plugin";
import type { GwenPluginEngine } from "@gwenjs/schema";
import { afterEach, describe, expect, it, vi } from "vitest";

import { defineActorPool } from "../src/actor/runtime/pool/define-actor-pool.js";
import { useActorPool } from "../src/actor/runtime/pool/use-actor-pool.js";
import { useActor } from "../src/actor/runtime/use-actor.js";
import * as bootstrap from "../src/bootstrap.js";
import type { GwenPlugin } from "../src/engine/engine-types.js";
import type { GwenEngine } from "../src/engine/types/engine.js";
import { createEngine } from "../src/node.js";
import { defineScene } from "../src/scene/runtime/define-scene.js";
import { onEnter } from "../src/scene/runtime/scene-context.js";
import { defineSystem } from "../src/system/runtime/define-system.js";
import { defineZone, useZones } from "../src/zone-entry.js";
import { frames, manifestOf, navigatorOf, rejectionOf } from "./scene/support/scene-nav-harness.js";
import { actor, expectTwin, failuresOf, spawned, tagOf } from "./support/actor-names.js";

const engines: GwenEngine[] = [];
/** The warnings of the engines of one test. */
const warns: string[] = [];

async function boot(): Promise<GwenEngine> {
  const engine = await createEngine({
    maxEntities: 64,
    debug: true,
    logger: {
      providers: [
        {
          handle(entry) {
            if (entry.level === "warn") warns.push(entry.message);
          },
        },
      ],
    },
  });
  engines.push(engine);
  await engine.startExternal();
  return engine;
}

afterEach(async () => {
  vi.unstubAllGlobals();
  warns.length = 0;
  for (const engine of engines.splice(0)) await engine.stop();
});

const duplicates = (): string[] => warns.filter((text) => text.includes("already installed"));

const AREA = { x: 0, y: 0, width: 100, height: 100 };
const AT_CENTRE = { focus: () => ({ x: 50, y: 50 }), loadDistance: 20, maxLoading: 4 };

/** A scene that asks for `definition` and records which code it spawned on enter. */
function sceneOf(name: string, definition: ReturnType<typeof actor>, tags: unknown[] = []) {
  return defineScene(name, () => {
    const handle = useActor(definition);
    onEnter(() => void tags.push(tagOf(definition, () => handle.spawn())));
  });
}

/** A started engine with a navigator that holds `scenes` and entered none. */
async function withScenes(...scenes: ReturnType<typeof defineScene>[]): Promise<GwenEngine> {
  const engine = await boot();
  await bootstrap.startScenes(engine, manifestOf(...scenes), undefined);
  return engine;
}

describe("a second definition of a held actor name", () => {
  it("use twin", async () => {
    const engine = await boot();
    const First = actor("hero", "first");
    const Second = actor("hero", "second");
    await engine.use(First.plugin);

    const error = await rejectionOf(engine.use(Second.plugin));

    expectTwin(error);
    const line = String(error).split("\n")[0] ?? "";
    expect(line).toMatch(/\[[^\]]+\] .+\.$/);
    expect(line).not.toContain("undefined");
    expect(spawned(First)).toBe("first");
  });

  it("in flight twin", async () => {
    const engine = await boot();
    const First = actor("hero", "first");
    const Second = actor("hero", "second");

    const first = engine.use(First.plugin);
    const second = rejectionOf(engine.use(Second.plugin));
    await first;

    expectTwin(await second);
    expect(spawned(First)).toBe("first");
  });

  it("scene twin", async () => {
    const Held = actor("hero", "held");
    const Level = sceneOf("TwinLevel", actor("hero", "level"));
    const engine = await boot();
    await engine.use(Held.plugin);
    await bootstrap.startScenes(engine, manifestOf(Level), undefined);
    const told = failuresOf(engine);

    const error = await rejectionOf(navigatorOf(engine).replace("TwinLevel"));

    expectTwin(error);
    expect(told.scene).toEqual([{ scene: "TwinLevel", error }]);
    expect(told.bus.filter((event) => event.error === error)).toHaveLength(1);
  });

  it("lean twin", async () => {
    vi.stubGlobal("__GWEN_SCENE_NAV__", false);
    vi.resetModules();
    const lean = await import("../src/bootstrap.js");
    const node = await import("../src/node.js");
    const scenes = await import("../src/scene-entry.js");
    const actors = await import("../src/actor/index.js");
    const stub = await import("./helpers/stub-component.js");
    const engine = await node.createEngine({ maxEntities: 64 });
    engines.push(engine);
    await engine.startExternal();
    const Prefab = actors.definePrefab([
      { def: stub.stubValue("LeanTwinHp"), defaults: { value: 1 } },
    ]);
    const make = () => actors.defineActor("hero", Prefab, () => ({}));
    const Held = make();
    const Other = make();
    await engine.use(Held.plugin);
    const Main = scenes.defineScene("LeanTwin", () => {
      actors.useActor(Other);
    });
    const told = failuresOf(engine);

    const error = await rejectionOf(
      lean.startScenes(engine, (registry) => registry.register(Main), "LeanTwin"),
    );

    expectTwin(error);
    expect(told.scene).toEqual([{ scene: "LeanTwin", error }]);
    expect(told.bus.filter((event) => event.error === error)).toHaveLength(1);
  });

  it("pool twin", async () => {
    const Held = actor("hero", "held");
    const Pool = defineActorPool(actor("hero", "pooled"), { size: 2 });
    const Level = defineScene("TwinPool", () => {
      useActorPool(Pool);
    });
    const engine = await boot();
    await engine.use(Held.plugin);
    await bootstrap.startScenes(engine, manifestOf(Level), undefined);

    expectTwin(await rejectionOf(navigatorOf(engine).replace("TwinPool")));
  });

  it("deps twin", async () => {
    const Held = actor("bullet", "held");
    const Hero = actor("hero", "hero", { deps: [actor("bullet", "dep")] });
    const engine = await withScenes(sceneOf("TwinDeps", Hero));
    await engine.use(Held.plugin);

    expectTwin(await rejectionOf(navigatorOf(engine).replace("TwinDeps")), "bullet");
  });

  it("zone twin", async () => {
    const Held = actor("hero", "held");
    const Other = actor("hero", "zone");
    const Forest = defineZone("Forest", {
      area: AREA,
      setup: () => {
        useActor(Other).spawn();
      },
    });
    const World = defineScene("TwinZone", () => {
      useZones([Forest], AT_CENTRE);
    });
    const engine = await withScenes(World);
    await engine.use(Held.plugin);
    const told = failuresOf(engine);

    await navigatorOf(engine).replace("TwinZone");
    await frames(engine, 4);

    const failed = told.bus.filter((event) => event.code === "CORE:ZONE_LOAD_FAILED");
    expect(failed).toHaveLength(1);
    expectTwin(failed[0]?.error);
  });

  it("slow zone use", async () => {
    const Fresh = actor("npc", "fresh");
    const Missing = actor("hero", "missing");
    let setups = 0;
    let unloads = 0;
    let updates = 0;
    const Forest = defineZone("Forest", {
      area: AREA,
      setup: ({ onUnload, onUpdate }) => {
        setups += 1;
        useActor(Fresh);
        onUnload(() => void (unloads += 1));
        onUpdate(() => void (updates += 1));
        // Nothing installed it: the spawn throws CORE:ACTOR_PLUGIN_NOT_READY.
        Missing._plugin.spawn();
      },
    });
    const World = defineScene("SlowZone", () => {
      useZones([Forest], AT_CENTRE);
    });
    const engine = await withScenes(World);
    // The install of `npc` waits on this handler until the test opens the gate.
    let open = (): void => {};
    const gate = new Promise<void>((resolve) => void (open = resolve));
    engine.hooks.hook("plugin:registered", () => gate);
    const told = failuresOf(engine);

    try {
      await navigatorOf(engine).replace("SlowZone");
      await frames(engine, 6);

      const failed = told.bus.filter((event) => event.code === "CORE:ZONE_LOAD_FAILED");
      expect(failed).toMatchObject([{ error: { code: "CORE:ACTOR_PLUGIN_NOT_READY" } }]);
      expect({ setups, unloads, updates }).toEqual({ setups: 1, unloads: 1, updates: 0 });
      // A second definition of the name whose install still waits.
      expectTwin(await rejectionOf(engine.use(actor("npc", "second").plugin)), "npc");
    } finally {
      open();
    }
  });

  it("one scene twins", async () => {
    const First = actor("hero", "first");
    const Second = actor("hero", "second");
    const Level = defineScene("TwinOneScene", () => {
      useActor(First);
      useActor(Second);
    });
    const engine = await withScenes(Level);

    expectTwin(await rejectionOf(navigatorOf(engine).replace("TwinOneScene")));
  });

  it("factory twin", async () => {
    const tags: unknown[] = [];
    const Level = defineScene("TwinFactory", () => {
      const Hero = actor("hero", "factory");
      const handle = useActor(Hero);
      onEnter(() => void tags.push(tagOf(Hero, () => handle.spawn())));
    });
    const engine = await withScenes(
      Level,
      defineScene("Menu", () => {}),
    );
    const navigator = navigatorOf(engine);
    await navigator.replace("TwinFactory");
    await navigator.replace("Menu");

    const error = await rejectionOf(navigator.replace("TwinFactory"));

    expectTwin(error);
    if (__GWEN_DEV__) expect(String(error)).toContain("define the actor once, at module scope");
    expect(tags).toEqual(["factory"]);
  });

  it("kit twin", async () => {
    const KitHero = actor("platformer:hero", "kit");
    const kit = definePlugin(() => ({
      name: "platformer-kit",
      async setup(engine: GwenPluginEngine) {
        await engine.use(KitHero.plugin);
      },
    }))();
    const Level = sceneOf("GameLevel", actor("platformer:hero", "game"));
    const engine = await boot();
    await engine.use(kit);

    const error = await rejectionOf(bootstrap.startScenes(engine, manifestOf(Level), "GameLevel"));

    expectTwin(error, "platformer:hero");
  });

  it.runIf(__GWEN_DEV__)("two files", async () => {
    const engine = await boot();
    const First = Object.assign(actor("hero", "first"), { __actorFile__: "src/kit/hero.ts" });
    const Second = Object.assign(actor("hero", "second"), { __actorFile__: "src/game/hero.ts" });
    const Unknown = actor("hero", "unknown");
    await engine.use(First.plugin);

    const both = await rejectionOf(engine.use(Second.plugin));
    const one = await rejectionOf(engine.use(Unknown.plugin));

    expectTwin(both);
    expect(String(both)).toContain("src/kit/hero.ts");
    expect(String(both)).toContain("src/game/hero.ts");
    expectTwin(one);
    expect(String(one)).toContain("src/kit/hero.ts");
    expect(String(one).split("\n")[0]).toMatch(/\.$/);
    expect(String(one)).not.toContain("undefined");
  });
});

describe("the same actor definition", () => {
  it("same scenes", async () => {
    const Hero = actor("hero", "same");
    const tags: unknown[] = [];
    const Bad = sceneOf("SameBad", actor("hero", "other"));
    const engine = await withScenes(
      sceneOf("SameA", Hero, tags),
      sceneOf("SameB", Hero, tags),
      Bad,
    );
    const navigator = navigatorOf(engine);

    await navigator.replace("SameA");
    await navigator.replace("SameB");
    await navigator.replace("SameA");

    expect(tags).toEqual(["same", "same", "same"]);
    expect(duplicates()).toEqual([]);
    expectTwin(await rejectionOf(navigator.replace("SameBad")));
  });

  it("same zone", async () => {
    const Hero = actor("hero", "same");
    const tags: unknown[] = [];
    const zoneOf = (name: string) =>
      defineZone(name, {
        area: AREA,
        setup: () => {
          const handle = useActor(Hero);
          tags.push(tagOf(Hero, () => handle.spawn()));
        },
      });
    const zones = [zoneOf("North"), zoneOf("South")];
    const Other = actor("hero", "other");
    const Bad = defineZone("Bad", { area: AREA, setup: () => void useActor(Other) });
    const World = defineScene("SameZone", () => {
      useActor(Hero);
      useZones([...zones, Bad], AT_CENTRE);
    });
    const engine = await withScenes(World);
    const told = failuresOf(engine);

    await navigatorOf(engine).replace("SameZone");
    await frames(engine, 6);

    expect(tags).toEqual(["same", "same"]);
    expect(duplicates()).toEqual([]);
    const failed = told.bus.filter((event) => event.code === "CORE:ZONE_LOAD_FAILED");
    expect(failed).toHaveLength(1);
    expectTwin(failed[0]?.error);
  });

  it("same pool", async () => {
    const Hero = actor("hero", "same");
    const Pool = defineActorPool(Hero, { size: 2 });
    const tags: unknown[] = [];
    const Level = defineScene("SamePool", () => {
      const pool = useActorPool(Pool);
      useActor(Hero);
      onEnter(() => void tags.push(tagOf(Hero, () => pool.acquire())));
    });
    const engine = await withScenes(Level, sceneOf("SamePoolBad", actor("hero", "other")));

    await navigatorOf(engine).replace("SamePool");

    expect(tags).toEqual(["same"]);
    expect(duplicates()).toEqual([]);
    expectTwin(await rejectionOf(navigatorOf(engine).replace("SamePoolBad")));
  });

  it("same game", async () => {
    const Hero = actor("hero", "same");
    const tags: unknown[] = [];
    const engine = await boot();
    await engine.use(Hero.plugin);
    await engine.use(Hero.plugin);
    await bootstrap.startScenes(engine, manifestOf(sceneOf("SameGame", Hero, tags)), "SameGame");

    expect(tags).toEqual(["same"]);
    expect(duplicates()).toEqual([]);
    expectTwin(await rejectionOf(engine.use(actor("hero", "other").plugin)));
  });

  it("same engines", async () => {
    const Hero = actor("hero", "same");
    const Other = actor("hero", "other");
    const one = await boot();
    const two = await boot();
    const three = await boot();

    await one.use(Hero.plugin);
    await two.use(Hero.plugin);
    await three.use(Other.plugin);

    expect(one.run(() => spawned(Hero))).toBe("same");
    expect(two.run(() => spawned(Hero))).toBe("same");
    expect(three.run(() => spawned(Other))).toBe("other");
    expectTwin(await rejectionOf(one.use(Other.plugin)));
    // Free again once the engine drops it, on that engine only.
    await one.unuse("hero");
    await one.use(Other.plugin);
    expect(one.run(() => spawned(Other))).toBe("other");
    expectTwin(await rejectionOf(two.use(Other.plugin)));
  });

  it("same in flight", async () => {
    const Hero = actor("hero", "same");
    const engine = await boot();
    // A first install that fails leaves the name free.
    const Broken = actor("npc", "broken");
    Broken.plugin.setup = () => {
      throw new Error("broken setup");
    };
    await expect(engine.use(Broken.plugin)).rejects.toThrow("broken setup");
    const Fixed = actor("npc", "fixed");
    await engine.use(Fixed.plugin);
    expect(spawned(Fixed)).toBe("fixed");

    const first = engine.use(Hero.plugin);
    const again = engine.use(Hero.plugin);
    const other = rejectionOf(engine.use(actor("hero", "other").plugin));
    await Promise.all([first, again]);

    expect(spawned(Hero)).toBe("same");
    expect(duplicates()).toEqual([]);
    expectTwin(await other);
  });
});

describe("what is not two actors", () => {
  it("prefix beside", async () => {
    const Kit = actor("platformer:hero", "kit");
    const Game = actor("hero", "game");
    const engine = await boot();

    await engine.use(Kit.plugin);
    await engine.use(Game.plugin);

    expect([spawned(Kit), spawned(Game)]).toEqual(["kit", "game"]);
    expect(duplicates()).toEqual([]);
    expectTwin(await rejectionOf(engine.use(actor("hero", "other").plugin)));
  });

  it("non actors", async () => {
    const plain = (name: string): GwenPlugin => ({ name, setup() {} });
    const system = defineSystem("hero", () => {});
    const engine = await boot();

    const accepted = await Promise.all([
      rejectionOf(engine.use(plain("x"))),
      rejectionOf(engine.use(plain("x"))),
      rejectionOf(engine.use(system())),
      // An actor over a system, then a plain plugin over an actor.
      rejectionOf(engine.use(actor("hero", "over").plugin)),
      rejectionOf(engine.use(actor("npc", "held").plugin)),
      rejectionOf(engine.use(plain("npc"))),
    ]);

    expect(accepted).toEqual([undefined, undefined, undefined, undefined, undefined, undefined]);
    expectTwin(await rejectionOf(engine.use(actor("npc", "other").plugin)), "npc");
  });
});
