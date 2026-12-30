/** @file `GwenApp.inspect` on a kit given by `extra`, with the real module of physics 2D. */

import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GwenApp } from "@gwenjs/app/resolve";
import { defineGwenModule, optionalModule } from "@gwenjs/kit/module";
import physics2d from "@gwenjs/physics2d/module";
import { afterEach, describe, expect, it } from "vitest";
import { resolveConfigOf } from "./resolve-config";

const LINKED = fileURLToPath(new URL("../node_modules/@gwenjs", import.meta.url));

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** A game that lists physics 2D and has it installed. */
function game(): string {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "gwen-kit-inspect-")));
  roots.push(root);
  const manifest = { dependencies: { "@gwenjs/physics2d": "*" } };
  writeFileSync(path.join(root, "package.json"), JSON.stringify(manifest));
  mkdirSync(path.join(root, "node_modules"));
  symlinkSync(LINKED, path.join(root, "node_modules", "@gwenjs"), "dir");
  return root;
}

describe("a kit given to inspect", () => {
  it("inspect reads a physics2d kit given by extra", async () => {
    const platformer = defineGwenModule({
      meta: { name: "platformer" },
      modules: () => ({
        physics: optionalModule(async () => physics2d({ pixelsPerMeter: 100 }), {
          package: "@gwenjs/physics2d",
        }),
      }),
      setup() {},
    });
    const app = new GwenApp();
    expect(app).toHaveProperty("inspect", expect.any(Function));
    const config = await resolveConfigOf({});

    const found = await app.inspect(config, { root: game(), extra: [platformer()] });

    expect({ issues: found.issues, packages: found.packages }).toStrictEqual({
      issues: [],
      packages: [],
    });
    expect(found.optionalSlots).toStrictEqual([
      {
        at: "modules.0.modules.physics",
        package: "@gwenjs/physics2d",
        askedBy: "platformer",
        state: "on",
      },
    ]);
    expect(found.modules.find((each) => each.name === "@gwenjs/physics2d")).toMatchObject({
      broughtBy: "platformer",
      options: { pixelsPerMeter: 100 },
    });
    expect({ modules: config.modules, variant: config.engine.variant }).toStrictEqual({
      modules: [],
      variant: "light",
    });
  });
});
