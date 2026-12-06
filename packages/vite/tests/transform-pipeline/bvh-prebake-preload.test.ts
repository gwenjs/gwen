/**
 * `preloadMeshCollider("./x.glb", { mesh? })` is baked like `useMeshCollider("./x.glb", ...)`:
 * the path and the `mesh` option become one url string. Each case runs the real pipeline with the
 * real `gwen:bvh-prebake` unit. The baker is a plain function that records the mesh names it receives.
 */

import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { BUILT_IN_UNITS } from "../../src/pipeline/registry.js";
import { createBvhPrebakeTransform } from "../../src/shared/layer-utils.js";
import { resolveRelativeId, runPipeline } from "./helpers.js";

const packageRoot = fileURLToPath(new URL("../../", import.meta.url));
const importer = join(
  fileURLToPath(new URL("../fixtures/bvh-prebake/mesh-option/", import.meta.url)),
  "input.ts",
);
const BAKED = new Uint8Array([0x62, 0x76, 0x68, 0x01]);
const IMPORT = `import { preloadMeshCollider, useMeshCollider } from "@gwenjs/physics3d";\n`;

type Baker = (glb: Uint8Array, mesh: string | undefined) => Uint8Array;

interface Run {
  readonly code: string | undefined;
  readonly meshes: readonly (string | undefined)[];
}

function nameOf(bytes: Uint8Array): string {
  return `bvh-${createHash("md5").update(bytes).digest("hex").slice(0, 8)}.bin`;
}

/** Bytes that depend on the mesh, so two meshes of one glb give two names. */
function bakeByMesh(_glb: Uint8Array, mesh: string | undefined): Uint8Array {
  return new Uint8Array([0x62, 0x76, 0x68, ...new TextEncoder().encode(mesh ?? "")]);
}

async function run(body: string, head = IMPORT, bake: Baker = () => BAKED): Promise<Run> {
  const meshes: (string | undefined)[] = [];
  const unit = createBvhPrebakeTransform({
    bake(glb, mesh) {
      meshes.push(mesh);
      return Promise.resolve(bake(glb, mesh));
    },
    assets: new Map<string, Uint8Array>(),
  });
  const result = await runPipeline(`${head}${body}`, {
    id: importer,
    root: packageRoot,
    resolveId: resolveRelativeId,
    units: [...BUILT_IN_UNITS, unit],
  });
  return { code: result?.code, meshes };
}

/** The lines after the import, after the rewrite. */
function bodyLines(code: string | undefined): readonly string[] {
  return code?.split("\n").slice(1) ?? [];
}

const NAME = nameOf(BAKED);
/** What the unit writes where the url goes: Vite replaces `import.meta.env.BASE_URL` with `base`. */
function urlExpr(name: string): string {
  return `import.meta.env.BASE_URL + "${name}"`;
}
const URL_EXPR = urlExpr(NAME);

describe("bvh-prebake preloadMeshCollider", () => {
  it("rewrites the path to the baked url string", async () => {
    const { code } = await run(`export const h = preloadMeshCollider("./a.glb");\n`);
    expect(bodyLines(code)[0]).toBe(`export const h = preloadMeshCollider(${URL_EXPR});`);
  });

  it("bakes the named mesh and drops the options object", async () => {
    const source = `export const a = preloadMeshCollider("./a.glb", { mesh: "Terrain" });
export const b = preloadMeshCollider("../shared/a.glb", {});
export const c = preloadMeshCollider("./a.glb", { mesh: "T" },);
`;
    const { code, meshes } = await run(source);
    expect(meshes).toEqual(["Terrain", undefined, "T"]);
    expect(bodyLines(code).slice(0, 3)).toEqual([
      `export const a = preloadMeshCollider(${URL_EXPR});`,
      `export const b = preloadMeshCollider(${URL_EXPR});`,
      `export const c = preloadMeshCollider(${URL_EXPR},);`,
    ]);
  });

  it("leaves a call it cannot read as written, next to one it bakes", async () => {
    const head = `import { preloadMeshCollider as pre, useConvexCollider } from "@gwenjs/physics3d";
import { preloadMeshCollider as foreign } from "other-lib";
`;
    const untouched = `const name = "T";
const args = ["./a.glb"];
let path = "./a.glb";
export const extra = pre("./a.glb", { mesh: "T", friction: 1 });
export const named = pre("./a.glb", { mesh: name });
export const spread = pre(...args);
export const viaVar = pre(path);
export const outside = foreign("./a.glb");
export const convex = useConvexCollider("./a.glb");
`;
    const { code, meshes } = await run(`export const anchor = pre("./a.glb");\n${untouched}`, head);
    expect(meshes).toEqual([undefined]);
    expect(code?.split("\n").slice(2).join("\n")).toBe(
      `export const anchor = pre(${URL_EXPR});\n${untouched}`,
    );
  });

  it("one glb named by preloadMeshCollider and useMeshCollider bakes once and shares one url", async () => {
    const source = `export const a = useMeshCollider("./a.glb");
export const b = preloadMeshCollider("./a.glb");
`;
    const { code, meshes } = await run(source);
    expect(bodyLines(code).slice(0, 2)).toEqual([
      `export const a = useMeshCollider({ __bvhUrl: ${URL_EXPR} });`,
      `export const b = preloadMeshCollider(${URL_EXPR});`,
    ]);
    expect(meshes).toHaveLength(1);
  });

  it("the same glb with another mesh bakes again", async () => {
    const source = `export const a = preloadMeshCollider("./a.glb");
export const b = preloadMeshCollider("./a.glb", { mesh: "T" });
`;
    const { code, meshes } = await run(source, IMPORT, bakeByMesh);
    const whole = nameOf(bakeByMesh(BAKED, undefined));
    const named = nameOf(bakeByMesh(BAKED, "T"));
    expect(meshes).toEqual([undefined, "T"]);
    expect(named).not.toBe(whole);
    expect(bodyLines(code).slice(0, 2)).toEqual([
      `export const a = preloadMeshCollider(${urlExpr(whole)});`,
      `export const b = preloadMeshCollider(${urlExpr(named)});`,
    ]);
  });

  it("an absent glb raises VITE:BVH_PREBAKE_FAILED naming preloadMeshCollider", async () => {
    const absent = join(dirname(importer), "gone.glb");
    const pending = run(`export const h = preloadMeshCollider("./gone.glb");\n`);
    await expect(pending).rejects.toMatchObject({
      code: "VITE:BVH_PREBAKE_FAILED",
      message: expect.stringContaining(`preloadMeshCollider: ${absent} does not exist.`),
    });
    const collider = run(`export const h = useMeshCollider("./gone.glb");\n`);
    await expect(collider).rejects.toMatchObject({
      code: "VITE:BVH_PREBAKE_FAILED",
      message: expect.stringContaining(`useMeshCollider: ${absent} does not exist.`),
    });
  });
});
