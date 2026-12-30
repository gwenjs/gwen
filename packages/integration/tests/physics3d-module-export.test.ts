import { build, createServer, type InlineConfig, type Plugin } from "vite";
import { describe, expect, it } from "vitest";
import type { GwenKit } from "@gwenjs/schema";
import { gwen } from "@gwenjs/vite";
import { resolveConfigOf } from "./resolve-config";

const LAYERS_FILE = "/src/layers.js";

/** A file of a game that makes a table of layers and links nothing. */
const LAYERS = [
  'import { defineCollisions } from "@gwenjs/physics3d";',
  'const Layers = defineCollisions({ wall: [], hero: ["wall"] });',
  "useDynamicBody({ layer: Layers.wall });",
].join("\n");

function layersFile(): Plugin {
  return {
    name: "test:layers-file",
    resolveId: (id) => (id === LAYERS_FILE ? id : null),
    load: (id) => (id === LAYERS_FILE ? LAYERS : null),
  };
}

function isVitePlugin(value: object): value is Plugin {
  return "name" in value;
}

function isKit(value: object): value is GwenKit {
  return "options" in value;
}

function recordingKit(calls: string[]): GwenKit {
  const target = { options: {} };
  const proxy = new Proxy(target, {
    get(target, key) {
      if (typeof key !== "string") return undefined;
      if (key === "options") return target.options;
      return (..._args: readonly unknown[]) => {
        calls.push(key);
      };
    },
  });
  if (!isKit(proxy)) {
    throw new Error("recording kit is missing options");
  }
  return proxy;
}

describe("@gwenjs/physics3d module export", () => {
  it("D13 module export: import('@gwenjs/physics3d/module') resolves", async () => {
    const specifier = "@gwenjs/physics3d/module";
    const loaded: { default: { meta: { name: string } } } = await import(specifier);
    expect(loaded).toBeTruthy();
    expect(loaded.default.meta.name).toBe("@gwenjs/physics3d");
  });

  it("setup declares Physics3DPlugin with JSON-serializable options", async () => {
    const { GwenApp } = await import("@gwenjs/app/resolve");
    const loaded = await import("@gwenjs/physics3d/module");
    const gravity = { x: 0, y: -9.81, z: 0 };
    const resolved = {
      ...(await resolveConfigOf({})),
      modules: [loaded.default({ gravity })],
    };
    const app = new GwenApp();
    const declaration = await app.setupModules(resolved).then(
      () => app.pluginDeclarations.find((item) => item.src === "@gwenjs/physics3d"),
      () => undefined,
    );
    expect(declaration).toMatchObject({
      src: "@gwenjs/physics3d",
      export: "Physics3DPlugin",
      options: { gravity },
    });
    expect(JSON.parse(JSON.stringify(declaration))).toEqual(declaration);
  });

  it("the declared export exists on the package entry", async () => {
    const entry = await import("@gwenjs/physics3d");
    const { GwenApp } = await import("@gwenjs/app/resolve");
    const loaded = await import("@gwenjs/physics3d/module");
    const gravity = { x: 0, y: -9.81, z: 0 };
    const resolved = {
      ...(await resolveConfigOf({})),
      modules: [loaded.default({ gravity })],
    };
    const app = new GwenApp();
    const declaration = await app.setupModules(resolved).then(
      () => app.pluginDeclarations.find((item) => item.src === "@gwenjs/physics3d"),
      () => undefined,
    );
    expect(declaration?.export).toBe("Physics3DPlugin");
    expect(typeof entry.Physics3DPlugin).toBe("function");
  });

  it("the module hands the app a vite plugin named gwen:physics3d that leaves a file with layers as it is, in serve and in a build", async () => {
    const { GwenApp } = await import("@gwenjs/app/resolve");
    const loaded = await import("@gwenjs/physics3d/module");
    const resolved = { ...(await resolveConfigOf({})), modules: [loaded.default] };
    const app = new GwenApp();
    await app.setupModules(resolved);
    const [plugin] = app.vitePlugins;
    expect(plugin?.name).toBe("gwen:physics3d");
    expect(typeof plugin?.transform).toBe("function");
    expect(typeof plugin?.configResolved).toBe("function");
    if (!plugin || !isVitePlugin(plugin)) throw new Error("the module added no vite plugin");
    const pipeline = gwen().find(({ name }) => name === "gwen:transform-pipeline");
    if (!pipeline) throw new Error("gwen() has no transform pipeline");

    // What the file is on each side of the 3D plugin, in the order Vite runs them.
    const seen: string[] = [];
    const reader = (name: string): Plugin => ({
      name,
      transform(code, id) {
        if (id === LAYERS_FILE) seen.push(code);
      },
    });
    const config = {
      configFile: false,
      logLevel: "silent",
      plugins: [layersFile(), pipeline, reader("test:before"), plugin, reader("test:after")],
    } satisfies InlineConfig;

    const server = await createServer({
      ...config,
      optimizeDeps: { noDiscovery: true },
      server: { middlewareMode: true, hmr: false, watch: null },
    });
    try {
      await server.transformRequest(LAYERS_FILE);
    } finally {
      await server.close();
    }
    expect(seen.splice(0)).toEqual([LAYERS, LAYERS]);

    await build({
      ...config,
      build: {
        write: false,
        rolldownOptions: { input: LAYERS_FILE, external: ["@gwenjs/physics3d"] },
      },
    });
    expect(seen).toEqual([LAYERS, LAYERS]);
  });

  it("the module setup registers the plugin, auto-imports and vite plugin only", async () => {
    const calls: string[] = [];
    const loaded = await import("@gwenjs/physics3d/module");
    await loaded.default.setup({}, recordingKit(calls));
    expect(calls).toEqual(["addPlugin", "addAutoImports", "addVitePlugin"]);
  });

  it("the module setup with no option registers no build unit", async () => {
    const calls: string[] = [];
    const loaded = await import("@gwenjs/physics3d/module");
    await loaded.default.setup({}, recordingKit(calls));
    expect(calls).toEqual(["addPlugin", "addAutoImports", "addVitePlugin"]);
  });
});
