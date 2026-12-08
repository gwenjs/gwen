import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const dir = join(dirname(fileURLToPath(import.meta.url)), "../../src/composables");

const callers: readonly (readonly [string, string, number])[] = [
  ["use-box-collider.ts", 'useEntityId("useBoxCollider")', 1],
  ["use-capsule-collider.ts", 'useEntityId("useCapsuleCollider")', 1],
  ["use-compound-collider.ts", 'useEntityId("useCompoundCollider")', 1],
  ["use-convex-collider.ts", 'useEntityId("useConvexCollider")', 1],
  ["use-dynamic-body.ts", 'useEntityId("useDynamicBody")', 1],
  ["use-heightfield-collider.ts", 'useEntityId("useHeightfieldCollider")', 1],
  ["use-kinematic-body.ts", 'useEntityId("useKinematicBody")', 1],
  ["use-mesh-collider.ts", 'useEntityId("useMeshCollider")', 1],
  ["use-sphere-collider.ts", 'useEntityId("useSphereCollider")', 1],
  ["use-static-body.ts", 'useEntityId("useStaticBody")', 1],
  ["on-sensor.ts", "tryUseEntityId()", 2],
];

describe("physics3d public actor entry", () => {
  it("composables read the entity through the public actor entry", () => {
    for (const [file, call, times] of callers) {
      const text = readFileSync(join(dir, file), "utf8");
      expect(text.split(call).length - 1, file).toBe(times);
      expect(text.includes('from "@gwenjs/core/internal"'), file).toBe(false);
    }
  });
});
