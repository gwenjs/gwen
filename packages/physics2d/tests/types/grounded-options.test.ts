/** The options of the 2D grounded helper, compiled against the physics2d sources. */
import { beforeAll, describe, expect, it } from "vitest";
import { compileSnippets, packageDirOf } from "../support/ts-program";

const packageDir = packageDirOf(import.meta.url, "../..");

const snippets = {
  // 2305: the module has no exported member of that name.
  footId: [['export { SENSOR_ID_FOOT } from "../../src/index.js";', 2305]],
  // 2345: the argument is not assignable: a required property is missing.
  sensorId: [
    ['import { createPlatformerGroundedSystem, usePhysics2D } from "../../src/index.js";'],
    ["const physics = usePhysics2D();"],
    ["createPlatformerGroundedSystem({ physics });", 2345],
    ["createPlatformerGroundedSystem({ physics, sensorId: 1 });"],
  ],
} satisfies Record<string, [source: string, code?: number][]>;

describe("2D grounded options, compiled against the physics2d sources", () => {
  let compiled: ReturnType<typeof compileSnippets> | undefined;

  beforeAll(() => {
    compiled = compileSnippets(packageDir, "__grounded-", snippets);
  }, 60_000);

  it("no built-in foot sensor id", () => {
    expect(compiled?.reported.footId).toEqual(compiled?.expected.footId);
  });

  it("grounded needs a sensor id", () => {
    expect(compiled?.reported.sensorId).toEqual(compiled?.expected.sensorId);
  });
});
