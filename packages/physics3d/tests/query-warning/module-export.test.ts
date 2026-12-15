import { describe, expect, it } from "vitest";
import * as viteRoot from "@gwenjs/vite";
import { gwenPhysics3DOptimizerPlugin } from "../../src/module";

const WITH_CAST_RAY = `
import { defineSystem, onUpdate } from '@gwenjs/core';
import { usePhysics3D } from '@gwenjs/physics3d';

export const raycastSystem = defineSystem(() => {
  const physics = usePhysics3D();

  onUpdate((dt) => {
    const hit = physics.castRay({ origin: [0, 0, 0], direction: [0, -1, 0] });
  });
});
`;

const WITHOUT_QUERY = `
import { defineSystem, onUpdate } from '@gwenjs/core';

export const movementSystem = defineSystem(() => {
  onUpdate((dt) => {
    console.log('update', dt);
  });
});
`;

/** Runs the transform hook of `plugin` on `code` and returns every warning it raised. */
function warningsOf(source: string): string[] {
  const plugin = gwenPhysics3DOptimizerPlugin();
  const hook = plugin.transform;
  const run: unknown = typeof hook === "function" ? hook : hook?.handler;
  const warns: string[] = [];
  expect(typeof run).toBe("function");
  if (typeof run !== "function") return warns;
  run.call({ warn: (message: string) => warns.push(message) }, source, "system.ts");
  return warns;
}

describe("query-warning plugin exported from @gwenjs/physics3d/module", () => {
  it("exports the plugin named gwen:physics3d-optimizer", () => {
    expect(typeof gwenPhysics3DOptimizerPlugin).toBe("function");
    expect(gwenPhysics3DOptimizerPlugin().name).toBe("gwen:physics3d-optimizer");
  });

  it("warns on physics.castRay inside onUpdate", () => {
    expect(typeof gwenPhysics3DOptimizerPlugin).toBe("function");
    const warns = warningsOf(WITH_CAST_RAY);
    expect(warns).toHaveLength(1);
    expect(warns[0]).toContain("castRay");
    expect(warns[0]).toContain("onUpdate");
    expect(warns[0]).toContain("useRaycast");
  });

  it("gives no warning without a physics query call", () => {
    expect(typeof gwenPhysics3DOptimizerPlugin).toBe("function");
    expect(warningsOf(WITHOUT_QUERY)).toEqual([]);
  });

  it("the @gwenjs/vite root entry has no gwenPhysics3DOptimizerPlugin", () => {
    expect("gwenPhysics3DOptimizerPlugin" in viteRoot).toBe(false);
  });
});
