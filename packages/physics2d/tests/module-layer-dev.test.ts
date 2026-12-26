/**
 * A Vite dev server with `gwen()` and the real 2D module serves a named layer as written.
 */

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer, type Plugin, type ViteDevServer } from "vite";
import { expect, it } from "vitest";
import { gwen } from "@gwenjs/vite";

const here = dirname(fileURLToPath(import.meta.url));
const moduleEntry = join(here, "..", "src", "module.ts");

const APP = [
  'import { defineLayers } from "@gwenjs/physics2d";',
  "const Layers = defineLayers({ wall: 1 << 2 });",
  "export const mask = Layers.wall;",
  "export const body = () => useStaticBody();",
].join("\n");

/** `gwen()` adds its `@gwenjs/*` entries to `optimizeDeps.include`; emptied, no server starts a cold pre-bundle. */
function withoutPrebundle(): Plugin {
  return {
    name: "test:no-prebundle",
    configResolved(config) {
      config.optimizeDeps.include = [];
      for (const environment of Object.values(config.environments)) {
        environment.optimizeDeps.include = [];
      }
    },
  };
}

it("Layers.wall stays as written in dev with the 2D module", async () => {
  // In the package dir: jiti resolves the workspace packages of the config from there.
  const root = realpathSync(mkdtempSync(join(here, "..", ".tmp-layer-dev-")));
  let server: ViteDevServer | undefined;
  try {
    const moduleDir = join(root, "src", "modules", "physics2d");
    mkdirSync(moduleDir, { recursive: true });
    writeFileSync(join(root, "gwen.config.ts"), "export default { modules: [] };\n");
    writeFileSync(
      join(moduleDir, "index.ts"),
      `export { default } from ${JSON.stringify(moduleEntry)};\n`,
    );
    writeFileSync(join(root, "src", "app.ts"), APP);
    server = await createServer({
      root,
      configFile: false,
      logLevel: "silent",
      clearScreen: false,
      cacheDir: join(root, ".vite"),
      plugins: [...gwen(), withoutPrebundle()],
      server: { middlewareMode: true, hmr: false, watch: null, host: "127.0.0.1" },
    });
    const served = (await server.transformRequest("/src/app.ts"))?.code ?? "";
    // The injected import shows the server loaded the 2D module.
    expect(served).toMatch(/import \{[^}]*useStaticBody[^}]*\} from/);
    expect(served).toContain("const mask = Layers.wall;");
  } finally {
    await server?.close();
    rmSync(root, { recursive: true, force: true });
  }
});
