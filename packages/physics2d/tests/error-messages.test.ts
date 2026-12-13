import { resolveConfig } from "vite";
import { afterEach, describe, expect, it } from "vitest";
import { GwenContextError } from "@gwenjs/kit";
import { type GwenEngine } from "#gwen/core";
import { createEngine } from "@gwenjs/core/node";
import { createEntityId, GwenError } from "@gwenjs/schema";
import { LAYER_ERROR_CODES, LayerRegistry, PhysicsStaleEntityError } from "@gwenjs/physics-core";
import { usePhysics2D } from "../src/composables";
import * as contact from "../src/composables/on-contact";
import * as sensor from "../src/composables/on-sensor";
import { useShape } from "../src/composables/use-shape";
import { useStaticBody } from "../src/composables/use-static-body";
import * as errors from "../src/errors";
import { Physics2DPlugin } from "../src/index";
import { physics2dVitePlugin } from "../src/vite-plugin.js";
import { addPrefabCollider } from "../src/prefab";
import * as systems from "../src/systems";
import type { Physics2DAPI } from "../src/types/index";

const engines: GwenEngine[] = [];

afterEach(async () => {
  for (const engine of engines.splice(0)) await engine.stop();
});

function bare(): Physics2DAPI {
  const noop = (): undefined => undefined;
  return { addBallCollider: noop, addBoxCollider: noop } as Physics2DAPI;
}

function gwen(run: () => unknown): GwenError {
  let error: unknown;
  try {
    error = run();
  } catch (caught) {
    error = caught;
  }
  expect(error).toBeInstanceOf(GwenError);
  if (!(error instanceof GwenError)) throw new Error("expected GwenError");
  return error;
}

async function caught(run: () => unknown): Promise<unknown> {
  try {
    return await run();
  } catch (error) {
    return error;
  }
}

function head(error: GwenError): string {
  return error.message.split("\n")[0] ?? "";
}

/** Direct registry call. No composable, so the message stays `[GWEN]`. */
function layerOnError(code: string, what: string): never {
  throw new GwenError(
    code === LAYER_ERROR_CODES.LAYER_UNKNOWN
      ? errors.Physics2DErrorCodes.UNKNOWN_LAYER
      : errors.Physics2DErrorCodes.INVALID_LAYERS,
    what,
  );
}

function seeCode(error: GwenError, operation: string, code: string): void {
  expect(head(error)).toContain(operation);
  expect(head(error)).not.toContain("PHYSICS2D:");
  expect(error.message.split("\n").at(-1)).toMatch(new RegExp(`\\(${code}\\)$`));
}

async function started() {
  const engine = await createEngine({ variant: "physics2d", maxEntities: 8 });
  engines.push(engine);
  await engine.use(Physics2DPlugin());
  return { engine, api: engine.inject("physics2d") };
}

describe("physics2d error messages", () => {
  it("an unknown layer throws PHYSICS2D:UNKNOWN_LAYER whose first line has no [Physics2D] tag", () => {
    const error = gwen(() =>
      addPrefabCollider(
        bare(),
        1,
        { id: "membership", shape: "ball", radius: 8, layer: ["unknown_layer"] },
        new LayerRegistry({ player: 0, ground: 1 }, layerOnError),
      ),
    );
    expect(error.code).toBe(errors.Physics2DErrorCodes.UNKNOWN_LAYER);
    expect(head(error).startsWith('[GWEN] Unknown layer "unknown_layer"')).toBe(true);
    expect(head(error)).not.toContain("[Physics2D]");
  });

  it("a stale entity error has no code in its text", async () => {
    const { engine, api } = await started();
    const id = engine.createEntity();
    expect(engine.destroyEntity(id)).toBe(true);
    const error = gwen(() => api.addRigidBody(id, "dynamic", 0, 0));
    expect(error).toBeInstanceOf(PhysicsStaleEntityError);
    expect(error.code).toBe(errors.Physics2DErrorCodes.STALE_ENTITY);
    seeCode(error, "addRigidBody", "PHYSICS2D:STALE_ENTITY");
  });

  it("a live entity with no body throws PHYSICS2D:BODY_NOT_FOUND", async () => {
    const { engine, api } = await started();
    const id = engine.createEntity();
    api.addRigidBody(id, "dynamic", 0, 0);
    api.removeBody(id);
    const error = gwen(() => api.addBoxCollider(id, 0.5, 0.5));
    expect(error.code).toBe(errors.Physics2DErrorCodes.BODY_NOT_FOUND);
    seeCode(error, "addBoxCollider", "PHYSICS2D:BODY_NOT_FOUND");
  });

  it("an invalid collider throws PHYSICS2D:INVALID_COLLIDER with no composable", () => {
    const registry = new LayerRegistry({}, layerOnError);
    const error = gwen(() =>
      addPrefabCollider(bare(), 1, { id: "ball-1", shape: "ball" }, registry),
    );
    expect(error.code).toBe(errors.Physics2DErrorCodes.INVALID_COLLIDER);
    expect(error.composable).toBeUndefined();
    expect(head(error).startsWith("[GWEN] Invalid collider config")).toBe(true);
  });

  it("createPhysicsKinematicSyncSystem without positionComponent throws PHYSICS2D:POSITION_COMPONENT_REQUIRED naming createPhysicsKinematicSyncSystem", () => {
    const error = gwen(() =>
      systems.createPhysicsKinematicSyncSystem({} as systems.PhysicsKinematicSyncSystemOptions),
    );
    expect(error.code).toBe(errors.Physics2DErrorCodes.POSITION_COMPONENT_REQUIRED);
    expect(error.composable).toBe("createPhysicsKinematicSyncSystem");
    expect(head(error)).toBe("[createPhysicsKinematicSyncSystem()] positionComponent is required.");
  });

  it.each([
    ["usePhysics2D", () => usePhysics2D()],
    ["useStaticBody", () => useStaticBody()],
    ["Physics2DPlugin", () => sensor._dispatchSensorEnter(1, 1n)],
    ["Physics2DPlugin", () => sensor._dispatchSensorExit(1, 1n)],
    ["Physics2DPlugin", () => sensor._clearSensorCallbacks(1)],
    [
      "Physics2DPlugin",
      () => contact._dispatchContactEvent({ entityA: 1n, entityB: 2n, started: true }),
    ],
    ["onContact", () => contact.onContact(() => undefined)],
    ["Physics2DPlugin", () => contact._clearContactCallbacks(1n)],
    ["useShape", () => useShape({})],
  ] as const)("%s names itself", async (name, call) => {
    const error = await caught(call);
    expect(error).toBeInstanceOf(GwenContextError);
    if (!(error instanceof GwenContextError)) return;
    expect(error.code).toBe("CORE:OUTSIDE_ENGINE_CONTEXT");
    expect(error.composable).toBe(name);
    expect(error.message.startsWith(`[${name}()]`)).toBe(true);
  });

  it("physics2dVitePlugin without the pipeline names the composable and carries the hint only in dev", async () => {
    const code = "PHYSICS2D:VITE_PIPELINE_" + "MISSING";
    const line = "[physics2dVitePlugin()] gwen:transform-pipeline is not in the Vite config.";
    const missing = () =>
      resolveConfig(
        { configFile: false, logLevel: "silent", plugins: [physics2dVitePlugin()] },
        "serve",
      );

    const dev = await caught(missing);
    expect(dev).toBeInstanceOf(GwenError);
    if (!(dev instanceof GwenError)) return;
    expect(dev.code).toBe(code);
    expect(head(dev)).toBe(line);
    expect(dev.composable).toBe("physics2dVitePlugin");
    expect(dev.hint).toContain("gwen()");

    const previous = process.env["NODE_ENV"];
    try {
      process.env["NODE_ENV"] = "production";
      const prod = await caught(missing);
      expect(prod).toBeInstanceOf(GwenError);
      if (!(prod instanceof GwenError)) return;
      expect(prod.code).toBe(code);
      expect(head(prod)).toBe(line);
      expect(prod.composable).toBe("physics2dVitePlugin");
      expect(prod.hint).toBeUndefined();
    } finally {
      if (previous === undefined) delete process.env["NODE_ENV"];
      else process.env["NODE_ENV"] = previous;
    }
  });
});

describe("exported error classes", () => {
  const rows: ReadonlyArray<{ readonly name: string; make: () => object }> = [
    {
      name: "PhysicsStaleEntityError",
      make: () =>
        new PhysicsStaleEntityError(
          errors.Physics2DErrorCodes.STALE_ENTITY,
          createEntityId(1, 1),
          "step",
        ),
    },
    {
      name: "Physics2DStaleBodyHandleError",
      make: () => new errors.Physics2DStaleBodyHandleError(1, "addBoxCollider"),
    },
  ];

  it("every exported error class is instanceof GwenError", () => {
    for (const row of rows) expect(row.make(), row.name).toBeInstanceOf(GwenError);
  });
});
