import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Plugin, ViteDevServer } from "vite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ViteErrorCodes } from "../src/errors.generated.js";
import { generateLayoutsModule, gwenLayoutPlugin } from "../src/plugins/layout.js";
import { createServer, withoutPrebundle } from "./isolated-server.js";

describe("generateLayoutsModule", () => {
  it("returns empty layouts object when no files given", () => {
    const code = generateLayoutsModule(new Map());
    expect(code).toContain("export const layouts = {}");
  });

  it("generates lazy imports for each layout", () => {
    const layoutMap = new Map([
      ["Level1", "/project/src/layouts/level-1.ts"],
      ["DungeonFloor1", "/project/src/layouts/dungeon-floor-1.ts"],
    ]);
    const code = generateLayoutsModule(layoutMap);

    expect(code).toContain("import('/project/src/layouts/level-1.ts')");
    expect(code).toContain("import('/project/src/layouts/dungeon-floor-1.ts')");
    expect(code).toContain("'Level1':");
    expect(code).toContain("'DungeonFloor1':");
    expect(code).toContain("export const layouts = {");
  });

  it("generates correct number of entries", () => {
    const layoutMap = new Map([
      ["A", "/a.ts"],
      ["B", "/b.ts"],
      ["C", "/c.ts"],
    ]);
    const code = generateLayoutsModule(layoutMap);
    const matches = code.match(/import\(/g);
    expect(matches).toHaveLength(3);
  });

  it("properly formats the layouts object", () => {
    const layoutMap = new Map([["TestLayout", "/path/to/test.ts"]]);
    const code = generateLayoutsModule(layoutMap);

    expect(code).toMatch(/\{\s*'TestLayout':/);
    expect(code).toMatch(/\}\s*;/);
  });
});

type Failure = { code: string; message: string; cause: unknown };
type Outcome<T> = { value: T } | Failure;

function isFailure(outcome: Outcome<unknown>): outcome is Failure {
  return "code" in outcome;
}

function thrown(caught: unknown): Failure {
  if (typeof caught === "object" && caught !== null) {
    const code = "code" in caught ? caught.code : undefined;
    const message = "message" in caught ? caught.message : undefined;
    if (typeof code === "string" && typeof message === "string") {
      const cause = "cause" in caught ? caught.cause : undefined;
      return { code, message, cause };
    }
  }
  if (caught instanceof Error) {
    return { code: "", message: caught.message, cause: caught.cause };
  }
  return { code: "", message: "thrown value was not an Error", cause: undefined };
}

async function outcomeOf<T>(run: () => Promise<T>): Promise<Outcome<T>> {
  try {
    return { value: await run() };
  } catch (caught) {
    return thrown(caught);
  }
}

describe("gwenLayoutPlugin", () => {
  let root = "";
  const servers: ViteDevServer[] = [];

  beforeEach(() => {
    // The plugin emits real paths: on macOS `$TMPDIR` goes through the `/var` -> `/private/var` symlink.
    root = realpathSync(mkdtempSync(join(tmpdir(), "gwen-layout-plugin-")));
  });

  afterEach(async () => {
    for (const server of servers) await server.close();
    servers.length = 0;
    rmSync(root, { recursive: true, force: true });
  });

  const AUTO = [{ name: "defineLayout", from: "@gwenjs/core/actor" }];

  function writeLayout(rel: string, source: string): string {
    const full = join(root, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, source);
    return full;
  }

  /** Runs `resolveId` and `load` of the plugin on a real dev server of `root`. */
  async function loadLayouts(plugin: Plugin): Promise<Outcome<unknown>> {
    const server = await createServer({
      configFile: false,
      root,
      logLevel: "silent",
      appType: "custom",
      optimizeDeps: { noDiscovery: true },
      plugins: [plugin, withoutPrebundle()],
      server: { middlewareMode: true, hmr: false, watch: null, fs: { strict: false } },
    });
    servers.push(server);
    const resolved = await server.pluginContainer.resolveId("virtual:gwen/layouts");
    expect(resolved?.id).toBe("\0virtual:gwen/layouts");
    if (resolved === null) return thrown(undefined);
    return outcomeOf(async () => {
      const value = await server.pluginContainer.load(resolved.id);
      return typeof value === "object" && value !== null ? value.code : value;
    });
  }

  it("load returns a lazy import for a bare and an aliased defineLayout under src/layouts", async () => {
    const aliased = writeLayout(
      "src/layouts/a.ts",
      'import { defineLayout as dl } from "@gwenjs/core/actor";\nexport const A = dl({});\n',
    );
    const bare = writeLayout("src/layouts/l.ts", "export const L = defineLayout({});\n");
    const plugin = gwenLayoutPlugin({
      layout: { include: ["src/layouts/**/*.ts"] },
      autoImports: AUTO,
    });
    const outcome = await loadLayouts(plugin);
    expect(isFailure(outcome) ? undefined : outcome.value).toBe(
      `export const layouts = {\n  'A': () => import('${aliased}'),\n  'L': () => import('${bare}'),\n};\n`,
    );
  });

  it("load finds no layout for a bare defineLayout when autoImports is not given", async () => {
    writeLayout("src/layouts/l.ts", "export const L = defineLayout({});\n");
    const plugin = gwenLayoutPlugin({ layout: { include: ["src/layouts/**/*.ts"] } });
    const outcome = await loadLayouts(plugin);
    expect(isFailure(outcome) ? undefined : outcome.value).toBe("export const layouts = {};\n");
  });

  it("load throws VITE:TRANSFORM_PARSE_FAILED for an unparsable layout file", async () => {
    writeLayout("src/layouts/bad.ts", "export const L = defineLayout(() => { const = ; });\n");
    const plugin = gwenLayoutPlugin({
      layout: { include: ["src/layouts/**/*.ts"] },
      autoImports: AUTO,
    });
    const outcome = await loadLayouts(plugin);
    expect(isFailure(outcome) ? outcome.code : undefined).toBe(
      ViteErrorCodes.TRANSFORM_PARSE_FAILED,
    );
  });
});
