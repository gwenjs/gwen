/**
 * @file The note of a dropped file stays with its own server and environment (#2310): two real dev
 * servers of one game, the public `gwen()`, real files. Needs `pnpm build:ts`.
 */
import { rmSync } from "node:fs";
import path from "node:path";
import { gwen } from "@gwenjs/vite";
import { createServer, type HotPayload, type Plugin, type ViteDevServer } from "vite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { game, roots, version, write } from "./early-save-game.js";

const [LEVEL, OLD] = ["src/level.ts", "src/old.ts"];
const ENVIRONMENTS = ["client", "ssr"] as const;

/** The level takes its own update, so a save of it is no reload. */
const level = (value: string): string =>
  `${version(value)}if (import.meta.hot) import.meta.hot.accept();\n`;

const NO_PREBUNDLE: Plugin = {
  name: "test:no-prebundle",
  configResolved(config) {
    config.optimizeDeps.include = [];
    for (const environment of Object.values(config.environments)) {
      environment.optimizeDeps.include = [];
    }
  },
};

const servers: ViteDevServer[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) await server.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** A server of `root`. `told` gets what each environment handled and what it sent. */
async function serve(root: string, name: string, told: string[]): Promise<ViteDevServer> {
  const spy: Plugin = {
    name: "test:told",
    configureServer(server) {
      for (const environment of ENVIRONMENTS) {
        const hot = server.environments[environment].hot;
        const send = hot.send.bind(hot);
        hot.send = (payload: HotPayload) => {
          if (payload.type === "update" || payload.type === "full-reload") {
            told.push(`${environment} ${payload.type}`);
          }
          send(payload);
        };
      }
    },
    hotUpdate({ type, file }) {
      const shown = path.relative(root, file).split(path.sep).join("/");
      // Not what the servers write themselves: `.gwen` and the dependency cache.
      if (shown.startsWith("src/")) told.push(`${this.environment.name} ${type} ${shown}`);
    },
  };
  const server = await createServer({
    root,
    configFile: false,
    logLevel: "silent",
    cacheDir: path.join(root, `.vite-${name}`),
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, ws: false, watch: { useFsEvents: false, usePolling: false } },
    plugins: [gwen({ root }), spy, NO_PREBUNDLE],
  });
  servers.push(server);
  return server;
}

/** Both environments of `server` read `file`, as a page and a server render would. */
async function load(server: ViteDevServer, ...files: string[]): Promise<void> {
  for (const environment of ENVIRONMENTS) {
    for (const file of files) await server.environments[environment].transformRequest(`/${file}`);
  }
}

const soon = (told: readonly string[], ...expected: string[]): Promise<void> =>
  vi.waitFor(() => expect(told).toEqual(expect.arrayContaining(expected)), { timeout: 10_000 });

describe("the note of a dropped file", () => {
  it("notes stay with their server and environment", async () => {
    const root = game([OLD]);
    write(root, LEVEL, `import "./old";\n${level("v1")}`);
    const first: string[] = [];
    const second: string[] = [];
    const dropping = await serve(root, "first", first);
    const alone = await serve(root, "second", second);
    await load(dropping, LEVEL, OLD);
    await alone.environments.client.transformRequest(`/${OLD}`);

    // Both environments of the first server drop `old.ts`.
    write(root, LEVEL, level("v2"));
    await soon(
      first,
      `client update ${LEVEL}`,
      `ssr update ${LEVEL}`,
      "client update",
      "ssr update",
    );
    await load(dropping, LEVEL);
    rmSync(path.join(root, OLD));
    await soon(first, "ssr full-reload");
    await soon(second, "client full-reload");
    // A later save: by then the delete is handled in the client too.
    const seen = first.length;
    write(root, LEVEL, level("v3"));
    await vi.waitFor(() => expect(first.slice(seen)).toContain("client update"));

    expect(first).toContain(`client delete ${OLD}`);
    expect(first.filter((each) => each.endsWith("full-reload"))).toEqual(["ssr full-reload"]);
  });
});
