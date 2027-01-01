/** `vite build` of a game says, once per package, that an installed package is not compiled. */

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createBuilder, type Plugin, type PluginOption } from "vite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { gwen } from "../src/index.js";
import * as parser from "../src/pipeline/parse.js";
import { build } from "./isolated-server.js";
import { removeTemps } from "./library-support.js";
import {
  capture,
  COMPONENTS,
  game,
  imports,
  installed,
  MANY,
  quietPackages,
  RAW,
  type Log,
} from "./not-compiled-support.js";

const BUILDS = { timeout: 120_000 };

declare global {
  /** What the `vite.config` file of a test game lists as its plugins. */
  var __notCompiledPlugins: (() => PluginOption[]) | undefined;
}

afterEach(removeTemps);
afterEach(() => {
  vi.restoreAllMocks();
  globalThis.__notCompiledPlugins = undefined;
});

async function buildGame(root: string): Promise<Log> {
  const log = capture();
  await build({
    configFile: false,
    root,
    mode: "production",
    customLogger: log.customLogger,
    plugins: [gwen()],
    build: { write: false, rollupOptions: { input: join(root, "src/main.ts") } },
  });
  return log;
}

describe("a package that is not compiled, at build", () => {
  it("an old kit gets one full line", BUILDS, async () => {
    const root = game({
      "src/main.ts": imports(["raw-kit"]),
      ...installed("raw-kit", RAW),
    });

    const log = await buildGame(root);

    expect(log.said()).toHaveLength(1);
    const [line = ""] = log.said();
    for (const part of [
      `The package "raw-kit" is not compiled`,
      "a name in messages",
      "the actors an actor needs",
      "a composable after `await`",
      "Its author fixes it with `gwenLibrary()`",
      "update the package, or tell them",
      "https://gwenjs.github.io/gwen/kit/publish-a-kit",
    ]) {
      expect(line).toContain(part);
    }
  });

  it("300 systems get one line", BUILDS, async () => {
    const root = game({
      "src/main.ts": imports(["raw-kit"]),
      ...installed("raw-kit", MANY),
    });

    const log = await buildGame(root);

    expect(log.packages()).toEqual(["raw-kit"]);
  });

  it("two raw packages get two lines", BUILDS, async () => {
    const store = "node_modules/.pnpm/@drops+raw@1.0.0/node_modules/@drops/raw";
    const unnamed = `import { onEnter } from "@gwenjs/core/scene";
import { spawnAll } from "./help.js";
export function setup() {
  onEnter(async () => {
    await Promise.resolve();
    spawnAll();
  });
}
`;
    const root = game(
      {
        "src/main.ts": imports(["@drops/raw", "anonymous-kit"]),
        ...installed("@drops/raw", RAW, store),
        ...installed("anonymous-kit", {
          "index.js": unnamed,
          "help.js": "export const spawnAll = () => {};\n",
        }),
      },
      { "node_modules/@drops/raw": store },
    );

    const log = await buildGame(root);

    expect(log.packages()).toEqual(["@drops/raw", "anonymous-kit"]);
  });

  it("buildApp says one line per build", BUILDS, async () => {
    const root = game({
      "src/main.ts": imports(["raw-kit"]),
      "src/server.ts": imports(["raw-kit"]),
      ...installed("raw-kit", RAW),
    });
    const config = join(root, "vite.config.mjs");
    writeFileSync(
      config,
      `export default {
  plugins: globalThis.__notCompiledPlugins(),
  ssr: { noExternal: ["raw-kit"] },
  environments: {
    client: { build: { write: false, rollupOptions: { input: "src/main.ts" } } },
    ssr: { build: { write: false, rollupOptions: { input: "src/server.ts" } } },
  },
};
`,
    );
    /** The environments that read the raw kit. */
    const read: string[] = [];
    const seen: Plugin = {
      name: "test:seen",
      sharedDuringBuild: true,
      transform(_code, id) {
        if (id.endsWith("raw-kit/index.js")) read.push(this.environment.name);
      },
    };
    globalThis.__notCompiledPlugins = () => [gwen(), seen];
    const log = capture();
    const buildApp = async (): Promise<void> => {
      const builder = await createBuilder({
        root,
        configFile: config,
        mode: "production",
        customLogger: log.customLogger,
      });
      await builder.buildApp();
    };

    await buildApp();
    expect(read.splice(0).sort()).toEqual(["client", "ssr"]);
    expect(log.packages()).toEqual(["raw-kit"]);

    await buildApp();
    expect(log.packages()).toEqual(["raw-kit", "raw-kit"]);
  });

  it("a build names only the raw control", BUILDS, async () => {
    const quiet = await quietPackages();
    const root = game(
      {
        "src/main.ts": imports([...quiet.names, "raw-control"]),
        ...quiet.files,
        ...installed("raw-control", RAW),
      },
      quiet.links,
    );
    const parsed = vi.spyOn(parser, "parseModule");

    const log = await buildGame(root);

    expect(log.packages()).toEqual(["raw-control"]);
    // `notCompiled` parses as `built.js`.
    const checked = parsed.mock.calls.flatMap(([id, code]) => (id === "built.js" ? [code] : []));
    expect(checked.length).toBeGreaterThan(0);
    expect(checked).not.toContain(COMPONENTS);
  });

  it("the linked page explains the line in EN and FR", () => {
    const pages = [
      ["docs/kit/publish-a-kit.md", "**You make a game.**", "**You make a kit.**"],
      ["docs/fr/kit/publish-a-kit.md", "**Vous faites un jeu.**", "**Vous faites un kit.**"],
    ] as const;
    for (const [page, player, author] of pages) {
      const text = readFileSync(new URL(`../../../${page}`, import.meta.url), "utf8");
      const section =
        text.split(/^## /m).find((part) => part.includes("VITE:PACKAGE_NOT_COMPILED")) ?? "";
      expect(section, page).toContain("{#not-compiled}");
      expect(section, page).toContain(player);
      expect(section, page).toContain(author);
      expect(section, page).toContain("gwenLibrary()");
    }
  });
});
