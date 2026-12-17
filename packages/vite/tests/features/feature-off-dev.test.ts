// gwen() — real dev server. A module that uses a false feature fails at transform time.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ViteDevServer } from "vite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { gwen, type GwenPluginOptions } from "../../src/index.js";
import { createServer, withoutPrebundle } from "../isolated-server.js";

let root = "";
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gwen-feature-off-dev-")));
  fs.writeFileSync(path.join(root, "gwen.config.ts"), "export default { modules: [] };\n");
  // A scene definition at line 2: a use of `scenes`.
  fs.writeFileSync(
    path.join(root, "menu.js"),
    `const defineScene = (name) => name;\nexport const Menu = defineScene("Menu");\n`,
  );
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

/** Runs `check` on a dev server of `gwen(options)`, then closes it. */
async function withServer(
  options: GwenPluginOptions | undefined,
  check: (server: ViteDevServer) => Promise<void>,
): Promise<void> {
  const server = await createServer({
    root,
    configFile: false,
    logLevel: "silent",
    plugins: [...gwen(options), withoutPrebundle()],
    server: { host: "127.0.0.1", port: 0 },
  });
  try {
    await check(server);
  } finally {
    await server.close();
  }
}

describe("gwen() — FEATURE_OFF on the dev server", () => {
  it("dev transform rejects a false use, passes otherwise", async () => {
    await withServer({ features: { scenes: false } }, async (server) => {
      const failure: unknown = await server.transformRequest("/menu.js").then(
        () => undefined,
        (error: unknown) => error,
      );
      expect(failure).toBeInstanceOf(Error);
      expect(failure).toMatchObject({ code: "VITE:FEATURE_OFF" });
      const message = failure instanceof Error ? failure.message : "";
      expect(message).toContain("menu.js:2");
      expect(message).toContain("features.scenes is false in the config");
    });
    // Nothing is false: the same module is served.
    await withServer(undefined, async (server) => {
      const result = await server.transformRequest("/menu.js");
      expect(result?.code).toContain("defineScene");
    });
  });
});
