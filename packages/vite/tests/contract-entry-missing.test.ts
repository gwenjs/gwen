/**
 * A `#gwen/<entry>` import that is neither of core nor linked. Each case builds or serves a temp
 * project of its own, with the fixture packages of `contract-entry` in its `node_modules`.
 * The child `vitest run` loads `@gwenjs/vite` from `dist/`: build this package first.
 */

import { execFile } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify, stripVTControlCharacters } from "node:util";
import { createBuilder, type Plugin } from "vite";
import { afterEach, describe, expect, it } from "vitest";
import { ViteErrorCodes } from "../src/errors.generated.js";
import { gwen } from "../src/index.js";
import { gwenFeaturesPlugin } from "../src/plugins/features.js";
import { build, createServer, withoutPrebundle } from "./isolated-server.js";

const fixture = fileURLToPath(new URL("./fixtures/contract-entry/", import.meta.url));
const vitePackage = fileURLToPath(new URL("../", import.meta.url));
const tools = fileURLToPath(new URL("../node_modules/", import.meta.url));

const run = promisify(execFile);

const KIT = "contract-entry-kit";
const HTML = "contract-entry-html";
const CODE = "VITE:CONTRACT_ENTRY_MISSING";
const FIX = 'List in "modules" of gwen.config.ts a module that implements it.';
/** The build stops at once: far under the idle limit of the feature scan (30 s). */
const LIMIT_MS = 10_000;

/** A config that lists no module, and one that lists the module of the HTML package. */
const NO_MODULE = "export default { modules: [] };\n";
const HTML_MODULE = `import html from "${HTML}/module";\nexport default { modules: [html] };\n`;

const roots: string[] = [];
afterEach(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
  roots.length = 0;
});

function write(root: string, file: string, text: string): void {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
}

function tempRoot(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "gwen-entry-missing-")));
  roots.push(root);
  write(root, "package.json", '{ "private": true, "type": "module" }\n');
  return root;
}

/** A temp project: this package and its dependencies linked, the kit and one provider installed. */
function openProject(config: string, files: Readonly<Record<string, string>>): string {
  const root = tempRoot();
  const modules = join(root, "node_modules");
  mkdirSync(join(modules, "@gwenjs"), { recursive: true });
  for (const name of ["app", "core", "kit"]) {
    symlinkSync(join(tools, "@gwenjs", name), join(modules, "@gwenjs", name), "dir");
  }
  symlinkSync(vitePackage, join(modules, "@gwenjs", "vite"), "dir");
  symlinkSync(join(tools, "vite"), join(modules, "vite"), "dir");
  cpSync(join(fixture, "kit"), join(modules, KIT), { recursive: true });
  cpSync(join(fixture, "html"), join(modules, HTML), { recursive: true });
  write(root, "gwen.config.ts", config);
  for (const [file, text] of Object.entries(files)) write(root, file, text);
  return root;
}

/** A production build of `src/main.ts`, with the `NODE_ENV` of `vite build`: no dev hint. */
async function buildGame(root: string): Promise<void> {
  const previous = process.env["NODE_ENV"];
  process.env["NODE_ENV"] = "production";
  try {
    await build({
      configFile: false,
      root,
      mode: "production",
      logLevel: "silent",
      plugins: gwen(),
      build: { write: false, rollupOptions: { input: join(root, "src/main.ts") } },
    });
  } finally {
    if (previous === undefined) delete process.env["NODE_ENV"];
    else process.env["NODE_ENV"] = previous;
  }
}

/** One error of a build: its code is `pluginCode` when a plugin threw it. */
interface Failure {
  readonly name: unknown;
  readonly code: unknown;
  readonly message: unknown;
}

function failureOf(error: unknown): Failure {
  if (typeof error !== "object" || error === null) {
    return { name: undefined, code: undefined, message: error };
  }
  return {
    name: "name" in error ? error.name : undefined,
    code: "pluginCode" in error ? error.pluginCode : "code" in error ? error.code : undefined,
    message: "message" in error ? error.message : undefined,
  };
}

interface Outcome {
  readonly failures: readonly Failure[];
  /** Everything the rejection says, the errors of the bundler included. */
  readonly text: string;
  readonly ms: number;
}

/** Builds the game and gives back why it failed. A build that passes has no failure. */
async function failedBuild(root: string): Promise<Outcome> {
  const start = performance.now();
  try {
    await buildGame(root);
  } catch (error) {
    const list: unknown =
      typeof error === "object" && error !== null && "errors" in error ? error.errors : [error];
    const failures = (Array.isArray(list) ? list : [list]).map(failureOf);
    const text = `${String(error)}\n${failures.map((each) => String(each.message)).join("\n")}`;
    return { failures, text, ms: performance.now() - start };
  }
  return { failures: [], text: "", ms: performance.now() - start };
}

/** `vitest run` in `root`, without the variables of this run of Vitest. Rejects with its output. */
async function vitestRun(root: string): Promise<string> {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) => key !== "VITEST" && !/^VITEST_(MODE|WORKER_ID|POOL_ID)$/.test(key),
    ),
  );
  symlinkSync(join(tools, "vitest"), join(root, "node_modules", "vitest"), "dir");
  const cli = join(root, "node_modules", "vitest", "vitest.mjs");
  const { stdout } = await run(process.execPath, [cli, "run"], { cwd: root, env });
  // CI colours the report.
  return stripVTControlCharacters(stdout);
}

/** The one error of a build that imports `entry` from `importer` with no module for it. */
function expectMissing(outcome: Outcome, entry: string, importer: string): void {
  expect(outcome.failures.map((each) => [each.name, each.code])).toEqual([["GwenError", CODE]]);
  expect(outcome.text).toContain(
    `"${entry}", imported by ${importer}, has no implementation. ${FIX}`,
  );
  expect(outcome.text).not.toContain("VITE:FEATURE_SCAN_TIMEOUT");
  expect(outcome.ms).toBeLessThan(LIMIT_MS);
}

const DIRECT = 'import { visual } from "#gwen/visual";\nconsole.log(visual());\n';

/** Draws through the kit, and imports a module of core that reads a feature flag of the scan. */
const THROUGH_KIT = [
  'import { defineSystem } from "@gwenjs/core/system";',
  `import { draw } from "${KIT}";`,
  "console.log(draw(), defineSystem);",
  "",
].join("\n");

const READER = [
  'const SCENES = typeof __GWEN_SCENES__ !== "undefined" ? __GWEN_SCENES__ : true;',
  "export const report = () => ({ SCENES });",
  "",
].join("\n");

/** A promise and the function that resolves it. */
function gate(): { readonly opened: Promise<void>; open(): void } {
  let open = (): void => {};
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { opened, open: () => open() };
}

describe("contract entry missing", () => {
  it("missing entry from the game stops the build", async () => {
    const root = openProject(NO_MODULE, { "src/main.ts": DIRECT });
    expectMissing(await failedBuild(root), "#gwen/visual", "src/main.ts");
  }, 60_000);

  it("missing entry from an installed package stops the build", async () => {
    const root = openProject(NO_MODULE, { "src/main.ts": THROUGH_KIT });
    expectMissing(await failedBuild(root), "#gwen/visual", `node_modules/${KIT}/index.js`);
  }, 60_000);

  it("misspelt entry fails and its type import builds", async () => {
    const misspelt = openProject(HTML_MODULE, {
      "src/main.ts": 'import { visual } from "#gwen/visaul";\nconsole.log(visual());\n',
    });
    expectMissing(await failedBuild(misspelt), "#gwen/visaul", "src/main.ts");
    const typed = openProject(HTML_MODULE, {
      "src/main.ts": [
        'import type { visual } from "#gwen/visaul";',
        "const draw: typeof visual | undefined = undefined;",
        "console.log(draw);",
        "",
      ].join("\n"),
    });
    await expect(buildGame(typed)).resolves.toBeUndefined();
  }, 60_000);

  it("a stopped scan leaves the other environment running", async () => {
    let waiting = 0;
    const bothWaiting = gate();
    // The scan arms its idle timer when a module begins to wait: once for each environment.
    const plugin = gwenFeaturesPlugin(() => undefined, {
      limit: 1_000,
      clock: {
        now: () => 0,
        set() {
          waiting += 1;
          if (waiting === 2) bothWaiting.open();
          return {};
        },
        clear() {},
      },
    });
    expect(plugin.api).toHaveProperty("stopScan", expect.any(Function));

    const root = tempRoot();
    write(root, "main.js", 'import "virtual:slow";\nexport { report } from "./flags.js";\n');
    write(root, "flags.js", READER);
    const slow = gate();
    const releasedA = gate();
    const others: Plugin = {
      name: "test:hold-and-watch",
      resolveId: (id) => (id === "virtual:slow" ? "\0slow" : null),
      async load(id) {
        if (id !== "\0slow") return null;
        await slow.opened;
        return "export {};";
      },
      // After the `post` transform of `gwen:features`: it runs when the reader is let go.
      transform: {
        order: "post",
        handler(_code, id) {
          if (this.environment.name === "a" && id === join(root, "flags.js")) releasedA.open();
          return null;
        },
      },
    };
    const environment = (name: string) => ({
      consumer: "client" as const,
      build: {
        write: false,
        minify: false,
        lib: { entry: join(root, "main.js"), formats: ["es" as const], fileName: name },
      },
    });
    const builder = await createBuilder({
      root,
      configFile: false,
      logLevel: "silent",
      plugins: [plugin, others],
      environments: { a: environment("a"), b: environment("b") },
    });
    const codeOf = async (name: "a" | "b"): Promise<string> => {
      const target = builder.environments[name];
      if (target === undefined) throw new Error(`no environment ${name}`);
      const result = await builder.build(target);
      const code: string[] = [];
      for (const group of Array.isArray(result) ? result : [result]) {
        if (!("output" in group)) continue;
        for (const item of group.output) if (item.type === "chunk") code.push(item.code);
      }
      return code.join("\n");
    };
    const both = Promise.all([codeOf("a"), codeOf("b")]);

    await bothWaiting.opened;
    plugin.api?.stopScan("a");
    // Let go by the stop: the slow module of each build is still held, so no scan has ended.
    await releasedA.opened;
    slow.open();
    const [a, b] = await both;

    expect(a).toContain("__GWEN_SCENES__");
    expect(plugin.api?.flags("b").get("scenes")).toBe(false);
    expect(b).toContain("SCENES");
    expect(b).not.toContain("__GWEN_SCENES__");
  }, 20_000);

  it("dev server names a missing entry and its importer", async () => {
    const root = openProject(NO_MODULE, { "src/main.ts": DIRECT });
    const server = await createServer({
      root,
      configFile: false,
      logLevel: "silent",
      plugins: [...gwen(), withoutPrebundle()],
    });
    try {
      const failed = server.environments.client.transformRequest("/src/main.ts");
      await expect(failed).rejects.toMatchObject({
        name: "GwenError",
        code: CODE,
        message: expect.stringContaining(
          `"#gwen/visual", imported by src/main.ts, has no implementation. ${FIX}`,
        ),
      });
    } finally {
      await server.close();
    }
  }, 60_000);

  it("vitest run mocks an entry nobody implements", async () => {
    const root = openProject(NO_MODULE, {
      "src/game.ts":
        'import { visual } from "#gwen/visual";\nexport const draw = () => visual();\n',
      "vitest.config.ts": [
        'import { gwen } from "@gwenjs/vite";',
        'import { defineConfig } from "vitest/config";',
        'export default defineConfig({ plugins: [gwen()], test: { include: ["tests/*.test.ts"] } });',
        "",
      ].join("\n"),
      "tests/game.test.ts": [
        'import { expect, it, vi } from "vitest";',
        'it("draws", async () => {',
        '  vi.doMock("#gwen/visual", () => ({ visual: () => "MOCK" }));',
        '  const { draw } = await import("../src/game");',
        '  expect(draw()).toBe("MOCK");',
        "});",
        "",
      ].join("\n"),
    });
    await expect(vitestRun(root)).resolves.toMatch(/Tests\s+1 passed/);
  }, 120_000);

  it("missing entry code has an EN and FR row", () => {
    const table: unknown = JSON.parse(readFileSync(join(vitePackage, "errors.table.json"), "utf8"));
    const codes: unknown =
      typeof table === "object" && table !== null && "codes" in table ? table.codes : [];
    const rows: unknown[] = Array.isArray(codes) ? codes : [];
    const text = { cause: expect.any(String), fix: expect.any(String) };
    expect(rows).toContainEqual({
      name: "CONTRACT_ENTRY_MISSING",
      kind: "error",
      en: text,
      fr: text,
    });
    expect(Object.entries(ViteErrorCodes)).toContainEqual(["CONTRACT_ENTRY_MISSING", CODE]);
  });
});
