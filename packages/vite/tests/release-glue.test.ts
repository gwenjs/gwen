/**
 * The WASM glue a game gets. A production build gives the generated entry a smaller copy of the
 * file. The dev server, a development build and an import of the game read the file on disk.
 */

import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseSync } from "oxc-parser";
import { walk } from "oxc-walker";
import type { Plugin, ViteDevServer } from "vite";
import { describe, expect, it } from "vitest";
import { gwen } from "../src/index.js";
import { build, createServer } from "./isolated-server.js";

const fixtureRoot = fileURLToPath(new URL("./fixtures/app-light/", import.meta.url));
const wasmRoot = fileURLToPath(new URL("../../core/wasm/", import.meta.url));
const FACTORY = "@gwenjs/core/wasm/light/factory";
/** A string of the loader `init` of wasm-bindgen. A minifier renames the function, not this. */
const LOADER = "createGlue().init()";
const TIMEOUT = 120_000;

interface Glue {
  /** Every `rawExports` list of the code, in order of size. */
  readonly rawExports: string[][];
  /** Whether the code holds the loader. */
  readonly loader: boolean;
}

type Visited = Parameters<NonNullable<Parameters<typeof walk>[1]["enter"]>>[0];
type Value = Extract<Visited, { type: "Property" }>["value"];

/** The text of a string literal or of a template with no value in it. */
function textOf(node: { readonly type: string } | null | undefined): string {
  if (node === null || node === undefined) return "<not a string>";
  if ("value" in node && typeof node.value === "string") return node.value;
  if (node.type !== "TemplateLiteral" || !("quasis" in node)) return "<not a string>";
  const [first] = Array.isArray(node.quasis) ? node.quasis : [];
  return String(first?.value.raw);
}

/** A list as written: `["a", "b"]`, or `"a.b".split(".")` as the minifier writes a long one. */
function listOf(value: Value): string[] {
  if (value.type === "ArrayExpression") return value.elements.map(textOf);
  if (value.type !== "CallExpression") return ["<not a list>"];
  const { callee } = value;
  if (callee.type !== "MemberExpression") return ["<not a list>"];
  return textOf(callee.object).split(textOf(value.arguments[0]));
}

/** What the modules hold of the glue. Each one is parsed by itself. */
function glueOf(...modules: readonly string[]): Glue {
  const rawExports: string[][] = [];
  for (const code of modules) {
    walk(parseSync("out.js", code).program, {
      enter(node) {
        if (node.type !== "Property") return;
        const key = node.key.type === "Literal" ? node.key.value : undefined;
        const name = node.key.type === "Identifier" ? node.key.name : key;
        if (name === "rawExports") rawExports.push(listOf(node.value));
      },
    });
  }
  rawExports.sort((a, b) => a.length - b.length);
  return { rawExports, loader: modules.some((code) => code.includes(LOADER)) };
}

/** The glue of a variant as it is on disk. */
function onDisk(variant: "light" | "light-dev"): Glue {
  return glueOf(readFileSync(join(wasmRoot, variant, "gwen_core_factory.js"), "utf8"));
}

/** The code of every chunk of a build of `app-light`. */
async function built(
  mode: "production" | "development",
  plugins: readonly Plugin[] = [],
  input?: readonly string[],
): Promise<string[]> {
  const result = await build({
    root: fixtureRoot,
    configFile: false,
    logLevel: "silent",
    mode,
    plugins: [...gwen({ root: fixtureRoot }), ...plugins],
    build: {
      write: false,
      ...(input === undefined ? {} : { rolldownOptions: { input: [...input] } }),
    },
  });
  return (Array.isArray(result) ? result : [result])
    .flatMap((group) => ("output" in group ? group.output : []))
    .flatMap((item) => (item.type === "chunk" ? [item.code] : []));
}

/** The glue the dev server serves to the generated entry. */
async function served(): Promise<Glue> {
  let server: ViteDevServer | undefined;
  try {
    server = await createServer({
      configFile: false,
      root: fixtureRoot,
      plugins: gwen({ root: fixtureRoot }),
      optimizeDeps: { holdUntilCrawlEnd: false },
      server: { middlewareMode: true, hmr: false },
      logLevel: "silent",
    });
    const entry = (await server.transformRequest("/@gwenjs/gwen-entry"))?.code ?? "";
    const marker = 'import * as __gwenGlue from "';
    const start = entry.indexOf(marker) + marker.length;
    const url = entry.slice(start, entry.indexOf('"', start));
    return glueOf((await server.transformRequest(url))?.code ?? "");
  } finally {
    await server?.close();
  }
}

/** A page of the game beside its own, which imports the glue by itself. */
const OWN = "virtual:test/own-import";
const ownImport: Plugin = {
  name: "test:own-import",
  resolveId: (id) => (id === OWN ? `\0${OWN}` : null),
  load: (id) =>
    id === `\0${OWN}`
      ? `import * as glue from ${JSON.stringify(FACTORY)};\nglobalThis.__glue = glue;\n`
      : null,
};

/** Gives the light factory from `file`. Listed after `gwen()`, so `gwen` resolves through it. */
function factoryAt(file: string): Plugin {
  return {
    name: "test:factory-at",
    enforce: "pre",
    resolveId: (id) => (id === FACTORY ? file : null),
  };
}

describe("release glue", () => {
  it(
    "a production build empties rawExports and leaves init out of the entry glue",
    async () => {
      expect(glueOf(...(await built("production")))).toEqual({ rawExports: [[]], loader: false });
    },
    TIMEOUT,
  );

  it(
    "dev, development mode and a direct factory import get the disk file, unlike a release",
    async () => {
      const release = glueOf(...(await built("production")));
      const dev = await served();
      const development = glueOf(...(await built("development")));
      const input = [join(fixtureRoot, "index.html"), OWN];
      const direct = glueOf(...(await built("production", [ownImport], input)));

      const light = onDisk("light");
      const checked = onDisk("light-dev");
      expect({ release, dev, development, direct }).toEqual({
        release: { rawExports: [[]], loader: false },
        dev: checked,
        development: checked,
        // The entry gets the small copy, the import of the game the file.
        direct: { rawExports: [[], ...light.rawExports], loader: true },
      });
    },
    TIMEOUT,
  );

  it(
    "a glue name the binary lacks keeps the list, and init is still left out",
    async () => {
      const folder = mkdtempSync(join(tmpdir(), "gwen-release-glue-"));
      try {
        const glue = join(folder, "gwen_core_factory.js");
        const source = readFileSync(join(wasmRoot, "light/gwen_core_factory.js"), "utf8");
        const listed = '"rawExports":[';
        writeFileSync(glue, source.replace(listed, `${listed}"gwen_test_absent",`));
        copyFileSync(join(wasmRoot, "light/gwen_core_bg.wasm"), join(folder, "gwen_core_bg.wasm"));

        const chunks = await built("production", [factoryAt(glue)]);

        const names = onDisk("light").rawExports[0] ?? [];
        expect(glueOf(...chunks)).toEqual({
          rawExports: [["gwen_test_absent", ...names]],
          loader: false,
        });
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    },
    TIMEOUT,
  );
});
