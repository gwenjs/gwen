/**
 * The physics units, `./shared/layer-utils` and `VITE:BVH_PREBAKE_FAILED` are gone from
 * `@gwenjs/vite` (#840). The physics modules own those units now.
 */

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Node } from "oxc-parser";
import { walk } from "oxc-walker";
import { describe, expect, it } from "vitest";
import * as canonical from "../src/pipeline/canonical.js";
import type { GwenImportBinding, GwenSourceTransform } from "../src/pipeline/types.js";
import { ViteErrorCodes } from "../src/error-codes.js";
import * as rootEntry from "../src/index.js";
import { resolveRelativeId, runPipeline } from "./transform-pipeline/helpers.js";

const packageRoot = fileURLToPath(new URL("../", import.meta.url));
const REMOVED_NAMES = ["layerInlineTransform", "evalConstInt", "createBvhPrebakeTransform"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readJson(file: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(readFileSync(join(packageRoot, file), "utf8"));
  if (!isRecord(parsed)) throw new Error(`${file} is not an object`);
  return parsed;
}

describe("physics units left @gwenjs/vite", () => {
  it("package exports hold no shared/layer-utils entry", () => {
    const exportsMap = readJson("package.json")["exports"];
    expect(isRecord(exportsMap) ? Object.keys(exportsMap) : []).not.toContain(
      "./shared/layer-utils",
    );
    expect(Object.keys(readJson("public-api.snap.json"))).not.toContain("./shared/layer-utils");
    expect(readFileSync(join(packageRoot, "README.md"), "utf8")).not.toContain("layer-utils");
    const entry: Record<string, unknown> = rootEntry;
    for (const name of REMOVED_NAMES) expect(Object.keys(entry), name).not.toContain(name);
    const snapshot = JSON.stringify(readJson("public-api.snap.json"));
    for (const name of REMOVED_NAMES) expect(snapshot, name).not.toContain(name);
  });

  it("the old unit sources are gone", () => {
    for (const file of [
      "src/transforms/layer-inline.ts",
      "src/transforms/bvh-prebake.ts",
      "src/shared/layer-utils.ts",
      "src/shared/layer-utils.d.ts",
    ]) {
      expect(existsSync(join(packageRoot, file)), file).toBe(false);
    }
  });

  it("vite error codes hold no BVH_PREBAKE_FAILED", () => {
    expect(Object.keys(ViteErrorCodes)).not.toContain("BVH_PREBAKE_FAILED");
    expect(Object.values(ViteErrorCodes)).not.toContain("VITE:BVH_PREBAKE_FAILED");
    expect(readFileSync(join(packageRoot, "errors.table.json"), "utf8")).not.toContain(
      "BVH_PREBAKE_FAILED",
    );
  });
});

describe("the canonical table", () => {
  it("canonical table holds no physics callee", () => {
    const pairs: readonly (readonly [string, string])[] = [
      ["@gwenjs/physics2d", "defineLayers"],
      ["@gwenjs/physics3d", "defineLayers"],
      ["@gwenjs/physics-core", "defineLayers"],
      ["@gwenjs/physics3d", "useMeshCollider"],
      ["@gwenjs/physics3d", "preloadMeshCollider"],
    ];
    for (const [source, name] of pairs) {
      expect(canonical.calleeFor(source, name), `${source} ${name}`).toBeNull();
    }
    expect(Object.keys(canonical.CANONICAL)).not.toContain("defineLayers");
    expect(Object.keys(canonical.CANONICAL)).not.toContain("useMeshCollider");
    expect(Object.keys(canonical.CANONICAL)).not.toContain("preloadMeshCollider");
    const exported: Record<string, unknown> = canonical;
    const terminal = exported["TERMINAL_SOURCES"];
    expect(isRecord(terminal) ? Object.keys(terminal).sort() : []).toEqual([
      "@gwenjs/physics-core",
      "@gwenjs/physics2d",
      "@gwenjs/physics3d",
    ]);
  });
});

/** The binding the first call of the module resolves to. */
function firstBinding(target: { binding: GwenImportBinding | null }): GwenSourceTransform {
  return {
    name: "gwen:probe-first-binding",
    run(program, ctx) {
      let seen = false;
      walk(program, {
        enter(node: Node) {
          if (seen || node.type !== "CallExpression") return;
          seen = true;
          target.binding = ctx.resolveImport(node);
        },
      });
      return [];
    },
  };
}

/** Binding of `name` imported through `./barrel`, which holds `barrel`. */
async function bindingThrough(barrel: string, name: string): Promise<GwenImportBinding | null> {
  const root = mkdtempSync(join(realpathSync(tmpdir()), "gwen-terminal-star-"));
  try {
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, "barrel.ts"), barrel);
    const found: { binding: GwenImportBinding | null } = { binding: null };
    const code = `import { ${name} } from "./barrel";\nexport const run = ${name}({});\n`;
    await runPipeline(code, {
      id: join(root, "app.ts"),
      root,
      resolveId: resolveRelativeId,
      units: [firstBinding(found)],
    });
    return found.binding;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** The names a star re-export of `source` binds, from the terminal table. Empty without a row. */
function terminalNames(source: string): readonly string[] {
  const exported: Record<string, unknown> = canonical;
  const table = exported["TERMINAL_SOURCES"];
  const row = isRecord(table) ? table[source] : undefined;
  return Array.isArray(row) ? row.filter((item): item is string => typeof item === "string") : [];
}

describe("a barrel that re-exports a physics source", () => {
  it.each([
    ["@gwenjs/physics2d", "defineLayers"],
    ["@gwenjs/physics3d", "defineLayers"],
    ["@gwenjs/physics3d", "useMeshCollider"],
    ["@gwenjs/physics3d", "preloadMeshCollider"],
    ["@gwenjs/physics-core", "defineLayers"],
  ])(
    "a star barrel of a physics source binds its callee to that source: %s %s",
    async (source, name) => {
      expect(terminalNames(source), "the terminal table row").toContain(name);
      expect(await bindingThrough(`export * from "${source}";\n`, name)).toEqual({
        source,
        imported: name,
      });
    },
  );

  it.each([
    ["@gwenjs/physics2d", "useMeshCollider"],
    ["@gwenjs/physics2d", "somethingElse"],
    ["@gwenjs/physics3d", "somethingElse"],
  ])("a star barrel of %s does not bind %s", async (source, name) => {
    expect(terminalNames(source), "the terminal table row").not.toEqual([]);
    expect(terminalNames(source)).not.toContain(name);
    // Not bound: the import stays at the barrel, it does not point at the physics source.
    expect(await bindingThrough(`export * from "${source}";\n`, name)).toEqual({
      source: "./barrel",
      imported: name,
    });
  });

  it("a named re-export of a physics source still binds", async () => {
    expect(terminalNames("@gwenjs/physics2d"), "the terminal table row").toContain("defineLayers");
    expect(
      await bindingThrough(`export { defineLayers } from "@gwenjs/physics2d";\n`, "defineLayers"),
    ).toEqual({ source: "@gwenjs/physics2d", imported: "defineLayers" });
  });
});
