// gwen() — a module that needs a feature the config turns off fails the dev server.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ViteDevServer } from "vite";
import { afterEach, describe, expect, it } from "vitest";
import { gwen } from "../../src/index.js";
import { createServer, withoutPrebundle } from "../isolated-server.js";
import { KIT_MODULE_IMPORT } from "../kit-module-url.js";

const roots: string[] = [];
const write = (root: string, rel: string, code: string): void => {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, code);
};

/** A project of its own per config: the config loader keeps the first read of a path. */
function project(config: string): string {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gwen-module-rules-gwen-")));
  roots.push(root);
  write(root, "gwen.config.ts", config);
  // A module that needs `sceneStack` in every build: a bare name in its `features`.
  write(
    root,
    "node_modules/@acme/menus/package.json",
    JSON.stringify({
      name: "@acme/menus",
      version: "1.0.0",
      type: "module",
      exports: { "./module": "./module.mjs" },
    }),
  );
  write(
    root,
    "node_modules/@acme/menus/module.mjs",
    `${KIT_MODULE_IMPORT}export default defineGwenModule({ meta: { name: "@acme/menus" }, features: ["sceneStack"], setup() {} });\n`,
  );
  return root;
}

afterEach(() => {
  for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
  roots.length = 0;
});

/** Starts a dev server of `gwen()` on a project. Gives the failure, or undefined. */
async function startWith(features: string): Promise<unknown> {
  const root = project(
    `import menus from "@acme/menus/module";\nexport default { modules: [menus], ${features} };\n`,
  );
  let failure: unknown;
  let server: ViteDevServer | undefined;
  try {
    server = await createServer({
      root,
      configFile: false,
      logLevel: "silent",
      plugins: [...gwen(), withoutPrebundle()],
      server: { host: "127.0.0.1", port: 0 },
    });
  } catch (error) {
    failure = error;
  } finally {
    await server?.close();
  }
  return failure;
}

describe("gwen() — module features", () => {
  it("gwen() reads the module features", async () => {
    // Nothing is false: the module needs `sceneStack`, the server starts.
    expect(await startWith("")).toBeUndefined();
    const failure = await startWith("features: { sceneStack: false }");
    expect(failure).toMatchObject({ code: "VITE:FEATURE_OFF" });
    const message = failure instanceof Error ? failure.message : "";
    expect(message).toContain('The module "@acme/menus" needs the feature "sceneStack"');
  }, 60_000);
});
