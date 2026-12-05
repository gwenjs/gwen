/**
 * A real `server.restart()` reuses the same `gwen()` instances.
 * The entry must show the config that is on disk after the restart.
 */

import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PluginOption, ViteDevServer } from "vite";
import { describe, expect, it } from "vitest";
import { gwen } from "../src/index.js";
import { createServer, withoutPrebundle } from "./isolated-server.js";

const ENTRY_ID = "\0/@gwenjs/gwen-entry";

async function withRoots(run: (left: string, right: string) => Promise<void>): Promise<void> {
  const left = realpathSync(mkdtempSync(join(tmpdir(), "gwen-hmr-restart-")));
  let right: string | undefined;
  try {
    right = realpathSync(mkdtempSync(join(tmpdir(), "gwen-hmr-restart-")));
    mkdirSync(join(left, "src"));
    mkdirSync(join(right, "src"));
    await run(left, right);
  } finally {
    rmSync(left, { recursive: true, force: true });
    if (right !== undefined) rmSync(right, { recursive: true, force: true });
  }
}

function writeConfig(root: string, maxEntities: number): void {
  writeFileSync(
    join(root, "gwen.config.ts"),
    `export default { engine: { maxEntities: ${maxEntities} } };\n`,
  );
}

function writeShared(root: string, max: number): void {
  writeFileSync(join(root, "shared.ts"), `export const max = ${max};\n`);
  writeFileSync(
    join(root, "gwen.config.ts"),
    'import { max } from "./shared.ts";\nexport default { engine: { maxEntities: max } };\n',
  );
}

async function openServer(root: string, plugins: PluginOption[] = gwen()): Promise<ViteDevServer> {
  return createServer({
    configFile: false,
    root,
    logLevel: "silent",
    appType: "custom",
    optimizeDeps: { noDiscovery: true },
    plugins: [...plugins, withoutPrebundle()],
    // No watcher: the gwen plugin restarts on a gwen.config.ts event, at a time that depends on the load.
    server: { middlewareMode: true, hmr: false, watch: null, fs: { strict: false } },
  });
}

function textOf(result: unknown): string {
  if (typeof result === "string") return result;
  if (typeof result !== "object" || result === null) return "";
  const code = Reflect.get(result, "code");
  return typeof code === "string" ? code : "";
}

async function entrySource(server: ViteDevServer | undefined): Promise<string> {
  if (server === undefined) return "";
  return textOf(await server.pluginContainer.load(ENTRY_ID));
}

function expectNoPrebundle(server: ViteDevServer): void {
  expect(existsSync(join(server.config.cacheDir, "deps"))).toBe(false);
  const optimizer = server.environments.client.depsOptimizer;
  expect(Object.keys(optimizer?.metadata.optimized ?? {})).toEqual([]);
}

describe("a real server.restart() on the same plugin instances", () => {
  it("a restart test server has no file watcher, so only the test restarts it", async () => {
    await withRoots(async (left) => {
      writeConfig(left, 1000);
      let server: ViteDevServer | undefined;
      try {
        server = await openServer(left);
        expect(server.config.server.watch).toBeNull();
      } finally {
        await server?.close();
      }
    });
  });

  it("a restart test server runs no dependency pre-bundling", async () => {
    await withRoots(async (left) => {
      writeConfig(left, 1000);
      let server: ViteDevServer | undefined;
      try {
        server = await openServer(left);
        expectNoPrebundle(server);
        await server.restart();
        expectNoPrebundle(server);
      } finally {
        await server?.close();
      }
    });
  });

  it("reads gwen.config.ts again", async () => {
    await withRoots(async (left, right) => {
      writeConfig(left, 1000);
      writeConfig(right, 1000);
      let leftServer: ViteDevServer | undefined;
      let rightServer: ViteDevServer | undefined;
      try {
        leftServer = await openServer(left);
        rightServer = await openServer(right);
        expect(await entrySource(leftServer)).toContain('"maxEntities":1000');
        expect(await entrySource(rightServer)).toContain('"maxEntities":1000');
        writeConfig(left, 2000);
        writeConfig(right, 3000);
        await leftServer.restart();
        await rightServer.restart();
        expect(await entrySource(leftServer)).toContain('"maxEntities":2000');
        expect(await entrySource(rightServer)).toContain('"maxEntities":3000');
      } finally {
        await leftServer?.close();
        await rightServer?.close();
      }
    });
  });

  it("reads a module imported by gwen.config.ts again", async () => {
    await withRoots(async (left, right) => {
      writeShared(left, 1000);
      writeShared(right, 1500);
      let leftServer: ViteDevServer | undefined;
      let rightServer: ViteDevServer | undefined;
      try {
        leftServer = await openServer(left);
        rightServer = await openServer(right);
        expect(await entrySource(leftServer)).toContain('"maxEntities":1000');
        expect(await entrySource(rightServer)).toContain('"maxEntities":1500');
        writeShared(left, 2000);
        writeShared(right, 2500);
        await leftServer.restart();
        await rightServer.restart();
        expect(await entrySource(leftServer)).toContain('"maxEntities":2000');
        expect(await entrySource(rightServer)).toContain('"maxEntities":2500');
        // The second restart is another new jiti in the same process.
        writeShared(left, 3000);
        writeShared(right, 3500);
        await leftServer.restart();
        await rightServer.restart();
        expect(await entrySource(leftServer)).toContain('"maxEntities":3000');
        expect(await entrySource(rightServer)).toContain('"maxEntities":3500');
      } finally {
        await leftServer?.close();
        await rightServer?.close();
      }
    });
  });

  it("a rejected first load re-reads the config on the next attempt", async () => {
    await withRoots(async (left, right) => {
      writeConfig(left, 0);
      writeConfig(right, 0);
      const leftPlugins = gwen();
      const rightPlugins = gwen();
      let leftServer: ViteDevServer | undefined;
      let rightServer: ViteDevServer | undefined;
      try {
        const leftFirst = await openServer(left, leftPlugins).then(
          (server) => server,
          () => undefined,
        );
        const rightFirst = await openServer(right, rightPlugins).then(
          (server) => server,
          () => undefined,
        );
        await leftFirst?.close();
        await rightFirst?.close();
        expect(leftFirst).toBeUndefined();
        expect(rightFirst).toBeUndefined();
        writeConfig(left, 2000);
        writeConfig(right, 3000);
        leftServer = await openServer(left, leftPlugins).then(
          (server) => server,
          () => undefined,
        );
        rightServer = await openServer(right, rightPlugins).then(
          (server) => server,
          () => undefined,
        );
        expect(leftServer).toBeDefined();
        expect(rightServer).toBeDefined();
        expect(await entrySource(leftServer)).toContain('"maxEntities":2000');
        expect(await entrySource(rightServer)).toContain('"maxEntities":3000');
      } finally {
        await leftServer?.close();
        await rightServer?.close();
      }
    });
  });
});
