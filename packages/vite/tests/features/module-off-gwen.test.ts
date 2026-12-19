// gwen() — a module turns a feature off from its options: the game's use of it fails the dev
// server with VITE:FEATURE_OFF, naming the use and the module.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ViteDevServer } from "vite";
import { afterEach, describe, expect, it } from "vitest";
import { gwen } from "../../src/index.js";
import { createServer, withoutPrebundle } from "../isolated-server.js";

const roots: string[] = [];
const write = (root: string, rel: string, code: string): void => {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, code);
};

/** A project whose module `@acme/opt` turns `scenes` off when its option `o` is `false`. */
function project(section: string): string {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gwen-module-off-gwen-")));
  roots.push(root);
  write(root, "gwen.config.ts", `export default { modules: ["@acme/opt"], ${section} };\n`);
  write(
    root,
    "node_modules/@acme/opt/package.json",
    JSON.stringify({
      name: "@acme/opt",
      version: "1.0.0",
      type: "module",
      exports: { "./module": "./module.mjs" },
    }),
  );
  write(
    root,
    "node_modules/@acme/opt/module.mjs",
    [
      `export default {`,
      `  meta: { name: "@acme/opt", configKey: "opt" },`,
      `  defaults: { o: true },`,
      `  features(options) {`,
      `    return options.o === false ? [{ name: "scenes", off: true }] : [];`,
      `  },`,
      `  setup() {},`,
      `};`,
      ``,
    ].join("\n"),
  );
  // A scene definition at line 2: a use of `scenes`.
  write(
    root,
    "menu.js",
    `const defineScene = (name) => name;\nexport const Menu = defineScene("Menu");\n`,
  );
  return root;
}

afterEach(() => {
  for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
  roots.length = 0;
});

/** Starts a dev server of `gwen()`, transforms `/menu.js`. Gives the failure, or undefined. */
async function transformWith(section: string): Promise<unknown> {
  const root = project(section);
  let server: ViteDevServer | undefined;
  try {
    server = await createServer({
      root,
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
  it("option false fails a game use with file and line", async () => {
    // The option is not false: the module turns nothing off, the use is served.
    expect(await transformWith("opt: { o: true }")).toBeUndefined();

    const failure = await transformWith("opt: { o: false }");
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
