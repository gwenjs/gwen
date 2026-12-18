// gwen() reads `features` of gwen.config.ts. Real Vite config resolution, dev server and build.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Plugin } from "vite";
import { gwen, type GwenPluginOptions } from "../../src/index.js";
import type { GwenFeaturesApi } from "../../src/plugins/features.js";
import { ENGINE_FEATURES } from "../../src/features/names.js";
import { build, createServer, resolveConfig, withoutPrebundle } from "../isolated-server.js";

let root = "";
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gwen-features-config-")));
  fs.writeFileSync(path.join(root, "package.json"), `{ "name": "game", "type": "module" }`);
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

/** Writes `gwen.config.ts` with `features` as written in `source`, in `dir`. */
function writeConfig(source: string, dir = root): void {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, "gwen.config.ts"),
    `export default { modules: [], features: ${source} };\n`,
  );
}

/** The engine flags that `define` holds. Other keys (`__GWEN_DEV__`) are not judged. */
function flagsIn(define: Record<string, unknown> | undefined): Record<string, string> {
  const defined: Record<string, string> = {};
  for (const entry of ENGINE_FEATURES) {
    const value = define?.[entry.flag];
    if (typeof value === "string") defined[entry.flag] = value;
  }
  return defined;
}

/** Resolves the Vite config of `root` for `command`, with `gwen(options)`. */
async function defined(
  command: "build" | "serve",
  options?: GwenPluginOptions,
): Promise<Record<string, string>> {
  const config = await resolveConfig(
    { root, configFile: false, logLevel: "silent", plugins: gwen(options) },
    command,
  );
  return flagsIn(config.define);
}

describe("gwen() — features of gwen.config.ts", () => {
  it("K1 features of gwen.config.ts set the defines through resolveConfig", async () => {
    writeConfig("{ sceneHistory: true, sceneGuards: false, hiddenHold: false }");
    expect(await defined("build")).toEqual({
      __GWEN_SCENE_HISTORY__: "true",
      __GWEN_SCENE_GUARDS__: "false",
      __GWEN_HIDDEN_HOLD__: "false",
      __GWEN_SCENES__: "true",
      __GWEN_SCENE_NAV__: "true",
      __GWEN_SIM_HOLD__: "true",
    });
  });

  it("K2 the gwen() option wins over the file key by key", async () => {
    writeConfig("{ sceneHistory: true, sceneGuards: false }");
    const flags = await defined("build", { features: { sceneGuards: true } });
    expect(flags.__GWEN_SCENE_GUARDS__).toBe("true");
    expect(flags.__GWEN_SCENE_HISTORY__).toBe("true");
  });

  it('K3 an unknown feature name fails resolveConfig with APP:CONFIG_INVALID and a message holding features.sceneHistry and "sceneHistory"', async () => {
    writeConfig("{ sceneHistry: true }");
    const failure = await defined("build").then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(failure).toMatchObject({ code: "APP:CONFIG_INVALID" });
    const message = failure instanceof Error ? failure.message : "";
    expect(message).toContain("features.sceneHistry");
    expect(message).toContain('"sceneHistory"');
  });

  it("K4 dev: only what the file fixes is defined", async () => {
    const seen: Record<string, string>[] = [];
    // One folder per config: the loader keeps the first read of a path.
    for (const [index, source] of ["{}", "{ hiddenHold: false }"].entries()) {
      const dir = path.join(root, `dev-${index}`);
      writeConfig(source, dir);
      const server = await createServer({
        root: dir,
        configFile: false,
        logLevel: "silent",
        plugins: [...gwen(), withoutPrebundle()],
        server: { host: "127.0.0.1", port: 0 },
      });
      try {
        seen.push(flagsIn(server.config.define));
      } finally {
        await server.close();
      }
    }
    expect(seen).toEqual([{}, { __GWEN_HIDDEN_HOLD__: "false" }]);
  });

  it("happy: a real build reads features from gwen.config.ts", async () => {
    writeConfig("{ sceneHistory: true, hiddenHold: false }");
    fs.writeFileSync(path.join(root, "main.js"), `export const answer = 42;\n`);
    const plugins = gwen();
    await build({
      root,
      configFile: false,
      logLevel: "silent",
      plugins,
      build: {
        outDir: path.join(root, "dist"),
        minify: false,
        write: false,
        lib: { entry: path.join(root, "main.js"), formats: ["es"], fileName: "main" },
      },
    });
    const api = plugins.find(isFeatures)?.api;
    expect(api?.flags().get("sceneHistory")).toBe(true);
    expect(api?.flags().get("hiddenHold")).toBe(false);
  });
});

/** The `gwen:features` plugin of the list `gwen()` returns. */
function isFeatures(plugin: Plugin): plugin is Plugin<GwenFeaturesApi> {
  return plugin.name === "gwen:features";
}
