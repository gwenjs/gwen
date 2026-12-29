/**
 * @file The actor composables name themselves in CORE:OUTSIDE_ACTOR_CONTEXT (P-64-2a).
 */

import { afterEach, describe, expect, it } from "vitest";
import { GwenContextError } from "@gwenjs/kit";
import { type GwenEngine } from "#gwen/core";
import { createEngine } from "@gwenjs/core/node";
import * as physics2d from "../src/index.js";
import { Physics2DPlugin } from "../src/index.js";
import { useBoxCollider } from "../src/composables/use-box-collider.js";
import { useCapsuleCollider } from "../src/composables/use-capsule-collider.js";
import { useDynamicBody } from "../src/composables/use-dynamic-body.js";
import { useKinematicBody } from "../src/composables/use-kinematic-body.js";
import { useSphereCollider } from "../src/composables/use-sphere-collider.js";
import { useStaticBody } from "../src/composables/use-static-body.js";

function thrownBy(fn: () => unknown): GwenContextError {
  let error: unknown;
  try {
    fn();
  } catch (caught) {
    error = caught;
  }
  expect(error).toBeInstanceOf(GwenContextError);
  if (!(error instanceof GwenContextError)) throw new Error("expected GwenContextError");
  return error;
}

describe("onContact context", () => {
  const engines: GwenEngine[] = [];

  afterEach(async () => {
    for (const engine of engines.splice(0)) await engine.stop();
  });

  it("onContact without an actor throws and names onAnyContact, which needs none", async () => {
    const engine = await createEngine();
    engines.push(engine);
    const error = engine.run(() => thrownBy(() => physics2d.onContact(() => {})));
    expect(error.code).toBe("CORE:OUTSIDE_ACTOR_CONTEXT");
    expect(error.composable).toContain("onAnyContact");
    const off = engine.run(() => physics2d.onAnyContact(() => {}));
    expect(off).toBeTypeOf("function");
  });
});

describe("physics2d actor composable names", () => {
  const engines: GwenEngine[] = [];

  afterEach(async () => {
    for (const engine of engines.splice(0)) await engine.stop();
  });

  it("every physics2d actor composable names itself", async () => {
    const engine = await createEngine({ variant: "physics2d", maxEntities: 8 });
    engines.push(engine);
    await engine.use(Physics2DPlugin());
    const calls: readonly [string, () => void][] = [
      ["useBoxCollider", () => useBoxCollider({ w: 1, h: 1 })],
      ["useCapsuleCollider", () => useCapsuleCollider({ radius: 1, height: 2 })],
      ["useDynamicBody", () => useDynamicBody()],
      ["useKinematicBody", () => useKinematicBody()],
      ["useSphereCollider", () => useSphereCollider({ radius: 1 })],
      ["useStaticBody", () => useStaticBody()],
    ];
    engine.run(() => {
      for (const [name, call] of calls) {
        const error = thrownBy(() => call());
        expect(error.code).toBe("CORE:OUTSIDE_ACTOR_CONTEXT");
        expect(error.composable).toBe(name);
      }
    });
  });
});

describe("physics2d ray composable name", () => {
  it("useRaycast names itself", () => {
    // Read through the namespace: without the function the case fails here, not on the import.
    expect(typeof physics2d.useRaycast).toBe("function");
    const error = thrownBy(() => physics2d.useRaycast({ direction: { x: 1, y: 0 } }));
    expect([error.code, error.composable]).toEqual(["CORE:OUTSIDE_ENGINE_CONTEXT", "useRaycast"]);
  });
});

describe("physics2d shape composable name", () => {
  it("useShapeCast names itself", () => {
    // Read through the namespace: without the function the case fails here, not on the import.
    expect(typeof physics2d.useShapeCast).toBe("function");
    const error = thrownBy(() =>
      physics2d.useShapeCast({
        shape: { type: "sphere", radius: 1 },
        direction: { x: 1, y: 0 },
      }),
    );
    expect([error.code, error.composable]).toEqual(["CORE:OUTSIDE_ENGINE_CONTEXT", "useShapeCast"]);
  });
});

describe("physics2d overlap composable name", () => {
  it("useOverlap names itself", () => {
    // Read through the namespace: without the function the case fails here, not on the import.
    expect(typeof physics2d.useOverlap).toBe("function");
    const error = thrownBy(() =>
      physics2d.useOverlap({
        shape: { type: "sphere", radius: 1 },
        origin: () => ({ x: 0, y: 0 }),
      }),
    );
    expect([error.code, error.composable]).toEqual(["CORE:OUTSIDE_ENGINE_CONTEXT", "useOverlap"]);
  });
});

describe("physics2d point collider names", () => {
  const engines: GwenEngine[] = [];

  afterEach(async () => {
    for (const engine of engines.splice(0)) await engine.stop();
  });

  it("the point colliders name themselves", async () => {
    // Read through the namespace: without the functions the case fails here, not on the import.
    expect([typeof physics2d.usePolygonCollider, typeof physics2d.usePolylineCollider]).toEqual([
      "function",
      "function",
    ]);
    const engine = await createEngine({ variant: "physics2d", maxEntities: 8 });
    engines.push(engine);
    await engine.use(Physics2DPlugin());
    const points = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 0, y: 1 },
    ];
    const calls: readonly [string, () => void][] = [
      ["usePolygonCollider", () => physics2d.usePolygonCollider({ points })],
      ["usePolylineCollider", () => physics2d.usePolylineCollider({ points })],
    ];
    engine.run(() => {
      for (const [name, call] of calls) {
        const error = thrownBy(() => call());
        expect([error.code, error.composable]).toEqual(["CORE:OUTSIDE_ACTOR_CONTEXT", name]);
      }
    });
  });
});

describe("physics2d gravity composable name", () => {
  const engines: GwenEngine[] = [];

  afterEach(async () => {
    for (const engine of engines.splice(0)) await engine.stop();
  });

  it("useGravity names itself", async () => {
    // Read through the namespace: without the function the case fails here, not on the import.
    expect(typeof physics2d.useGravity).toBe("function");
    const engine = await createEngine({ variant: "physics2d", maxEntities: 8 });
    engines.push(engine);
    await engine.use(Physics2DPlugin());
    const named = ["CORE:OUTSIDE_SCENE_CONTEXT", "useGravity"];
    const outside = thrownBy(() => physics2d.useGravity());
    expect([outside.code, outside.composable]).toEqual(named);
    const inside = engine.run(() => thrownBy(() => physics2d.useGravity({ y: 1 })));
    expect([inside.code, inside.composable]).toEqual(named);
  });
});
