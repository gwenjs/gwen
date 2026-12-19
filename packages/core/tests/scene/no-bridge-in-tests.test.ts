/** @file The scene tests boot with `startScenes`; none of them names the old bridge plugin. */

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const testsDir = join(dirname(fileURLToPath(import.meta.url)), "..");

const moved = [
  "scene/define-scene.test.ts",
  "scene/scene-preload-hook.test.ts",
  "modules/built-in-modules.test.ts",
  "types/service.test-d.ts",
  "hooks/rejected-call-hook.test.ts",
  "scene/scene-enter-error.test.ts",
];

const deleted = ["scene/scene-hook-cleanup.test.ts", "testing/create-real-engine-scenes.test.ts"];

/** Built from two literals, so no file of the repo names it. */
const BRIDGE_PLUGIN = `${"Scene"}${"EnginePlugin"}`;

describe("scene tests off the bridge plugin", () => {
  it("the six moved test files name neither the bridge plugin nor its service", () => {
    const offenders = moved.filter((file) => {
      const source = readFileSync(join(testsDir, file), "utf8");
      return source.includes(BRIDGE_PLUGIN) || source.includes("scene:hook-registry");
    });
    expect(offenders).toEqual([]);
  });

  it("the two bridge test files are gone", () => {
    expect(deleted.filter((file) => existsSync(join(testsDir, file)))).toEqual([]);
  });
});
