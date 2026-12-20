// gwen() — a module turns a feature off from its options: a game use of it fails the dev server
// with VITE:FEATURE_OFF, naming the use and the module.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ViteDevServer } from "vite";
import { afterEach, describe, expect, it } from "vitest";
import { gwen } from "../../src/index.js";
import { createServer, withoutPrebundle } from "../isolated-server.js";
import { KIT_MODULE_IMPORT } from "../kit-module-url.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

/** A project whose module `@acme/opt` turns `scenes` off when its option `o` is `false`. */
function project(call: string): string {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gwen-module-off-gwen-")));
  roots.push(root);
  const write = (rel: string, code: string): void => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), code);
  };
  write(
    "gwen.config.ts",
    `import opt from "@acme/opt/module";\nexport default { modules: [opt(${call})] };\n`,
  );
  const pkg = { name: "@acme/opt", type: "module", exports: { "./module": "./module.mjs" } };
  write("node_modules/@acme/opt/package.json", JSON.stringify(pkg));
  write(
    "node_modules/@acme/opt/module.mjs",
    `${KIT_MODULE_IMPORT}export default defineGwenModule({ meta: { name: "@acme/opt", configKey: "opt" }, defaults: { o: true },
  features: (options) => (options.o === false ? [{ name: "scenes", off: true }] : []),
  setup() {} });\n`,
  );
  // A scene definition at line 2: a use of `scenes`.
  write(
    "menu.js",
    `const defineScene = (name) => name;\nexport const Menu = defineScene("Menu");\n`,
  );
  return root;
}

/** Starts a dev server of `gwen()`, transforms `/menu.js`. Gives the failure, or undefined. */
async function transformWith(call: string): Promise<unknown> {
  let server: ViteDevServer | undefined;
  try {
    server = await createServer({
      root: project(call),
      configFile: false,
      logLevel: "silent",
      plugins: [...gwen(), withoutPrebundle()],
      server: { host: "127.0.0.1", port: 0 },
    });
    return await server.transformRequest("/menu.js").then(
      () => undefined,
      (error: unknown) => error,
    );
  } catch (error) {
    return error;
  } finally {
    await server?.close();
  }
}

describe("gwen() — module off", () => {
  it("option false fails a game use with line", async () => {
    expect(await transformWith("{ o: true }")).toBeUndefined();
    const failure = await transformWith("{ o: false }");
    expect(failure).toMatchObject({ code: "VITE:FEATURE_OFF" });
    const message = failure instanceof Error ? failure.message : "";
    expect(message).toContain("menu.js:2");
    expect(message).toContain('"@acme/opt"');
    const hint =
      typeof failure === "object" && failure !== null && "hint" in failure ? failure.hint : "";
    expect(hint).toContain("module option");
    expect(hint).not.toContain("to true");
  }, 60_000);
});
