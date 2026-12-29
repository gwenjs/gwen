/**
 * @file Two kits that disagree about the real physics2d module: the line the error gives, written
 * in the config, builds.
 */

import { GwenApp } from "@gwenjs/app/resolve";
import { defineGwenModule, type GwenBroughtModules, type GwenModuleCall } from "@gwenjs/kit/module";
import physics2d from "@gwenjs/physics2d/module";
import physics3d from "@gwenjs/physics3d/module";
import { describe, expect, it } from "vitest";
import { resolveConfigOf } from "./resolve-config";

function kit(name: string, brings: () => GwenBroughtModules) {
  return defineGwenModule({ meta: { name }, modules: brings, setup() {} });
}

/** The options of the physics2d plugin of the built game, or the message of its refusal. */
async function built(modules: GwenModuleCall[]): Promise<unknown> {
  const app = new GwenApp();
  try {
    await app.setupModules({ ...(await resolveConfigOf({})), modules });
  } catch (error) {
    return error instanceof Error ? error.message : error;
  }
  return app.pluginDeclarations.find((each) => each.src === "@gwenjs/physics2d")?.options;
}

describe("two kits that disagree", () => {
  it("a gravity line builds", async () => {
    const gravity = (name: string, y: number) =>
      kit(name, () => ({ physics2d: physics2d({ gravity: { y } }) }));
    const heavy = gravity("kit-a", 1500);
    const light = gravity("kit-b", 300);

    expect(await built([heavy(), light()])).toContain(
      "write `physics2d({ gravity: { y: ... } })` in `modules`",
    );
    const line = physics2d({ gravity: { y: 900 } });
    expect(await built([heavy(), light(), line])).toMatchObject({ gravity: { y: 900 } });
  });

  it("a slot line builds", async () => {
    const platformer = kit("@t/platformer", () => ({ physics: physics2d() }));
    const a = kit("kit-a", () => ({
      platformer: { ...platformer(), modules: { physics: physics3d } },
    }));
    const b = kit("kit-b", () => ({
      platformer: { ...platformer(), modules: { physics: physics2d } },
    }));

    expect(await built([a(), b()])).toContain(
      "write `platformer({ modules: { physics: ... } })` in `modules`, `...` being a module",
    );
    const modules = { physics: physics2d({ gravity: { y: 900 } }) };
    const line = { ...platformer(), modules };
    expect(await built([a(), b(), line])).toMatchObject({ gravity: { y: 900 } });
  });
});
