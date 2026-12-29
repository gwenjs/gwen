/** @file The source of each option of the real physics2d module that a kit brings. */

import { GwenApp } from "@gwenjs/app/resolve";
import { defineGwenModule } from "@gwenjs/kit/module";
import physics2d from "@gwenjs/physics2d/module";
import { describe, expect, it } from "vitest";
import { resolveConfigOf } from "./resolve-config";

describe("the sources of a kit of physics2d", () => {
  it("a physics2d kit gives the source of each option", async () => {
    const platformer = defineGwenModule({
      meta: { name: "platformer" },
      defaults: { weight: 3 },
      modules: ({ weight = 0 }: { weight?: number }) => ({
        physics2d: physics2d({ gravity: { y: weight * 300 } }),
      }),
      setup() {},
    });
    const game = platformer({ modules: { physics2d: { pixelsPerMeter: 100 } } });
    const app = new GwenApp();
    await app.setupModules({ ...(await resolveConfigOf({})), modules: [game] });
    const physics = app.modules.find((module) => module.name === "@gwenjs/physics2d");
    const sources = [...(physics?.sources ?? [])].sort((a, b) =>
      a.path.join(".").localeCompare(b.path.join(".")),
    );

    expect(sources).toStrictEqual([
      { path: ["debug"], from: "default" },
      { path: ["eventMode"], from: "default" },
      {
        path: ["gravity", "y"],
        from: "module",
        module: "platformer",
        at: "modules.0.modules.physics2d.gravity.y",
      },
      { path: ["maxEntities"], from: "default" },
      {
        path: ["pixelsPerMeter"],
        from: "game",
        at: "modules.0.modules.physics2d.pixelsPerMeter",
      },
      { path: ["qualityPreset"], from: "default" },
    ]);
    expect(Object.keys(physics?.options ?? {}).sort()).toEqual(
      [...new Set(sources.map((source) => source.path[0]))].sort(),
    );
    expect(physics?.options).toMatchObject({ gravity: { y: 900 }, pixelsPerMeter: 100 });
    expect(game.modules).toStrictEqual({ physics2d: { pixelsPerMeter: 100 } });
  });
});
