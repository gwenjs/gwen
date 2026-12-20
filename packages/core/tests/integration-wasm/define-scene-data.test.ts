/** @file `defineScene` returns plain data: a name, a factory and the options. Real engine, public entries. */

import { afterEach, describe, expect, it } from "vitest";

import { startScenes } from "../../src/bootstrap.js";
import type { GwenEngine } from "../../src/index.js";
import { createEngine } from "../../src/node.js";
import { defineScene, onEnter } from "../../src/scene-entry.js";
import type { SceneFactory } from "../../src/scene-entry.js";

const engines: GwenEngine[] = [];

afterEach(async () => {
  const stops = await Promise.allSettled(engines.splice(0).map((engine) => engine.stop()));
  const failed = stops.find((stop) => stop.status === "rejected");
  if (failed) throw failed.reason;
});

async function boot(): Promise<GwenEngine> {
  const engine = await createEngine({ maxEntities: 128 });
  engines.push(engine);
  await engine.startExternal();
  return engine;
}

function manifestOf(...scenes: SceneFactory[]): (r: { register(s: SceneFactory): void }) => void {
  return (registry) => scenes.forEach((scene) => registry.register(scene));
}

describe("defineScene returns data", () => {
  it("a scene definition is plain data: name, factory, options, nothing callable", async () => {
    const engine = await boot();
    let runs = 0;
    const Level = defineScene("DataLevel", () => {
      runs += 1;
      onEnter(() => {});
    });
    const beforeStart = runs;
    await startScenes(engine, manifestOf(Level), "DataLevel");

    expect({
      kind: typeof Level,
      keys: Object.keys(Level).sort(),
      beforeStart,
      entered: runs,
      current: engine.tryInject("scenes")?.current,
    }).toEqual({
      kind: "object",
      keys: ["factory", "sceneName"],
      beforeStart: 0,
      entered: 1,
      current: "DataLevel",
    });
  });

  it("a scene definition with options keeps them as data, nothing callable", () => {
    const Kept = defineScene("DataKept", () => {}, { keepAlive: true });

    expect({
      kind: typeof Kept,
      keys: Object.keys(Kept).sort(),
      options: Kept.options,
      sceneName: Kept.sceneName,
    }).toEqual({
      kind: "object",
      keys: ["factory", "options", "sceneName"],
      options: { keepAlive: true },
      sceneName: "DataKept",
    });
  });
});
