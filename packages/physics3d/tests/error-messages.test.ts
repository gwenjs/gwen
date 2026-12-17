import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, resolveConfig, type ViteDevServer } from "vite";
import { afterEach, describe, expect, it } from "vitest";
import { gwen as gwenPlugins } from "@gwenjs/vite";
import { createEngine } from "@gwenjs/core/node";
import { defineComponent, GwenContextError, Types, type GwenEngine } from "#gwen/core";
import { defineActor, definePrefab } from "#gwen/actor";
import { createEntityId, GwenError } from "@gwenjs/schema";
import { usePhysics3D } from "../src/composables";
import { useCompoundCollider } from "../src/composables/use-compound-collider";
import { useMeshCollider } from "../src/composables/use-mesh-collider";
import { useStaticBody } from "../src/composables/use-static-body";
import { Physics3DErrorCodes } from "../src/errors/codes";
import { encodeCompoundShapes } from "../src/helpers/compound";
import { Physics3DPlugin, preloadMeshCollider } from "../src/index";
import physicsModule from "../src/module.js";
import { _setBuildToolsLoader, physics3dVitePlugin } from "../src/vite-plugin.js";
import { PhysicsStaleEntityError } from "@gwenjs/physics-core";
import type { MeshColliderHandle3D } from "../src/types/colliders";

const engines: GwenEngine[] = [];

afterEach(async () => {
  for (const engine of engines.splice(0)) await engine.stop();
});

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

async function open() {
  const engine = await createEngine({ variant: "physics3d", maxEntities: 8 });
  engines.push(engine);
  await engine.use(Physics3DPlugin());
  return engine;
}

function makeActor(name: string, run: () => void) {
  const Tag = defineComponent({ name, schema: { x: Types.f32 } });
  return defineActor(definePrefab([{ def: Tag, defaults: { x: 0 } }]), run);
}

describe("physics3d error messages", () => {
  it("useCompoundCollider without a rigid body throws PHYSICS3D:NO_RIGID_BODY naming useCompoundCollider", async () => {
    const engine = await open();
    const Actor = makeActor("P64CompoundBody", () => {
      useCompoundCollider({ shapes: [{ type: "box", halfX: 1, halfY: 1, halfZ: 1 }] });
    });
    await engine.use(Actor._plugin);
    const error = gwen(() => engine.run(() => Actor._plugin.spawn()));
    expect(error.code).toBe(Physics3DErrorCodes.NO_RIGID_BODY);
    expect(error.composable).toBe("useCompoundCollider");
    const line = head(error);
    expect(line).toBe("[useCompoundCollider()] No rigid body found for this entity.");
    expect(line).not.toContain("[GWEN:");
  });

  it("an invalid compound throws PHYSICS3D:INVALID_COMPOUND", () => {
    const error = gwen(() => encodeCompoundShapes([{ type: "sphere", radius: 1 }], []));
    expect(error.code).toBe(Physics3DErrorCodes.INVALID_COMPOUND);
    expect(error.composable).toBeUndefined();
    expect(head(error)).toBe("[GWEN] shapes.length (1) must equal colliderIds.length (0).");
  });

  it("a mesh rebuild after removeBody throws PHYSICS3D:MESH_REBUILD_FAILED with no cause", async () => {
    const engine = await open();
    const vertices = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    const indices = new Uint32Array([0, 1, 2]);
    let handle: MeshColliderHandle3D | undefined;
    const Actor = makeActor("P64MeshRebuild", () => {
      useStaticBody();
      handle = useMeshCollider({ vertices, indices });
    });
    await engine.use(Actor._plugin);
    const id = engine.run(() => Actor._plugin.spawn());
    engine.run(() => engine.inject("physics3d").removeBody(id));
    const mesh = handle;
    if (mesh === undefined) throw new Error("missing mesh handle");
    const rebuilt = await caught(() => mesh.rebuild(vertices, indices));
    expect(rebuilt).toBeInstanceOf(GwenError);
    if (!(rebuilt instanceof GwenError)) return;
    expect(rebuilt.code).toBe(Physics3DErrorCodes.MESH_REBUILD_FAILED);
    expect(rebuilt.composable).toBe("useMeshCollider");
    expect(rebuilt.cause).toBeUndefined();
    expect(head(rebuilt)).toBe(
      `[useMeshCollider()] Mesh collider rebuild failed for entity ${String(id)}, collider ${mesh.colliderId}.`,
    );
  });

  it("an unknown material throws PHYSICS3D:UNKNOWN_MATERIAL naming Physics3DPlugin", async () => {
    const engine = await open();
    const id = engine.createEntity();
    engine.inject("physics3d").createBody(id, { kind: "fixed" });
    const error = gwen(() =>
      engine.inject("physics3d").addCollider(id, {
        shape: { type: "box", halfX: 1, halfY: 1, halfZ: 1 },
        material: "wood",
      }),
    );
    expect(error.code).toBe("PHYSICS3D:UNKNOWN_MATERIAL");
    expect(error.code).toBe(Physics3DErrorCodes.UNKNOWN_MATERIAL);
    expect(error.composable).toBe("Physics3DPlugin");
    expect(head(error)).toBe(
      '[Physics3DPlugin()] Unknown material "wood". Known materials: [default, ice, rubber, metal].',
    );
  });

  it('an unknown name in mask throws Unknown layer "x" in mask.', async () => {
    const engine = await open();
    const id = engine.createEntity();
    engine.inject("physics3d").createBody(id, { kind: "fixed" });
    const error = gwen(() =>
      engine.inject("physics3d").addCollider(id, {
        shape: { type: "box", halfX: 1, halfY: 1, halfZ: 1 },
        mask: "x",
      }),
    );
    expect(head(error)).toContain('Unknown layer "x" in mask.');

    const layersEngine = await open();
    try {
      const layersError = gwen(() =>
        layersEngine.inject("physics3d").bulkSpawnStaticBoxes({
          positions: new Float32Array([0, 0, 0]),
          halfExtents: new Float32Array([0.5, 0.5, 0.5]),
          layer: ["x"],
        }),
      );
      expect(head(layersError)).toContain('Unknown layer "x" in layer.');
    } finally {
      const index = engines.lastIndexOf(layersEngine);
      if (index >= 0) engines.splice(index, 1);
      await layersEngine.stop();
    }
  });

  it("a stale entity error has no code in its text", async () => {
    const engine = await open();
    const physics = engine.inject("physics3d");
    const id = engine.createEntity();
    expect(engine.destroyEntity(id)).toBe(true);
    const error = gwen(() => physics.applyImpulse(id, { x: 1 }));
    expect(error).toBeInstanceOf(PhysicsStaleEntityError);
    expect(error.code).toBe(Physics3DErrorCodes.STALE_ENTITY);
    expect(head(error)).toContain("applyImpulse");
    expect(head(error)).not.toContain("PHYSICS3D:");
    expect(error.message.split("\n").at(-1)).toMatch(/\(PHYSICS3D:STALE_ENTITY\)$/);
  });

  it.each(["dynamic", "fixed"] as const)(
    "setKinematicPosition on a %s body throws PHYSICS3D:BODY_NOT_KINEMATIC in the local backend and leaves the body",
    async (kind) => {
      const engine = await open();
      const physics = engine.inject("physics3d");
      const id = engine.createEntity();
      physics.createBody(id, { kind });
      const error = gwen(() => physics.setKinematicPosition(id, { x: 4, y: 0, z: 0 }));
      expect(error.code).toBe("PHYSICS3D:BODY_NOT_KINEMATIC");
      expect(head(error)).toBe(
        `[GWEN] setKinematicPosition rejected a ${kind} body of entity ${id}: only a kinematic body can be aimed.`,
      );
      expect(physics.getBodyState(id)?.position.x).toBe(0);
    },
  );

  it.each([
    ["usePhysics3D", () => usePhysics3D()],
    ["preloadMeshCollider", () => preloadMeshCollider("/assets/x.bin")],
    [
      "Physics3DPlugin.setup",
      async () => {
        const engine = await createEngine({ maxEntities: 4 });
        engines.push(engine);
        await Physics3DPlugin().setup(engine);
      },
    ],
  ] as const)("%s names itself", async (name, call) => {
    const error = await caught(call);
    expect(error).toBeInstanceOf(GwenContextError);
    if (!(error instanceof GwenContextError)) return;
    expect(error.code).toBe("CORE:OUTSIDE_ENGINE_CONTEXT");
    expect(error.composable).toBe(name);
    expect(error.message.startsWith(`[${name}()]`)).toBe(true);
  });

  it("preloadMeshCollider with a glb path throws INVALID_SHAPE outside an engine, before the engine lookup", () => {
    const path: string = "./a.glb";
    const error = gwen(() => preloadMeshCollider(path));
    expect(error.code).toBe(Physics3DErrorCodes.INVALID_SHAPE);
    expect(error.composable).toBe("preloadMeshCollider");
  });

  it("physics3dVitePlugin without the pipeline names the composable and carries the hint only in dev", async () => {
    const code = "PHYSICS3D:VITE_PIPELINE_" + "MISSING";
    const line = "[physics3dVitePlugin()] gwen:transform-pipeline is not in the Vite config.";
    const missing = () =>
      resolveConfig(
        { configFile: false, logLevel: "silent", plugins: [physics3dVitePlugin()] },
        "serve",
      );

    const dev = await caught(missing);
    expect(dev).toBeInstanceOf(GwenError);
    if (!(dev instanceof GwenError)) return;
    expect(dev.code).toBe(code);
    expect(head(dev)).toBe(line);
    expect(dev.composable).toBe("physics3dVitePlugin");
    expect(dev.hint).toContain("gwen()");

    const previous = process.env["NODE_ENV"];
    try {
      process.env["NODE_ENV"] = "production";
      const prod = await caught(missing);
      expect(prod).toBeInstanceOf(GwenError);
      if (!(prod instanceof GwenError)) return;
      expect(prod.code).toBe(code);
      expect(head(prod)).toBe(line);
      expect(prod.composable).toBe("physics3dVitePlugin");
      expect(prod.hint).toBeUndefined();
    } finally {
      if (previous === undefined) delete process.env["NODE_ENV"];
      else process.env["NODE_ENV"] = previous;
    }
  });

  it("a failed bake names the file and carries the hint only in dev", async () => {
    const origin = new Error("bad glb");
    const root = mkdtempSync(join(tmpdir(), "gwen-bvh-error-"));
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "src", "x.glb"), new Uint8Array([1, 2, 3, 4]));
    const stub = join(root, "src", "physics-stub.ts");
    writeFileSync(stub, "export function useMeshCollider() {}\n");
    writeFileSync(
      join(root, "src", "game.ts"),
      `import { useMeshCollider } from "@gwenjs/physics3d";
export const anchor = useMeshCollider("./x.glb");
`,
    );
    const previous = process.env["NODE_ENV"];
    let server: ViteDevServer | undefined;
    try {
      _setBuildToolsLoader(async () => ({
        build_bvh_from_glb: () => {
          throw origin;
        },
      }));
      const pipeline = gwenPlugins().find((plugin) => plugin.name === "gwen:transform-pipeline");
      expect(pipeline?.name).toBe("gwen:transform-pipeline");
      if (pipeline === undefined) return;
      const api: unknown = pipeline.api;
      const register: unknown =
        typeof api === "object" && api !== null && "registerKit" in api
          ? api.registerKit
          : undefined;
      if (typeof register !== "function")
        throw new Error("registerKit is absent from the pipeline");
      physicsModule.setup(
        { vite: { bvhPrebake: true } },
        {
          addPlugin() {},
          addAutoImports() {},
          addVitePlugin() {},
          addSourceTransform(unit) {
            register.call(api, unit);
          },
          extendViteConfig() {},
          useFeature() {},
          hook() {},
          options: {},
        },
      );
      server = await createServer({
        configFile: false,
        root,
        logLevel: "silent",
        appType: "custom",
        plugins: [pipeline, physics3dVitePlugin({ bvhPrebake: true })],
        resolve: { alias: [{ find: "@gwenjs/physics3d", replacement: stub }] },
        server: { middlewareMode: true, hmr: false, fs: { strict: false } },
      });
      process.env["NODE_ENV"] = __GWEN_DEV__ ? "development" : "production";
      await expect(server.transformRequest("/src/game.ts")).rejects.toSatisfy((error: unknown) => {
        const record = typeof error === "object" && error !== null ? error : undefined;
        const message = record !== undefined && "message" in record ? String(record.message) : "";
        const cause = record !== undefined && "cause" in record ? record.cause : undefined;
        const causeRecord = typeof cause === "object" && cause !== null ? cause : undefined;
        const code =
          record !== undefined && "code" in record && typeof record.code === "string"
            ? record.code
            : causeRecord !== undefined &&
                "code" in causeRecord &&
                typeof causeRecord.code === "string"
              ? causeRecord.code
              : "";
        const fix = message.split("\n").some((line) => line.startsWith("Fix:"));
        const hint = "Fix: Export the mesh as triangles; see the physics3d docs.";
        return (
          code === "PHYSICS3D:BVH_PREBAKE_FAILED" &&
          message.includes("./x.glb") &&
          fix === __GWEN_DEV__ &&
          (__GWEN_DEV__ ? message.includes(hint) : true)
        );
      });
    } finally {
      if (previous === undefined) delete process.env["NODE_ENV"];
      else process.env["NODE_ENV"] = previous;
      _setBuildToolsLoader(async () => ({
        build_bvh_from_glb: () => new Uint8Array([0]),
      }));
      await server?.close();
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("exported error classes", () => {
  const rows: ReadonlyArray<{ readonly name: string; make: () => object }> = [
    {
      name: "PhysicsStaleEntityError",
      make: () =>
        new PhysicsStaleEntityError(Physics3DErrorCodes.STALE_ENTITY, createEntityId(1, 1), "step"),
    },
  ];

  it("every exported error class is instanceof GwenError", () => {
    for (const row of rows) expect(row.make(), row.name).toBeInstanceOf(GwenError);
  });
});
