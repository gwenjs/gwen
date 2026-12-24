/** `gwen:screen` gives `saveStorage:default`, the storage of a game that gives none. */
import { createEngine } from "@gwenjs/core/node";
import { definePlugin } from "@gwenjs/kit/plugin";
import type { GwenPlugin, SaveStorage } from "@gwenjs/schema";
import type { GwenEngine } from "#gwen/core";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ScreenPlugin } from "../../src/screen-plugin.js";
import { renderHost } from "../helpers/render-host.js";

const engines: GwenEngine[] = [];

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.resetModules();
  for (const engine of engines.splice(0)) await engine.stop();
});

const refused = new Error("open refused");
const opened: string[] = [];
/** The browser's `indexedDB`, as far as these tests go: it records the name and refuses. */
const stubIndexedDb = () =>
  vi.stubGlobal("indexedDB", {
    open(name: string) {
      opened.push(name);
      throw refused;
    },
  });

async function install(screen: GwenPlugin, ...before: GwenPlugin[]): Promise<GwenEngine> {
  const engine = await createEngine({ maxEntities: 32 });
  engines.push(engine);
  await engine.use(renderHost());
  for (const plugin of before) await engine.use(plugin);
  await engine.use(screen);
  return engine;
}

function gameStorage(storage: SaveStorage): GwenPlugin {
  return definePlugin({ provides: ["saveStorage"] }, () => ({
    name: "test:game-storage",
    setup(engine) {
      engine.provide("saveStorage", storage);
    },
  }))();
}

const nothing: SaveStorage = {
  read: async () => undefined,
  write: async () => undefined,
  remove: async () => undefined,
};

describe("gwen:screen and saved games", () => {
  it("provides the default only with the flag on and indexedDB present", async () => {
    // Node has no `indexedDB`: no service, no throw.
    expect(typeof indexedDB).toBe("undefined");
    const bare = await install(ScreenPlugin());
    expect(bare.tryInject("saveStorage:default")).toBeUndefined();

    stubIndexedDb();
    const screen = ScreenPlugin();
    const engine = await install(screen);
    const storage = engine.tryInject("saveStorage:default");
    if (storage === undefined) return expect.fail("no default storage");
    await expect(storage.read("main")).rejects.toBe(refused);
    expect(opened).toEqual(["gwen:save"]);
    await engine.unuse(screen.name);
    expect(engine.tryInject("saveStorage:default")).toBeUndefined();

    // The build leaves the feature out: the plugin is today's one.
    vi.stubGlobal("__GWEN_SAVE_STORAGE__", false);
    vi.resetModules();
    const off = await import("../../src/screen-plugin.js");
    const plain = off.ScreenPlugin();
    expect(plain.provides).toEqual(["screenService"]);
    const without = await install(plain);
    expect(without.tryInject("saveStorage:default")).toBeUndefined();
  });

  it("the game's storage installs before or after the default", async () => {
    stubIndexedDb();
    const before = await install(ScreenPlugin(), gameStorage(nothing));
    const after = await install(ScreenPlugin());
    await after.use(gameStorage(nothing));
    for (const engine of [before, after]) {
      expect(engine.inject("saveStorage")).toBe(nothing);
      const fallback = engine.tryInject("saveStorage:default");
      expect(fallback).toBeDefined();
      expect(fallback).not.toBe(nothing);
    }
  });
});
