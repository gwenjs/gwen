/**
 * A `const` string binding that names a relative `.glb` is baked like the literal it holds, for
 * `useMeshCollider` and `preloadMeshCollider`. Each case runs the real pipeline with the real
 * `gwen:bvh-prebake` unit. The baker is a plain function that records the mesh names it receives.
 */

import { createHash } from "node:crypto";
import { join } from "node:path";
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
const NAME = `bvh-${createHash("md5").update(BAKED).digest("hex").slice(0, 8)}.bin`;
/** What the unit writes where the url goes: Vite replaces `import.meta.env.BASE_URL` with `base`. */
const URL_EXPR = `import.meta.env.BASE_URL + "${NAME}"`;
const IMPORT = `import { preloadMeshCollider, useMeshCollider } from "@gwenjs/physics3d";\n`;

interface Run {
  readonly code: string | undefined;
  readonly meshes: readonly (string | undefined)[];
  readonly emitted: readonly string[];
}

async function run(body: string): Promise<Run> {
  const meshes: (string | undefined)[] = [];
  const assets = new Map<string, Uint8Array>();
  const unit = createBvhPrebakeTransform({
    bake(_glb, mesh) {
      meshes.push(mesh);
      return Promise.resolve(BAKED);
    },
    assets,
  });
  const result = await runPipeline(`${IMPORT}${body}`, {
    id: importer,
    root: packageRoot,
    resolveId: resolveRelativeId,
    units: [...BUILT_IN_UNITS, unit],
  });
  return { code: result?.code, meshes, emitted: [...assets.keys()] };
}

/** The lines after the import, after the rewrite. */
function bodyLines(code: string | undefined): readonly string[] {
  return code?.split("\n").slice(1) ?? [];
}

describe("bvh-prebake const path", () => {
  it("useMeshCollider(p) with a const string path bakes the file and rewrites the call", async () => {
    const source = `const p = "./a.glb";
export const a = useMeshCollider(p, { mesh: "T", friction: 2 });
`;
    const { code, meshes, emitted } = await run(source);
    expect(bodyLines(code).slice(0, 2)).toEqual([
      `const p = "./a.glb";`,
      `export const a = useMeshCollider({ __bvhUrl: ${URL_EXPR}, friction: 2 });`,
    ]);
    expect(meshes).toEqual(["T"]);
    expect(emitted).toEqual([NAME]);
  });

  it("preloadMeshCollider(p) with a const string path is rewritten to the url string", async () => {
    const source = `export const p = "../mesh-option/a.glb";
export const a = preloadMeshCollider(p);
`;
    const { code, emitted } = await run(source);
    expect(bodyLines(code).slice(0, 2)).toEqual([
      `export const p = "../mesh-option/a.glb";`,
      `export const a = preloadMeshCollider(${URL_EXPR});`,
    ]);
    expect(emitted).toEqual([NAME]);
  });

  it("the const nearest to the call is the one that is read", async () => {
    const source = `const p = "./gone.glb";
export function load() {
  const p = "./a.glb";
  return useMeshCollider(p);
}
`;
    const { code } = await run(source);
    expect(bodyLines(code)[3]).toBe(`  return useMeshCollider({ __bvhUrl: ${URL_EXPR} });`);
  });

  it("useMeshCollider(p) follows a const in an enclosing scope of the same module", async () => {
    const source = `const p = "./a.glb";
export function f() {
  return useMeshCollider(p);
}
`;
    const { code } = await run(source);
    expect(bodyLines(code)[2]).toBe(`  return useMeshCollider({ __bvhUrl: ${URL_EXPR} });`);
  });

  it("the declarator of the name is read, not its neighbour", async () => {
    const source = `const other = "./gone.glb", p = "./a.glb";
export const a = useMeshCollider(p);
`;
    const { code } = await run(source);
    expect(bodyLines(code)[1]).toBe(`export const a = useMeshCollider({ __bvhUrl: ${URL_EXPR} });`);
  });

  it.each([
    ["a let binding", `let p = "./a.glb";\nexport const a = useMeshCollider(p);\n`],
    ["a var binding", `var p = "./a.glb";\nexport const a = useMeshCollider(p);\n`],
    ["a const number", `const p = 1;\nexport const a = useMeshCollider(p);\n`],
    ["a const template", "const p = `./a.glb`;\nexport const a = useMeshCollider(p);\n"],
    ["a const absolute path", `const p = "/a.glb";\nexport const a = useMeshCollider(p);\n`],
    ["a const that is not a glb", `const p = "./a.gltf";\nexport const a = useMeshCollider(p);\n`],
    [
      "a const shadowed by a parameter",
      `const p = "./a.glb";\nexport function f(p: string) {\n  return useMeshCollider(p);\n}\n`,
    ],
    [
      "a const shadowed by an inner let",
      `const p = "./a.glb";\nexport function f() {\n  let p = "./a.glb";\n  return useMeshCollider(p);\n}\n`,
    ],
    [
      "a destructured const",
      `const { p } = { p: "./a.glb" };\nexport const a = useMeshCollider(p);\n`,
    ],
    [
      "an imported binding",
      `import { p } from "./paths.js";\nexport const a = useMeshCollider(p);\n`,
    ],
    [
      "a const that holds another identifier",
      `const q = "./a.glb";\nconst p = q;\nexport const a = useMeshCollider(p);\n`,
    ],
    [
      "a const of a ternary",
      `const p = flag ? "./a.glb" : "./b.glb";\nexport const a = useMeshCollider(p);\n`,
    ],
    [
      "a var in a nested block",
      `const p = "./a.glb";\nexport function f() {\n  { var p = "./gone.glb"; }\n  return useMeshCollider(p);\n}\n`,
    ],
    [
      "a var in a for loop",
      `const p = "./a.glb";\nexport function f() {\n  for (var p = "./gone.glb"; false;) {}\n  return useMeshCollider(p);\n}\n`,
    ],
    [
      "a var in an if",
      `const p = "./a.glb";\nexport function f() {\n  if (c) { var p = "./gone.glb"; }\n  return useMeshCollider(p);\n}\n`,
    ],
    [
      "an enum in a function",
      `const p = "./a.glb";\nexport function f() {\n  enum p { A }\n  return useMeshCollider(p);\n}\n`,
    ],
    [
      "an import-equals in a namespace",
      `const p = "./a.glb";\nnamespace N {\n  import p = M.x;\n  export const a = useMeshCollider(p);\n}\n`,
    ],
    [
      "a namespace in a namespace",
      `const p = "./a.glb";\nnamespace N {\n  namespace p {\n    export const x = 1;\n  }\n  export const a = useMeshCollider(p);\n}\n`,
    ],
    [
      "a dotted namespace in a namespace",
      `const p = "./a.glb";\nnamespace N {\n  namespace p.q {\n    export const x = 1;\n  }\n  export const a = useMeshCollider(p);\n}\n`,
    ],
    [
      "a destructured var in a nested block",
      `const p = "./a.glb";\nexport function f() {\n  { var { p } = o; }\n  return useMeshCollider(p);\n}\n`,
    ],
  ])("%s stays as written next to a const path that is baked", async (_name, negative) => {
    const anchor = `const anchor = "./anchor.glb";\nexport const ok = useMeshCollider(anchor);\n`;
    const { code, meshes, emitted } = await run(`${anchor}${negative}`);
    const baked = anchor.replace(
      "useMeshCollider(anchor)",
      `useMeshCollider({ __bvhUrl: ${URL_EXPR} })`,
    );
    expect(code).toBe(`${IMPORT}${baked}${negative}`);
    expect(meshes).toEqual([undefined]);
    expect(emitted).toEqual([NAME]);
  });
});
