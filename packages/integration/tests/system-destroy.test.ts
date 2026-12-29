/**
 * @file `SystemHandle.destroy()` ends a system for good, and a system that never gets in ends too.
 * Real engine, real scenes.
 */

import { createRealEngine, startScenes, type RealEngineHandle } from "@gwenjs/core/testing";
import type { GwenSceneNavigator } from "@gwenjs/schema";
import { afterEach, expect, it } from "vitest";
import { onCleanup, type GwenPlugin } from "#gwen/core";
import {
  defineScene,
  onEnter,
  onPreload,
  useScenes,
  useSystem,
  type SystemHandle,
} from "#gwen/scene";
import { defineSystem, onUpdate } from "#gwen/system";

const opened: RealEngineHandle[] = [];
afterEach(async () => {
  for (const handle of opened.splice(0)) await handle.dispose();
});

interface Log {
  /** Updates that each system heard since the last read. */
  readonly heard: Map<string, number>;
  readonly cleaned: string[];
}

const Wind = defineSystem("Wind", (who: string, { heard, cleaned }: Log, fails: boolean) => {
  onUpdate(() => void heard.set(who, (heard.get(who) ?? 0) + 1));
  onCleanup(() => {
    cleaned.push(who);
    if (fails) throw new Error("boom");
  });
});

/** An engine with its error reports, and what its systems heard. */
async function openEngine() {
  const handle = await createRealEngine({
    variant: "light",
    maxEntities: 16,
    scenes: true,
    physicsHz: 60,
  });
  opened.push(handle);
  const { engine } = handle;
  const log: Log = { heard: new Map(), cleaned: [] };
  const bus: string[] = [];
  const hooked: string[] = [];
  engine.errors.on((event) => void bus.push(`${event.code} ${event.message}`));
  engine.hooks.hook("plugin:error", ({ pluginName, phase }) => {
    hooked.push(`${pluginName} ${phase}`);
  });
  return {
    engine,
    log,
    bus,
    hooked,
    /** Who hears the next 3 updates. */
    hear: async () => {
      log.heard.clear();
      for (let i = 0; i < 3; i += 1) await engine.advance(1 / 60);
      return Object.fromEntries(log.heard);
    },
  };
}

const TOLD = "CORE:PLUGIN_RUNTIME_ERROR [Wind] teardown threw: boom";

it("destroy() ends the system", async () => {
  const { engine, log, hear } = await openEngine();
  let scenes: GwenSceneNavigator | undefined;
  let wind: SystemHandle | undefined;
  let plain: SystemHandle | undefined;
  let plainTeardowns = 0;
  const Plain: GwenPlugin = {
    name: "Plain",
    setup() {},
    teardown() {
      plainTeardowns += 1;
    },
  };
  const Meadow = defineScene("Meadow", () => {
    scenes = useScenes();
    useSystem(Wind("Rain", log, false));
    // A second `Wind`: its name is in use.
    wind = useSystem(Wind("Gust", log, false));
    plain = useSystem(Plain);
  });
  await startScenes(
    engine,
    (registry) => {
      registry.register(Meadow);
      registry.register(defineScene("Empty", () => {}));
    },
    "Meadow",
  );
  await engine.startExternal();

  wind?.destroy();
  plain?.destroy();
  wind?.pause();
  wind?.resume();
  wind?.destroy();

  expect({
    hears: await hear(),
    cleaned: log.cleaned,
    active: [wind?.active, plain?.active],
    plainTeardowns,
  }).toEqual({
    hears: { Rain: 3 },
    cleaned: ["Gust"],
    active: [false, false],
    plainTeardowns: 0,
  });

  await scenes?.replace("Empty");
  expect({ cleaned: log.cleaned, plainTeardowns }).toEqual({
    cleaned: ["Gust", "Rain"],
    plainTeardowns: 1,
  });
});

it("destroy() in own update", async () => {
  const { engine } = await openEngine();
  let wind: SystemHandle | undefined;
  const ran = { first: 0, second: 0, cleaned: 0 };
  const Once = defineSystem("Once", () => {
    onUpdate(() => {
      ran.first += 1;
      wind?.destroy();
    });
    onUpdate(() => void (ran.second += 1));
    onCleanup(() => void (ran.cleaned += 1));
  });
  await startScenes(
    engine,
    (registry) =>
      registry.register(
        defineScene("Meadow", () => {
          wind = useSystem(Once());
        }),
      ),
    "Meadow",
  );
  await engine.startExternal();
  for (let i = 0; i < 3; i += 1) await engine.advance(1 / 60);

  expect(ran).toEqual({ first: 1, second: 0, cleaned: 1 });
});

it("throwing cleanup: leave and destroy()", async () => {
  const { engine, log, bus, hooked } = await openEngine();
  let scenes: GwenSceneNavigator | undefined;
  let last: SystemHandle | undefined;
  const scene = (title: string) =>
    defineScene(title, () => {
      scenes = useScenes();
      useSystem(Wind(title, log, true));
      last = useSystem(Wind(`${title}1`, log, true));
    });
  await startScenes(
    engine,
    (registry) => {
      registry.register(scene("Meadow"));
      registry.register(scene("Cave"));
      registry.register(defineScene("Empty", () => {}));
    },
    "Meadow",
  );
  await engine.startExternal();

  await scenes?.replace("Cave");
  expect({ bus, hooked, cleaned: [...log.cleaned].sort() }).toEqual({
    bus: [TOLD, TOLD],
    hooked: ["Wind teardown", "Wind teardown"],
    cleaned: ["Meadow", "Meadow1"],
  });

  expect(() => last?.destroy()).not.toThrow();
  await scenes?.replace("Empty");
  expect({ bus, hooked, cleaned: [...log.cleaned].sort() }).toEqual({
    bus: [TOLD, TOLD, TOLD, TOLD],
    hooked: ["Wind teardown", "Wind teardown", "Wind teardown", "Wind teardown"],
    cleaned: ["Cave", "Cave1", "Meadow", "Meadow1"],
  });
});

it("throwing cleanup: stop", async () => {
  const { engine, log, bus, hooked } = await openEngine();
  await startScenes(
    engine,
    (registry) =>
      registry.register(
        defineScene("Meadow", () => {
          useSystem(Wind("Meadow", log, true));
          useSystem(Wind("Meadow1", log, true));
        }),
      ),
    "Meadow",
  );
  await engine.startExternal();

  await engine.stop();

  expect({ bus, hooked, cleaned: [...log.cleaned].sort() }).toEqual({
    bus: [TOLD, TOLD],
    hooked: ["Wind teardown", "Wind teardown"],
    cleaned: ["Meadow", "Meadow1"],
  });
});

/** A game on `Meadow` whose `Cave` has two `Wind`s and fails as `fail` says. */
async function failingCave(fail: "enter" | "preload" | "factory") {
  const game = await openEngine();
  const { engine, log } = game;
  let scenes: GwenSceneNavigator | undefined;
  const Meadow = defineScene("Meadow", () => {
    scenes = useScenes();
    useSystem(Wind("Meadow", log, false));
  });
  const Cave = defineScene("Cave", () => {
    useSystem(Wind("Cave", log, false));
    useSystem(Wind("Cave1", log, false));
    const boom = () => {
      throw new Error("no cave");
    };
    if (fail === "factory") boom();
    if (fail === "preload") onPreload(boom);
    if (fail === "enter") onEnter(boom);
  });
  await startScenes(
    engine,
    (registry) => {
      registry.register(Meadow);
      registry.register(Cave);
    },
    "Meadow",
  );
  await engine.startExternal();
  await expect(scenes?.replace("Cave")).rejects.toThrow(fail === "preload" ? "preload" : "no cave");
  return game;
}

const caves = (cleaned: readonly string[]) => cleaned.filter((who) => who !== "Meadow").sort();

it("failed onEnter ends all", async () => {
  const { log, hear } = await failingCave("enter");

  expect({ hears: await hear(), cleaned: caves(log.cleaned) }).toEqual({
    hears: { Meadow: 3 },
    cleaned: ["Cave", "Cave1"],
  });
});

it("failed preload ends all", async () => {
  const { log, hear } = await failingCave("preload");

  expect({ hears: await hear(), cleaned: caves(log.cleaned) }).toEqual({
    hears: { Meadow: 3 },
    cleaned: ["Cave", "Cave1"],
  });
});

it("throwing factory ends all", async () => {
  const { log, hear } = await failingCave("factory");

  expect({ hears: await hear(), cleaned: caves(log.cleaned) }).toEqual({
    hears: { Meadow: 3 },
    cleaned: ["Cave", "Cave1"],
  });
});
