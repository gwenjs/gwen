/** @file A frame hook of a scene that throws is reported under the scene's name. The navigation flag is read at load: each case reloads. */

import { afterEach, describe, expect, it, vi } from "vitest";

import type { GwenEngine } from "../../src/index.js";

const engines: GwenEngine[] = [];

afterEach(async () => {
  vi.unstubAllGlobals();
  const stops = await Promise.allSettled(engines.splice(0).map((engine) => engine.stop()));
  const failed = stops.find((stop) => stop.status === "rejected");
  if (failed) throw failed.reason;
});

/** What the bus says of the `onUpdate` of the scene `Broken`, which throws. */
async function failureOf(navigation: boolean): Promise<readonly (string | undefined)[]> {
  vi.stubGlobal("__GWEN_SCENE_NAV__", navigation);
  vi.resetModules();
  const bootstrap = await import("../../src/bootstrap.js");
  const node = await import("../../src/node.js");
  const sceneEntry = await import("../../src/scene-entry.js");
  const systemEntry = await import("../../src/system-entry.js");
  const engine = await node.createEngine({ maxEntities: 64 });
  engines.push(engine);
  await engine.startExternal();
  const seen: (string | undefined)[] = [];
  engine.errors.on((event) => {
    seen.push(event.target?.kind, event.target?.name, event.source);
  });
  const Broken = sceneEntry.defineScene("Broken", () => {
    systemEntry.onUpdate(() => {
      throw new Error("boom");
    });
  });
  await bootstrap.startScenes(engine, (registry) => registry.register(Broken), "Broken");
  await engine.advance(0.016);
  return seen.slice(0, 3);
}

describe("the name of a scene scope", () => {
  it("hook failure names the scene, lean too", async () => {
    const full = await failureOf(true);
    const lean = await failureOf(false);

    const named = ["scene", "Broken", "Broken"];
    expect({ full, lean }).toEqual({ full: named, lean: named });
  });
});
