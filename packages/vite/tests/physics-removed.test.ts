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
import type { GwenSourceTransform as KitSourceTransform } from "@gwenjs/schema";
import * as canonical from "../src/pipeline/canonical.js";
import type { GwenImportBinding, GwenSourceTransform } from "../src/pipeline/types.js";
import { ViteErrorCodes } from "../src/errors.generated.js";
import * as rootEntry from "../src/index.js";
import { createTransformPipeline } from "../src/pipeline/transform-pipeline.js";
import {
  applyTransform,
  preparePipeline,
  resolveRelativeId,
} from "./transform-pipeline/helpers.js";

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
      ["@gwenjs/physics2d", "defineCollisions"],
      ["@gwenjs/physics3d", "defineCollisions"],
      ["@gwenjs/physics-core", "defineCollisions"],
      ["@gwenjs/physics3d", "useMeshCollider"],
      ["@gwenjs/physics3d", "preloadMeshCollider"],
    ];
    for (const [source, name] of pairs) {
      expect(canonical.calleeFor(source, name), `${source} ${name}`).toBeNull();
    }
    const keys = Object.keys(canonical.CANONICAL);
    for (const name of ["defineCollisions", "useMeshCollider", "preloadMeshCollider"]) {
      expect(keys).not.toContain(name);
    }
  });

  it("canonical.ts holds no terminal table", () => {
    const exported: Record<string, unknown> = canonical;
    expect(Object.keys(exported)).not.toContain("TERMINAL_SOURCES");
    expect(Object.keys(exported)).not.toContain("terminalExports");
    const text = readFileSync(join(packageRoot, "src/pipeline/canonical.ts"), "utf8");
    expect(text).not.toContain("@gwenjs/physics2d");
    expect(text).not.toContain("@gwenjs/physics3d");
  });
});

/** The rows the physics modules declare, read from a registered unit instead of from `canonical`. */
const PHYSICS_ROWS: Readonly<Record<string, readonly string[]>> = {
  "@gwenjs/physics2d": ["defineCollisions"],
  "@gwenjs/physics3d": ["defineCollisions", "useMeshCollider", "preloadMeshCollider"],
  "@gwenjs/physics-core": ["defineCollisions"],
};

function terminalUnit(rows: Readonly<Record<string, readonly string[]>>): KitSourceTransform {
  return { name: "test:terminal-sources", terminalSources: rows, run: () => [] };
}

async function bindingThrough(
  barrel: string,
  name: string,
  rows: Readonly<Record<string, readonly string[]>> = PHYSICS_ROWS,
): Promise<GwenImportBinding | null> {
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
    const plugin = createTransformPipeline({ units: [probe] });
    plugin.api.registerKit(terminalUnit(rows));
    await preparePipeline(plugin, resolveRelativeId, root);
    await applyTransform(plugin, code, id, resolveRelativeId);
    return binding;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe("a barrel that re-exports a physics source", () => {
  it.each([
    ["@gwenjs/physics2d", "defineCollisions"],
    ["@gwenjs/physics3d", "defineCollisions"],
    ["@gwenjs/physics3d", "useMeshCollider"],
    ["@gwenjs/physics3d", "preloadMeshCollider"],
    ["@gwenjs/physics-core", "defineCollisions"],
  ])(
    "a star barrel of a physics source binds its callee to that source: %s %s",
    async (source, name) => {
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
    expect(PHYSICS_ROWS[source], "the declared row").not.toContain(name);
    expect(await bindingThrough(`export * from "${source}";\n`, name)).toEqual({
      source: "./barrel",
      imported: name,
    });
  });

  it("a named re-export of a physics source still binds", async () => {
    expect(
      await bindingThrough(
        `export { defineCollisions } from "@gwenjs/physics2d";\n`,
        "defineCollisions",
      ),
    ).toEqual({ source: "@gwenjs/physics2d", imported: "defineCollisions" });
  });
});

describe("terminal sources come from the registered units", () => {
  it("a star barrel binds a source a registered unit declares terminal", async () => {
    const rows = { "@acme/physics-x": ["defineCollisions"] };
    expect(
      await bindingThrough(`export * from "@acme/physics-x";\n`, "defineCollisions", rows),
    ).toEqual({ source: "@acme/physics-x", imported: "defineCollisions" });
  });

  it("a star barrel does not bind a source no registered unit declares", async () => {
    expect(
      await bindingThrough(`export * from "@gwenjs/physics2d";\n`, "defineCollisions", {}),
    ).toEqual({ source: "./barrel", imported: "defineCollisions" });
  });

  it("a star barrel binds only the names the declaring unit lists", async () => {
    const rows = { "@acme/physics-x": ["defineCollisions"] };
    expect(
      await bindingThrough(`export * from "@acme/physics-x";\n`, "defineCollisions", rows),
    ).toEqual({ source: "@acme/physics-x", imported: "defineCollisions" });
    expect(await bindingThrough(`export * from "@acme/physics-x";\n`, "other", rows)).toEqual({
      source: "./barrel",
      imported: "other",
    });
  });
});
