// gwen() — real dev server. Only what the `features` option fixes is defined.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ViteDevServer } from "vite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { gwen, type GwenPluginOptions } from "../../src/index.js";
import { ENGINE_FEATURES } from "../../src/features/names.js";
import { createServer, withoutPrebundle } from "../isolated-server.js";

let root = "";
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "gwen-features-dev-"));
  fs.writeFileSync(path.join(root, "gwen.config.ts"), "export default { modules: [] };\n");
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

/** Runs `check` on a dev server of `gwen(options)`, then closes it. */
async function withServer(
  options: GwenPluginOptions | undefined,
  check: (server: ViteDevServer) => void,
): Promise<void> {
  const server = await createServer({
    root,
    configFile: false,
    logLevel: "silent",
    plugins: [...gwen(options), withoutPrebundle()],
    server: { host: "127.0.0.1", port: 0 },
  });
  try {
    check(server);
  } finally {
    await server.close();
  }
}

/** The engine flags that `config.define` holds. Other keys (`__GWEN_DEV__`) are not judged. */
function definedFlags(server: ViteDevServer): Record<string, string> {
  const defined: Record<string, string> = {};
  for (const entry of ENGINE_FEATURES) {
    const value: unknown = server.config.define?.[entry.flag];
    if (typeof value === "string") defined[entry.flag] = value;
  }
  return defined;
}

const featuresPlugins = (server: ViteDevServer): string[] =>
  server.config.plugins.filter((plugin) => plugin.name === "gwen:features").map((p) => p.name);

describe("gwen() — dev server flags", () => {
  it("dev: gwen() with hiddenHold false defines only __GWEN_HIDDEN_HOLD__ among the engine flags", async () => {
    expect(ENGINE_FEATURES).toHaveLength(12);
    await withServer({ features: { hiddenHold: false } }, (server) => {
      expect(definedFlags(server)).toEqual({ __GWEN_HIDDEN_HOLD__: "false" });
    });
  });

  it("dev: gwen() with an empty or absent features option holds one gwen:features and defines no engine flag", async () => {
    for (const options of [{ features: {} }, undefined]) {
      await withServer(options, (server) => {
        expect(featuresPlugins(server)).toEqual(["gwen:features"]);
        expect(definedFlags(server)).toEqual({});
      });
    }
  });
});
