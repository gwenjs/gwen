/** @file `hotReplaceScene` with the flag `__GWEN_SCENE_NAV__` off. The flag is read at load: the test reloads. */

import { afterEach, describe, expect, it, vi } from "vitest";

import type { GwenEngine } from "../../src/index.js";

const engines: GwenEngine[] = [];

afterEach(async () => {
  vi.unstubAllGlobals();
  const stops = await Promise.allSettled(engines.splice(0).map((engine) => engine.stop()));
  const failed = stops.find((stop) => stop.status === "rejected");
  if (failed) throw failed.reason;
});

async function loadLean() {
  vi.stubGlobal("__GWEN_SCENE_NAV__", false);
  vi.resetModules();
  const bootstrap = await import("../../src/bootstrap.js");
  const hmr = await import("../../src/hmr-entry.js");
  const node = await import("../../src/node.js");
  const sceneEntry = await import("../../src/scene-entry.js");
  const sceneHot = await import("../../src/scene/runtime/scene-hot.js");
  return { bootstrap, hmr, node, sceneEntry, sceneHot };
}

describe("hotReplaceScene with the scene navigation flag off", () => {
  it("flag off holds no engine and swaps nothing", async () => {
    const lean = await loadLean();
    const engine = await lean.node.createEngine({ maxEntities: 64 });
    engines.push(engine);
    await engine.startExternal();
    const v1 = lean.sceneEntry.defineScene("LeanHot", () => {});
    await lean.bootstrap.startScenes(engine, (registry) => registry.register(v1), "LeanHot");
    expect("sceneEnginesHolding" in lean.sceneHot).toBe(true);

    const report = await lean.hmr.hotReplaceScene(
      v1,
      lean.sceneEntry.defineScene("LeanHot", () => {}),
    );

    expect({ held: lean.sceneHot.sceneEnginesHolding("LeanHot"), report }).toEqual({
      held: [],
      report: { status: "applied", kind: "scene", name: "LeanHot", count: 0 },
    });
  });
});
