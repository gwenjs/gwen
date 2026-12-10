// The physics units, `./shared/layer-utils` and `VITE:BVH_PREBAKE_FAILED` left @gwenjs/vite (#840).
import {
  existsSync,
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
    expect(readFileSync(join(packageRoot, "README.md"), "utf8")).not.toContain("layer-utils");
    const entry: Record<string, unknown> = rootEntry;
    const snapshot = JSON.stringify(readJson("public-api.snap.json"));
    for (const name of REMOVED_NAMES) {
      expect(Object.keys(entry), name).not.toContain(name);
      expect(snapshot, name).not.toContain(name);
    }
    expect(snapshot).not.toContain("./shared/layer-utils");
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
    const keys = Object.keys(canonical.CANONICAL);
    for (const name of ["defineLayers", "useMeshCollider", "preloadMeshCollider"]) {
      expect(keys).not.toContain(name);
    }
    const exported: Record<string, unknown> = canonical;
    const terminal = exported["TERMINAL_SOURCES"];
    expect(isRecord(terminal) ? Object.keys(terminal).sort() : []).toEqual([
      "@gwenjs/physics-core",
      "@gwenjs/physics2d",
      "@gwenjs/physics3d",
    ]);
  });
});

async function bindingThrough(barrel: string, name: string): Promise<GwenImportBinding | null> {
  const root = mkdtempSync(join(realpathSync(tmpdir()), "gwen-terminal-star-"));
  let binding: GwenImportBinding | null = null;
  const probe: GwenSourceTransform = {
    name: "gwen:probe-first-binding",
    run(program, ctx) {
      let seen = false;
      walk(program, {
        enter(node: Node) {
          if (seen || node.type !== "CallExpression") return;
          seen = true;
          binding = ctx.resolveImport(node);
        },
      });
      return [];
    },
  };
  try {
    writeFileSync(join(root, "barrel.ts"), barrel);
    const code = `import { ${name} } from "./barrel";\nexport const run = ${name}({});\n`;
    const id = join(root, "app.ts");
    await runPipeline(code, { id, root, resolveId: resolveRelativeId, units: [probe] });
    return binding;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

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
    ["@gwenjs/physics3d", "somethingElse"],
  ])("a star barrel of %s does not bind %s", async (source, name) => {
    expect(terminalNames(source), "the terminal table row").not.toEqual([]);
    expect(terminalNames(source)).not.toContain(name);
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
