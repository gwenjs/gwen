/**
 * The example fences of docs/kit/source-transforms.md run on the real pipeline of `gwen()`.
 * Both cases came from the vite kit-transform suite: they need the docs fence reader, so they
 * live here and reach vite only through its public entry.
 */

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer, resolveConfig } from "vite";
import type { ConfigEnv, Plugin, UserConfig, ViteDevServer } from "vite";
import { describe, expect, it, vi } from "vitest";
import { gwen } from "@gwenjs/vite";
import { extractFences } from "../src/fences.js";

/**
 * The example module is loaded by jiti from the fixture root, and jiti resolves `@gwenjs/kit/module`
 * and what it imports through each package.json `exports`, which point to `dist`. No build runs
 * before this suite in CI, so name the sources. jiti reads `JITI_ALIAS` when it loads, which is
 * why this runs before the imports.
 */
vi.hoisted(() => {
  const source = (path: string): string => new URL(path, import.meta.url).pathname;
  process.env["JITI_ALIAS"] = JSON.stringify({
    "@gwenjs/kit/module": source("../../kit/src/module/index.ts"),
    "@gwenjs/schema": source("../../schema/src/index.ts"),
  });
});

const serveEnv: ConfigEnv = { command: "serve", mode: "development" };

function writeConfig(root: string, modules: readonly string[]): void {
  const list = modules.map((name) => JSON.stringify(name)).join(", ");
  writeFileSync(join(root, "gwen.config.ts"), `export default { modules: [${list}] };\n`);
}

/** Temp project under this package so jiti resolves `@gwenjs/kit`. */
async function withFixtureRoot(run: (root: string) => Promise<void>): Promise<void> {
  const root = realpathSync(
    mkdtempSync(join(dirname(fileURLToPath(import.meta.url)), "tmp-kit-fixture-")),
  );
  mkdirSync(join(root, "src"));
  try {
    await run(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const docsPage = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../../docs/kit/source-transforms.md",
);

/** The example fences and the sample source of the EN source transforms page. */
function pageExample(): { tint: string; module: string; sample: string } {
  const markdown = existsSync(docsPage) ? readFileSync(docsPage, "utf8") : "";
  const fences = extractFences(markdown, docsPage);
  const checks = fences.filter((fence) => fence.tag === "check");
  const samples = fences.filter(
    (fence) => fence.tag === null && fence.code.includes('from "@example/tint"'),
  );
  expect(checks).toHaveLength(2);
  expect(samples).toHaveLength(1);
  return {
    tint: checks[0]?.code ?? "",
    module: checks[1]?.code ?? "",
    sample: samples[0]?.code ?? "",
  };
}

function writePageFixtures(root: string, example: { tint: string; module: string }): void {
  const dir = join(root, "src", "modules", "tint");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "tint.ts"), `${example.tint}\n`);
  writeFileSync(join(dir, "module.ts"), `${example.module}\n`);
  writeFileSync(
    join(dir, "index.ts"),
    'import "./tint.js";\nexport { default } from "./module.js";\n',
  );
  const pkg = join(root, "node_modules", "@example", "tint");
  mkdirSync(pkg, { recursive: true });
  writeFileSync(join(pkg, "tint.ts"), `${example.tint}\n`);
  writeFileSync(
    join(pkg, "package.json"),
    JSON.stringify({ type: "module", exports: { ".": "./tint.ts" } }),
  );
}

async function loadProject(root: string): Promise<Plugin> {
  const plugins = gwen();
  let main: Plugin | undefined;
  let pipeline: Plugin | undefined;
  for (const plugin of plugins) {
    if (plugin.name === "gwen") main = plugin;
    if (plugin.name === "gwen:transform-pipeline") pipeline = plugin;
  }
  if (main === undefined || pipeline === undefined) throw new Error("missing gwen plugins");
  const hook: unknown = main.config;
  if (typeof hook !== "function") throw new Error("config hook missing");
  await Reflect.apply(hook, undefined, [{ root } satisfies UserConfig, serveEnv]).then(
    () => undefined,
    () => undefined,
  );
  return pipeline;
}

/**
 * A test server does not test Vite's dependency optimizer, and a cold pre-bundle is the only
 * load-sensitive step of `createServer` and `close()`. `gwen()` adds its entries to
 * `optimizeDeps.include` in its own `config` hook, so only a plugin that runs after the merge
 * can empty them. Put it last.
 */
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

async function openServer(root: string, plugins: Plugin[]): Promise<ViteDevServer> {
  return createServer({
    configFile: false,
    root,
    logLevel: "silent",
    appType: "custom",
    // A pending optimized-dependency request makes server.close() wait forever (a hang, not a slow run).
    optimizeDeps: { noDiscovery: true },
    plugins: [...plugins, withoutPrebundle()],
    // No watcher: the gwen plugin restarts on a gwen.config.ts event, at a time that depends on the load.
    server: {
      host: "127.0.0.1",
      middlewareMode: true,
      hmr: false,
      watch: null,
      fs: { strict: false },
    },
    // Its own cache folder: servers rooted in the same fixture would delete each other's `deps`.
    cacheDir: join(root, ".vite"),
  });
}

describe("kit source transforms, documented example", () => {
  it("the config hook runs through resolveConfig", async () => {
    await withFixtureRoot(async (root) => {
      writeConfig(root, []);
      const main = gwen().find((plugin) => plugin.name === "gwen");
      expect(main, "the gwen main plugin").toBeDefined();
      if (main === undefined) return;
      const config = await resolveConfig(
        {
          configFile: false,
          root,
          logLevel: "silent",
          plugins: [main],
          server: { host: "127.0.0.1" },
        },
        "serve",
      );
      expect(config.optimizeDeps.include).toContain("@gwenjs/core/hmr");
    });
  });

  it("the documented example inlines aliased, namespaced and barrel imports and keeps shadowed and dynamic calls", async () => {
    const example = pageExample();
    await withFixtureRoot(async (root) => {
      writePageFixtures(root, example);
      writeFileSync(
        join(root, "src", "barrel.js"),
        'export { defineTint } from "@example/tint";\n',
      );
      writeConfig(root, []);
      writeFileSync(join(root, "src", "game.ts"), `${example.sample}\n`);
      const pipeline = await loadProject(root);
      let server: ViteDevServer | undefined;
      try {
        server = await openServer(root, [pipeline]);
        const result = await server.transformRequest("/src/game.ts");
        expect(result?.code).toContain("aliased = 16711680");
        expect(result?.code).toContain("namespaced = 65280");
        expect(result?.code).toContain("barreled = 255");
        expect(result?.code).not.toContain("paint(");
        expect(result?.code).not.toContain("tint.defineTint(");
        expect(result?.code).not.toContain('defineTint("blue")');
        expect(result?.code).toContain('return defineTint("red")');
        expect(result?.code).toContain("return defineTint(color)");
      } finally {
        await server?.close();
      }
    });
  });

  it("a test server leaves a fixture package from node_modules out of the dependency optimizer", async () => {
    const example = pageExample();
    await withFixtureRoot(async (root) => {
      writePageFixtures(root, example);
      writeConfig(root, []);
      writeFileSync(
        join(root, "src", "game.ts"),
        'import { defineTint } from "@example/tint";\nexport const red = defineTint("red");\n',
      );
      const pipeline = await loadProject(root);
      let server: ViteDevServer | undefined;
      try {
        server = await openServer(root, [pipeline]);
        const result = await server.transformRequest("/src/game.ts");
        expect(result?.code).toContain("red = 16711680");
        expect(result?.code).not.toContain("/.vite/deps/");
      } finally {
        await server?.close();
      }
    });
  });
});
