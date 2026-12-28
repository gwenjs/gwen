/**
 * A framework provider is pre-bundled through `@gwenjs/app` (#2036). A game that cannot resolve
 * `@gwenjs/app` from its root gets no such entry, so Vite logs no dependency it cannot resolve.
 */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createLogger } from "vite";
import { expect, it } from "vitest";
import { gwen } from "../src/index.js";
import { createServer } from "./isolated-server.js";

const workspace = fileURLToPath(new URL("../../", import.meta.url));

/** The client `include` list and the log of a dev server of a game that links `packages`. */
async function optimizerOf(packages: readonly string[]) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "gwen-provider-")));
  const lines: string[] = [];
  const customLogger = createLogger("info");
  for (const level of ["info", "warn", "error"] as const) {
    customLogger[level] = (message) => {
      lines.push(message);
    };
  }
  let server: Awaited<ReturnType<typeof createServer>> | undefined;
  try {
    writeFileSync(join(root, "gwen.config.ts"), "export default {};\n");
    mkdirSync(join(root, "node_modules", "@gwenjs"), { recursive: true });
    for (const name of packages) {
      symlinkSync(join(workspace, name), join(root, "node_modules", "@gwenjs", name), "dir");
    }
    server = await createServer({
      root,
      configFile: false,
      customLogger,
      clearScreen: false,
      plugins: gwen(),
      server: { middlewareMode: true, hmr: false, watch: null },
    });
    const client = server.environments.client;
    await client.depsOptimizer?.scanProcessing;
    return { include: client.config.optimizeDeps.include ?? [], lines };
  } finally {
    await server?.close();
    rmSync(root, { recursive: true, force: true });
  }
}

const unresolved = (lines: readonly string[]): string[] =>
  lines.filter((line) => line.includes("Failed to resolve dependency"));

it("a provider is included only when it resolves from the game root", async () => {
  const withApp = await optimizerOf(["core", "kit", "app"]);
  expect(withApp.include).toContain("@gwenjs/app > @gwenjs/renderer-core");
  expect(unresolved(withApp.lines)).toEqual([]);

  const withoutApp = await optimizerOf(["core", "kit"]);
  expect(withoutApp.include.filter((id) => id.startsWith("@gwenjs/app > "))).toEqual([]);
  expect(unresolved(withoutApp.lines)).toEqual([]);
}, 60_000);
