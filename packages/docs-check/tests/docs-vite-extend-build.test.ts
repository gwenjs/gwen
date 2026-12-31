/**
 * The `~assets` alias of the engine pages, of the vite-config pages and of the `extendViteConfig`
 * JSDoc, in a real build of a small game with `gwen()`. A file two folders deep imports it: Vite
 * reads a relative alias from the file that imports.
 */

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { build } from "vite";
import { describe, expect, it, vi } from "vitest";
import { gwen } from "@gwenjs/vite";
import { extractFences } from "../src/fences.js";
import {
  configFences,
  EN_PAGE,
  FR_PAGE,
  sectionOf,
  textOf,
  type EnginePage,
} from "./docs-vite-extend-section.js";

/**
 * jiti loads `gwen.config.ts` and resolves its imports through each package.json `exports`, which
 * point to `dist`. No build runs before this suite in CI, so name the sources. jiti reads
 * `JITI_ALIAS` when it loads, which is why this runs before the imports.
 */
vi.hoisted(() => {
  const source = (path: string): string => new URL(path, import.meta.url).pathname;
  process.env["JITI_ALIAS"] = JSON.stringify({
    "@gwenjs/app": source("../../app/src/index.ts"),
    "@gwenjs/kit/module": source("../../kit/src/module/index.ts"),
    "@gwenjs/kit": source("../../kit/src/index.ts"),
    "@gwenjs/schema": source("../../schema/src/index.ts"),
  });
});

const TIMEOUT = 120_000;
const MARK = "gwen-docs-asset-mark";
const BUILT = "the mark is in the output";

/** A game of one scene that reads `~assets/mark` from `src/lib/deep`. */
const GAME: Readonly<Record<string, string>> = {
  "package.json": `{ "name": "game", "type": "module" }`,
  "index.html": `<!doctype html><html><body><script type="module" src="/@gwenjs/gwen-entry"></script></body></html>`,
  "src/assets/mark.ts": `export const mark = "${MARK}";\n`,
  "src/lib/deep/a.ts": `import { mark } from "~assets/mark";\nexport const note = mark;\n`,
  "src/scenes/main.ts": `import { defineScene, onEnter } from "@gwenjs/core/scene";\nimport { note } from "../lib/deep/a";\nexport const Main = defineScene("main", () => {\n  onEnter(() => {\n    console.log(note);\n  });\n});\n`,
};

/** Builds the game with `files` in memory: `BUILT`, or why the mark is not in the output. */
async function buildGame(files: Readonly<Record<string, string>>): Promise<string> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "gwen-docs-vite-extend-")));
  try {
    for (const [file, text] of Object.entries({ ...GAME, ...files })) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), text);
    }
    const result = await build({
      root,
      configFile: false,
      logLevel: "silent",
      plugins: gwen({ root }),
      build: { write: false, minify: false, rolldownOptions: { external: [/^@gwenjs\//] } },
    });
    const outputs = Array.isArray(result) ? result : [result];
    const marked = outputs
      .flatMap((each) => ("output" in each ? each.output : []))
      .some((file) => file.type === "chunk" && file.code.includes(MARK));
    return marked ? BUILT : "the build has no mark";
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** Builds the game whose one module is `source`. */
function buildGameWithModule(source: string): Promise<string> {
  return buildGame({
    "gwen.config.ts": `import { defineConfig } from "@gwenjs/app";\nimport assets from "./assets-module";\nexport default defineConfig({ modules: [assets()] });\n`,
    "assets-module.ts": source,
  });
}

/** Builds the game with the module example of a vite-config page, whole. */
async function expectModuleExampleBuilds(file: string, heading: string): Promise<void> {
  const example = extractFences(sectionOf({ file, heading }), file)[0]?.code ?? "";
  expect(example).toContain("gwen.extendViteConfig(");
  // The page leaves the plugin it adds to its reader.
  const plugin = `function myVitePlugin() {\n  return { name: "my-vite-plugin" };\n}`;
  expect(await buildGameWithModule(`${example}\n${plugin}\n`)).toBe(BUILT);
}

async function expectEveryConfigBuilds(page: EnginePage): Promise<void> {
  const fences = configFences(page);
  expect(fences.length).toBeGreaterThanOrEqual(2);
  const outcomes: string[] = [];
  for (const fence of fences) {
    outcomes.push(await buildGame({ "gwen.config.ts": `${fence.code}\n` }));
  }
  expect(outcomes).toEqual(fences.map(() => BUILT));
}

/** The `@example` of the JSDoc of `GwenKit.extendViteConfig`, without the comment stars. */
function jsdocExample(): string {
  const source = textOf("packages/schema/src/module.ts");
  const method = source.indexOf("extendViteConfig(extender:");
  const comment = source.slice(source.lastIndexOf("/**", method), method);
  const example = comment.split("@example")[1]?.split("*/")[0] ?? "";
  return example.replace(/^[ \t]*\* ?/gm, "").trim();
}

describe("the asset alias of the Vite examples", () => {
  it(
    "each Extending Vite config of the EN engine page builds its asset alias",
    { timeout: TIMEOUT },
    async () => {
      await expectEveryConfigBuilds(EN_PAGE);
    },
  );

  it(
    "each Extending Vite config of the FR engine page builds its asset alias",
    { timeout: TIMEOUT },
    async () => {
      await expectEveryConfigBuilds(FR_PAGE);
    },
  );

  it(
    "the extendViteConfig example of the schema JSDoc builds its asset alias",
    { timeout: TIMEOUT },
    async () => {
      const example = jsdocExample();
      expect(example).toContain("gwen.extendViteConfig(");
      const outcome = await buildGameWithModule(
        `import { defineGwenModule } from "@gwenjs/kit/module";\nexport default defineGwenModule({\n  meta: { name: "@fix/assets" },\n  setup(_options, gwen) {\n    ${example}\n  },\n});\n`,
      );
      expect(outcome).toBe(BUILT);
    },
  );

  it(
    "the From a Module example of the EN vite-config page builds its asset alias",
    { timeout: TIMEOUT },
    async () => {
      await expectModuleExampleBuilds("docs/advanced/vite-config.md", "## From a Module");
    },
  );

  it(
    "the From a Module example of the FR vite-config page builds its asset alias",
    { timeout: TIMEOUT },
    async () => {
      await expectModuleExampleBuilds("docs/fr/advanced/vite-config.md", "## Depuis un module");
    },
  );
});
