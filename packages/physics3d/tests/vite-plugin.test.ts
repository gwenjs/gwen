/**
 * @file physics3dVitePlugin registers no unit on the transform pipeline.
 */
import { build, createServer, resolveConfig, type Plugin, type ViteDevServer } from "vite";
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

function unitNames(plugin: Plugin): unknown {
  const api: unknown = plugin.api;
  return typeof api === "object" && api !== null && "names" in api ? api.names : undefined;
}

function stringSource(): string {
  return [
    `import { defineCollisions } from "${SPECIFIER}";`,
    "const Layers = defineCollisions({ wall: [] });",
    'const label = "Layers.wall";',
    "useDynamicBody({ layer: Layers.wall + /*@map*/ kept });",
  ].join("\n");
}

function aliasSource(): string {
  return [
    `import { defineCollisions as dl } from "${SPECIFIER}";`,
    "const Layers = dl({ wall: [] });",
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

/** The unit names of the same pipeline with no physics plugin. */
async function baseNames(source: string): Promise<unknown> {
  let names: unknown;
  await withServer(source, 0, async (server, pipeline) => {
    await server.transformRequest(MODULE_ID);
    names = unitNames(pipeline);
  });
  expect(names).toEqual(expect.arrayContaining([expect.any(String)]));
  return names;
}

describe("physics3dVitePlugin on the transform pipeline", () => {
  it("registers no layer-inline unit, bvhPrebake off and on", async () => {
    const expected = await baseNames(stringSource());
    for (const bvhPrebake of [false, true]) {
      await withServer(
        stringSource(),
        1,
        async (server, pipeline) => {
          await server.transformRequest(MODULE_ID);
          expect(unitNames(pipeline), `bvhPrebake ${String(bvhPrebake)}`).toEqual(expected);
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
    const expected = await baseNames(aliasSource());
    await withServer(aliasSource(), 2, async (server, pipeline) => {
      const result = await server.transformRequest(MODULE_ID);
      expect(unitNames(pipeline)).toEqual(expected);
      expect(result?.code ?? "").toContain("const label = Layers.wall;");
    });
  });
});

/** The first statement the plugin gives a file that held `linkGroups`. */
const UNLINK = 'globalThis[Symbol.for("gwen.physicsUnlink")]?.(import.meta.url);';

/** Every module of `files`, by id. */
function virtualFiles(files: ReadonlyMap<string, string>): Plugin {
  return {
    name: "test:virtual-files",
    enforce: "pre",
    resolveId: (id) => (files.has(id) ? id : null),
    load: (id) => files.get(id) ?? null,
  };
}

describe("physics3dVitePlugin and a linkGroups call that leaves", () => {
  it("keeps the 3D unlink line in serve after the last linkGroups left, none in a build", async () => {
    const call = `import { linkGroups } from "@gwenjs/physics3d";\nlinkGroups(left, right);`;
    const files = new Map([
      ["/src/links.ts", call],
      ["/src/other.ts", "export const other = 1;"],
      ["/src/note.css", "/* linkGroups */"],
      ["/src/shown.ts?raw", 'export default "linkGroups";'],
      ["/node_modules/kit/index.js", "linkGroups(left, right);"],
    ]);
    const pipeline = gwen().find((plugin) => plugin.name === "gwen:transform-pipeline");
    expect(pipeline?.name).toBe("gwen:transform-pipeline");
    if (pipeline === undefined) return;
    const plugins = [virtualFiles(files), localVitePlugin(pipeline), physics3dVitePlugin()];
    const server = await createServer({
      configFile: false,
      plugins,
      // A virtual `?raw` id is no file of the disk: the fs guard of Vite would refuse it.
      server: { middlewareMode: true, hmr: false, fs: { strict: false } },
      logLevel: "silent",
    });
    try {
      const code = async (id: string) => (await server.transformRequest(id))?.code ?? "";
      expect((await code("/src/links.ts")).startsWith(UNLINK)).toBe(true);

      // The last call leaves the file, and Vite asks for it under a query.
      files.set("/src/links.ts", "export const cut = 1;");
      files.set("/src/links.ts?t=1", "export const cut = 1;");
      server.environments.client.moduleGraph.invalidateAll();
      for (const id of ["/src/links.ts", "/src/links.ts?t=1"]) {
        expect((await code(id)).split("\n")[0], id).toBe(`${UNLINK}export const cut = 1;`);
      }

      for (const id of ["/src/other.ts", "/node_modules/kit/index.js", "/src/note.css"]) {
        expect(await code(id), id).not.toContain("gwen.physicsUnlink");
      }
      // The text of a file is not a run of it: its links stay.
      expect(await code("/src/shown.ts?raw")).not.toContain("gwen.physicsUnlink");
    } finally {
      await server.close();
    }

    files.set("/src/links.ts", call);
    const built = await build({
      configFile: false,
      plugins,
      logLevel: "silent",
      build: {
        write: false,
        minify: false,
        rolldownOptions: { input: "/src/links.ts", external: ["@gwenjs/physics3d"] },
      },
    });
    const outputs = Array.isArray(built) ? built : [built];
    const chunks = outputs.flatMap((output) => ("output" in output ? output.output : []));
    const text = chunks.map((chunk) => (chunk.type === "chunk" ? chunk.code : "")).join("\n");
    expect(text).toContain("linkGroups(left, right)");
    expect(text).not.toContain("gwen.physicsUnlink");
  }, 60_000);
});
