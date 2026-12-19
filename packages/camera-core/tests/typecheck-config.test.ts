import { describe, expect, it } from "vitest";
import config from "../vitest.config.ts";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** The `test` block of the project named `name` in the camera-core vitest config. */
function projectTest(name: string): Record<string, unknown> | undefined {
  const projects: unknown = config.test?.projects;
  if (!Array.isArray(projects)) return undefined;
  for (const project of projects) {
    if (!isRecord(project) || !isRecord(project.test)) continue;
    if (project.test.name === name) return project.test;
  }
  return undefined;
}

describe("camera-core vitest config", () => {
  it("camera-core vitest config enables typecheck on tests/types", () => {
    expect(projectTest("dev")?.typecheck).toEqual({
      enabled: true,
      include: ["tests/types/**/*.test-d.ts"],
      tsconfig: "tsconfig.test.json",
    });
  });
});
