/** @file The key `modules` of a kit, with the real module of physics 2D. */

import { GwenApp } from "@gwenjs/app/resolve";
import { defineGwenModule } from "@gwenjs/kit/module";
import physics2d from "@gwenjs/physics2d/module";
import { describe, expect, it } from "vitest";
import { resolveConfigOf } from "./resolve-config";

describe("a slot change of a kit", () => {
  it("a game change reaches physics2d", async () => {
    const platformer = defineGwenModule({
      meta: { name: "platformer" },
      modules: () => ({ physics2d: physics2d({ gravity: { y: 900 }, pixelsPerMeter: 100 }) }),
      setup() {},
    });
    const app = new GwenApp();
    const resolved = {
      ...(await resolveConfigOf({})),
      modules: [platformer({ modules: { physics2d: { pixelsPerMeter: 50 } } })],
    };

    const options = await app.setupModules(resolved).then(
      () => app.pluginDeclarations.find((item) => item.src === "@gwenjs/physics2d")?.options,
      (error: unknown) => String(error),
    );

    expect(options).toMatchObject({ gravity: { y: 900 }, pixelsPerMeter: 50 });
  });
});
