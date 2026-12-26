/**
 * @file physics3dVitePlugin registers no layer-inline unit.
 */
import { createServer, resolveConfig, type Plugin, type ViteDevServer } from "vite";
import { describe, it, expect } from "vitest";
import { gwen } from "@gwenjs/vite";
import { physics3dVitePlugin, type GwenPhysics3DPluginOptions } from "../src/vite-plugin.js";
import { localVitePlugin } from "./support/local-vite-plugin";

const MODULE_ID = "/src/layers.ts";
const SPECIFIER = "@gwenjs/physics3d";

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
    "useDynamicBody({ layer: Layers.wall + /*@map*/ kept });",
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
  options: GwenPhysics3DPluginOptions = {},
): Promise<void> {
  const pipeline = gwen().find((plugin) => plugin.name === "gwen:transform-pipeline");
  expect(pipeline?.name).toBe("gwen:transform-pipeline");
  if (pipeline === undefined) return;
  const localPipeline = localVitePlugin(pipeline);
  const physics: Plugin[] = [];
  for (let index = 0; index < copies; index += 1) physics.push(physics3dVitePlugin(options));
  let server: ViteDevServer | undefined;
  try {
    server = await createServer({
      configFile: false,
      plugins: [virtualSource(MODULE_ID, source), localPipeline, ...physics],
      server: { middlewareMode: true, hmr: false },
      logLevel: "silent",
    });
    await run(server, localPipeline);
  } finally {
    await server?.close();
  }
}

describe("physics3dVitePlugin on the transform pipeline", () => {
  it("registers no layer-inline unit, bvhPrebake off and on", async () => {
    for (const bvhPrebake of [false, true]) {
      await withServer(
        stringSource(),
        1,
        async (server, pipeline) => {
          await server.transformRequest(MODULE_ID);
          expect(layerNames(pipeline), `bvhPrebake ${String(bvhPrebake)}`).toEqual([]);
        },
        { bvhPrebake },
      );
    }
  });

  it("throws the pipeline-absent error without gwen:transform-pipeline", async () => {
    await expect(
      resolveConfig(
        { configFile: false, logLevel: "silent", plugins: [physics3dVitePlugin()] },
        "serve",
      ),
    ).rejects.toMatchObject({ code: "PHYSICS3D:VITE_PIPELINE_" + "MISSING" });
  });

  it("twice registers no layer-inline unit", async () => {
    await withServer(aliasSource(), 2, async (server, pipeline) => {
      const result = await server.transformRequest(MODULE_ID);
      expect(layerNames(pipeline)).toEqual([]);
      expect(result?.code ?? "").toContain("const label = Layers.wall;");
    });
  });
});
