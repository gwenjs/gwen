/** Tests @gwenjs/vite: the entry starts its scenes with one `startScenes` call, before the engine starts. */

import { describe, expect, it } from "vitest";
import { generateEntryModule } from "../src/entry-gen.js";
import { entryResolvedFixture } from "./entry-resolved-fixture.js";

const START_LINE = "  await startScenes(engine, registerScenes, mainScene ?? undefined);";

/** What the hand-made registration of the old scene path was made of. */
const OLD_PATH = [
  `${"register"}${"SceneHandles"}`,
  "_sceneSystems",
  "_sceneInactive",
  "runScenePreload",
];

function entryOf(hasScenesDir: boolean): string {
  return generateEntryModule(hasScenesDir, [], [], entryResolvedFixture);
}

describe("the entry starts its scenes with startScenes", () => {
  it("the entry with scenes awaits startScenes before start and holds no hand-made registration", () => {
    const code = entryOf(true);
    const lines = code.split("\n");
    const callAt = lines.indexOf(START_LINE);
    const startAt = lines.indexOf("    await engine.start();");
    const externalAt = lines.indexOf("    await engine.startExternal();");
    expect({
      calls: lines.filter((line) => line === START_LINE).length,
      beforeStart: callAt >= 0 && callAt < startAt && callAt < externalAt,
      oldPath: [...OLD_PATH, 'callHook("scene:enter"', "engine.use(_s)"].filter((text) =>
        code.includes(text),
      ),
    }).toEqual({ calls: 1, beforeStart: true, oldPath: [] });
  });

  it("startScenes is in the entry with scenes and not in the entry without scenes", () => {
    expect({
      withScenes: entryOf(true).includes("startScenes"),
      withoutScenes: entryOf(false).includes("startScenes"),
    }).toEqual({ withScenes: true, withoutScenes: false });
  });
});
