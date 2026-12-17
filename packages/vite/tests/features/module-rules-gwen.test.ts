// gwen() — a module that needs a feature the config turns off fails the dev server.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ViteDevServer } from "vite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { gwen } from "../../src/index.js";
import { createServer, withoutPrebundle } from "../isolated-server.js";

let root = "";
const write = (rel: string, code: string): void => {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, code);
};

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gwen-module-rules-gwen-")));
  // A module that needs `sceneStack` in every build: a bare name in its `features`.
  write(
    "node_modules/@acme/menus/package.json",
    JSON.stringify({
      name: "@acme/menus",
      version: "1.0.0",
      type: "module",
      exports: { "./module": "./module.mjs" },
    }),
  );
  write(
    "node_modules/@acme/menus/module.mjs",
    `export default { meta: { name: "@acme/menus" }, features: ["sceneStack"], setup() {} };\n`,
  );
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

/** Starts a dev server of `gwen()` on the project. Gives the failure, or undefined. */
async function startWith(features: string): Promise<unknown> {
  write("gwen.config.ts", `export default { modules: ["@acme/menus"], ${features} };\n`);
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
