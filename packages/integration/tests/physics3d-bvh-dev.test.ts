/**
 * `bvhPrebake` works through the Vite plugin the 3D module adds: a dev server that cannot run that
 * plugin does not start.
 */

import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gwen } from "@gwenjs/vite";
import { createServer } from "vite";
import { afterEach, expect, it } from "vitest";

const PACKAGES = fileURLToPath(new URL("../../", import.meta.url));
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** A game whose config lists the 3D module alone, with `bvhPrebake`. */
function game(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "gwen-physics3d-bvh-dev-")));
  roots.push(root);
  mkdirSync(join(root, "node_modules", "@gwenjs"), { recursive: true });
  for (const name of ["app", "core", "kit", "physics3d", "vite"]) {
    symlinkSync(join(PACKAGES, name), join(root, "node_modules", "@gwenjs", name), "dir");
  }
  writeFileSync(join(root, "package.json"), `{ "name": "game", "type": "module" }`);
  writeFileSync(
    join(root, "gwen.config.ts"),
    `import { defineConfig } from "@gwenjs/app";
import physics3d from "@gwenjs/physics3d/module";
export default defineConfig({ modules: [physics3d({ vite: { bvhPrebake: true } })] });
`,
  );
  return root;
}

it("the physics3d plugin cannot be lost", async () => {
  const root = game();
  // The current folder of the suite has no `gwen.config.ts`, and `gwen()` gets no `root`.
  const outcome: unknown = await createServer({
    root,
    configFile: false,
    logLevel: "silent",
    cacheDir: join(root, ".vite"),
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false, watch: null },
    plugins: [
      ...gwen(),
      {
        name: "test:no-prebundle",
        configResolved(config) {
          config.optimizeDeps.include = [];
          for (const environment of Object.values(config.environments)) {
            environment.optimizeDeps.include = [];
          }
        },
      },
    ],
  }).then(
    async (server) => {
      await server.close();
      return "the dev server started";
    },
    (error: unknown) => error,
  );
  expect(outcome).toMatchObject({
    code: "VITE:PROJECT_ROOT_MISMATCH",
    message: expect.stringContaining(`gwen({ root: "${root}" })`),
  });
});
