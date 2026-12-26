/**
 * @file physics2dVitePlugin registers no layer-inline unit and names none.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { createServer, resolveConfig, type Plugin, type ViteDevServer } from "vite";
import { describe, it, expect } from "vitest";
import { gwen } from "@gwenjs/vite";
import { physics2dVitePlugin } from "../../src/vite-plugin.js";

const MODULE_ID = "/src/layers.ts";
const SPECIFIER = "@gwenjs/physics2d";

function virtualSource(id: string, source: string): Plugin {
  return {
    name: "test:virtual-source",
    enforce: "pre",
    resolveId(sourceId) {
      if (sourceId === id) return sourceId;
      return null;
    },
    load(sourceId) {
      if (sourceId === id) return source;
      return null;
    },
  };
}

function layerNames(plugin: Plugin): string[] {
  const api: unknown = plugin.api;
  if (typeof api !== "object" || api === null || !("names" in api)) return [];
  const names: unknown = api.names;
  if (!Array.isArray(names)) return [];
  const found: string[] = [];
  for (const name of names) {
    if (typeof name === "string" && name.endsWith(":layer-inline")) found.push(name);
  }
  return found;
}

function stringSource(): string {
  return [
    `import { defineLayers } from "${SPECIFIER}";`,
    "const Layers = defineLayers({ wall: 1 << 2 });",
    'const label = "Layers.wall";',
    "useStaticBody({ layer: Layers.wall + /*@map*/ kept });",
  ].join("\n");
}

function aliasSource(): string {
  return [
    `import { defineLayers as dl } from "${SPECIFIER}";`,
    "const Layers = dl({ wall: (1 << 0) | (1 << 2) });",
    "const label = Layers.wall;",
  ].join("\n");
}

async function withServer(
  source: string,
  copies: number,
  run: (server: ViteDevServer, pipeline: Plugin) => Promise<void>,
): Promise<void> {
  const pipeline = gwen().find((plugin) => plugin.name === "gwen:transform-pipeline");
  expect(pipeline?.name).toBe("gwen:transform-pipeline");
  if (pipeline === undefined) return;
  const physics: Plugin[] = [];
  for (let index = 0; index < copies; index += 1) physics.push(physics2dVitePlugin());
  let server: ViteDevServer | undefined;
  try {
    server = await createServer({
      configFile: false,
      plugins: [virtualSource(MODULE_ID, source), pipeline, ...physics],
      server: { middlewareMode: true, hmr: false },
      logLevel: "silent",
    });
    await run(server, pipeline);
  } finally {
    await server?.close();
  }
}

describe("physics2dVitePlugin on the transform pipeline", () => {
  it("registers no unit on the pipeline api", async () => {
    await withServer(stringSource(), 1, async (server, pipeline) => {
      await server.transformRequest(MODULE_ID);
      expect(layerNames(pipeline)).toEqual([]);
    });
  });

  it("throws the pipeline-absent error without gwen:transform-pipeline", async () => {
    await expect(
      resolveConfig(
        { configFile: false, logLevel: "silent", plugins: [physics2dVitePlugin()] },
        "serve",
      ),
    ).rejects.toMatchObject({ code: "PHYSICS2D:VITE_PIPELINE_" + "MISSING" });
  });

  it("twice registers no unit", async () => {
    await withServer(aliasSource(), 2, async (server, pipeline) => {
      const result = await server.transformRequest(MODULE_ID);
      expect(layerNames(pipeline)).toEqual([]);
      expect(result?.code ?? "").toContain("const label = Layers.wall;");
    });
  });

  it("the TSDoc of physics2dVitePlugin names no layer unit", () => {
    const file = fileURLToPath(new URL("../../src/vite-plugin.ts", import.meta.url));
    const text = readFileSync(file, "utf8");
    expect(text).not.toContain("physics:layer-inline");
    expect(text).not.toContain("Layer inlining");
  });

  it("is marked @deprecated in the JSDoc of the exported function", () => {
    const file = fileURLToPath(new URL("../../src/vite-plugin.ts", import.meta.url));
    const source = ts.createSourceFile(
      file,
      readFileSync(file, "utf8"),
      ts.ScriptTarget.Latest,
      true,
    );
    let deprecated: ts.JSDocDeprecatedTag | undefined;
    let found = false;
    source.forEachChild((node) => {
      if (!ts.isFunctionDeclaration(node) || node.name?.text !== "physics2dVitePlugin") return;
      found = true;
      deprecated = ts.getJSDocDeprecatedTag(node);
    });
    expect(found).toBe(true);
    expect(deprecated?.tagName.text).toBe("deprecated");
  });
});
