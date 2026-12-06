/**
 * `useMeshCollider("./x.glb", options)` keeps every option except `mesh` once the glb is baked.
 * Each case runs the real pipeline with the real `gwen:layer-inline` and `gwen:bvh-prebake` units.
 * The baker is a plain function that records the mesh names it receives.
 */

import { createHash } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { BUILT_IN_UNITS } from "../../src/pipeline/registry.js";
import { createBvhPrebakeTransform, layerInlineTransform } from "../../src/shared/layer-utils.js";
import { resolveRelativeId, runPipeline } from "./helpers.js";

const packageRoot = fileURLToPath(new URL("../../", import.meta.url));
const importer = join(
  fileURLToPath(new URL("../fixtures/bvh-prebake/mesh-option/", import.meta.url)),
  "input.ts",
);
const BAKED = new Uint8Array([0x62, 0x76, 0x68, 0x01]);
const NAME = `bvh-${createHash("md5").update(BAKED).digest("hex").slice(0, 8)}.bin`;
/** What the unit writes where the url goes: Vite replaces `import.meta.env.BASE_URL` with `base`. */
const URL_EXPR = `import.meta.env.BASE_URL + "${NAME}"`;
const IMPORT = `import { defineLayers, useMeshCollider } from "@gwenjs/physics3d";\n`;

interface Run {
  readonly code: string | undefined;
  readonly meshes: readonly (string | undefined)[];
}

async function run(body: string): Promise<Run> {
  const meshes: (string | undefined)[] = [];
  const unit = createBvhPrebakeTransform({
    bake(_glb, mesh) {
      meshes.push(mesh);
      return Promise.resolve(BAKED);
    },
    assets: new Map<string, Uint8Array>(),
  });
  const result = await runPipeline(`${IMPORT}${body}`, {
    id: importer,
    root: packageRoot,
    resolveId: resolveRelativeId,
    units: [...BUILT_IN_UNITS, layerInlineTransform, unit],
  });
  return { code: result?.code, meshes };
}

/** The line of the first `export const a`, after the rewrite. */
async function lineOfA(options: string): Promise<string | undefined> {
  const { code } = await run(`export const a = useMeshCollider("./a.glb", ${options});\n`);
  return code?.split("\n").find((line) => line.startsWith("export const a"));
}

describe("bvh-prebake options", () => {
  it("keeps friction next to the baked url", async () => {
    expect(await lineOfA("{ friction: 2 }")).toBe(
      `export const a = useMeshCollider({ __bvhUrl: ${URL_EXPR}, friction: 2 });`,
    );
  });

  it("keeps the other keys in order and drops mesh when mesh is first", async () => {
    const source = `export const a = useMeshCollider("./a.glb", { mesh: "T", friction: 2, isSensor: true });\n`;
    const { code, meshes } = await run(source);
    expect(code?.split("\n")[1]).toBe(
      `export const a = useMeshCollider({ __bvhUrl: ${URL_EXPR}, friction: 2, isSensor: true });`,
    );
    expect(meshes).toEqual(["T"]);
  });

  it("drops mesh when mesh is last", async () => {
    expect(await lineOfA(`{ friction: 2, mesh: "T" }`)).toBe(
      `export const a = useMeshCollider({ __bvhUrl: ${URL_EXPR}, friction: 2 });`,
    );
  });

  it("drops mesh when mesh sits between two keys", async () => {
    expect(await lineOfA(`{ friction: 2, mesh: "T", isSensor: true }`)).toBe(
      `export const a = useMeshCollider({ __bvhUrl: ${URL_EXPR}, friction: 2, isSensor: true });`,
    );
  });

  it("keeps a defineLayers reference next to the baked url without an edit conflict", async () => {
    const source = `const Layers = defineLayers({ ground: 1, player: 2 });
export const a = useMeshCollider("./a.glb", { mesh: "T", layer: Layers.ground, mask: Layers.player });
`;
    const code = run(source).then((result) => result.code ?? "");
    await expect(code).resolves.toContain(`useMeshCollider({ __bvhUrl: ${URL_EXPR}, layer: `);
    await expect(code).resolves.not.toContain("Layers.");
    await expect(code).resolves.not.toContain("mesh:");
  });

  it("two calls on one glb keep their own options and bake once", async () => {
    const source = `export const a = useMeshCollider("./a.glb", { friction: 1 });
export const b = useMeshCollider("./a.glb", { friction: 2 });
`;
    const { code, meshes } = await run(source);
    const lines = code?.split("\n") ?? [];
    expect(lines[1]).toBe(
      `export const a = useMeshCollider({ __bvhUrl: ${URL_EXPR}, friction: 1 });`,
    );
    expect(lines[2]).toBe(
      `export const b = useMeshCollider({ __bvhUrl: ${URL_EXPR}, friction: 2 });`,
    );
    expect(meshes).toHaveLength(1);
  });

  it("a computed key leaves the call untouched", async () => {
    const source = `const key = "friction";
export const a = useMeshCollider("./a.glb", { [key]: 1, friction: 2 });
`;
    const { code, meshes } = await run(source);
    expect(code).toBeUndefined();
    expect(meshes).toEqual([]);
  });
});
