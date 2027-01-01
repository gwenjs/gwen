/**
 * Tests @gwenjs/vite
 * Verifies the `GWEN_VERSION` constant of `virtual:gwen/env` when the `version` field of
 * `@gwenjs/core/package.json` is not a string. `@gwenjs/vite` depends on `@gwenjs/core`; the
 * temporary manifest is installed with `Module._resolveFilename`. One case per file: Node caches
 * the resolution of `@gwenjs/core/package.json` for the whole worker.
 */

import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import Module from "node:module";
import os from "node:os";
import * as path from "node:path";
import { gwenVirtualPlugin } from "../src/plugins/virtual-env";
import { createServer, withoutPrebundle } from "./isolated-server.js";

declare module "node:module" {
  /** Node's resolver, which `@types/node` does not declare. `installCoreManifest` wraps it. */
  function _resolveFilename(request: string, ...rest: unknown[]): string;
}

const ENV_ID = "\0virtual:gwen/env";

let restore: (() => void) | undefined;

afterEach(() => {
  restore?.();
  restore = undefined;
});

/**
 * Serves `request === "@gwenjs/core/package.json"` from a temporary manifest.
 * `@gwenjs/vite` depends on `@gwenjs/core`, so `NODE_PATH` cannot hide the installed copy.
 * `restore` puts the previous `Module._resolveFilename` back and deletes the manifest.
 */
function installCoreManifest(manifest: Record<string, unknown>): void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gwen-vite-env-"));
  const manifestPath = path.join(dir, "@gwenjs", "core", "package.json");
  fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
  fs.writeFileSync(manifestPath, JSON.stringify({ name: "@gwenjs/core", ...manifest }));
  const previous = Module._resolveFilename;
  Module._resolveFilename = (request: string, ...rest: unknown[]): string => {
    if (request === "@gwenjs/core/package.json") return manifestPath;
    return previous.call(Module, request, ...rest);
  };
  restore = () => {
    Module._resolveFilename = previous;
    fs.rmSync(dir, { recursive: true, force: true });
  };
}

/**
 * `load` of `virtual:gwen/env` through the plugin container of a real dev server. The server root is
 * a folder of its own: the time of a server rooted in the temporary folder grows with what the
 * machine keeps there.
 */
async function loadEnvModule(): Promise<string> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "gwen-vite-env-root-"));
  try {
    const server = await createServer({
      configFile: false,
      root,
      logLevel: "silent",
      appType: "custom",
      plugins: [gwenVirtualPlugin(), withoutPrebundle()],
      server: { middlewareMode: true, hmr: false, watch: null },
    });
    try {
      const out = await server.environments.client.pluginContainer.load(ENV_ID);
      if (typeof out !== "string") throw new Error("virtual:gwen/env did not load");
      return out;
    } finally {
      await server.close();
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

describe("virtual:gwen/env — GWEN_VERSION", () => {
  it("reports 0.0.0 when the core version is not a string", async () => {
    installCoreManifest({ version: 7 });
    expect(await loadEnvModule()).toContain("export const GWEN_VERSION = '0.0.0'");
  });
});
