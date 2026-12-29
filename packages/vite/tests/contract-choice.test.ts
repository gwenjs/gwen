/**
 * Two modules for `#gwen/visual` and no choice in `contracts`: the config loads, and the import of
 * the entry asks for the choice. Each case builds, serves or runs a temp project of its own with
 * the fixture packages of `contract-entry`.
 * The child `vitest run` loads `@gwenjs/vite` from `dist/`: build this package first.
 */

import { execFile } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";
import type { PluginOption } from "vite";
import { afterEach, describe, expect, it } from "vitest";
import { gwen } from "../src/index.js";
import { build, createServer, withoutPrebundle } from "./isolated-server.js";

const fixture = fileURLToPath(new URL("./fixtures/contract-entry/", import.meta.url));
const peerFixture = fileURLToPath(new URL("./fixtures/contract-entry-peer/kit", import.meta.url));
const vitePackage = fileURLToPath(new URL("../", import.meta.url));
const tools = fileURLToPath(new URL("../node_modules/", import.meta.url));

const KIT = "contract-entry-kit";
const PEERLESS = "contract-entry-peer-kit";
const HTML = "contract-entry-html";
const CANVAS = "contract-entry-canvas";

const CODE = "APP:CONFIG_INVALID";
const REFUSED = [["GwenAppConfigError", CODE]];
/** The line to write in `gwen.config.ts`, as the message gives it. */
const CHOICE = `contracts: { visual: "${HTML}" }`;
const ISSUE =
  `"contracts.visual" expected one module, chosen in gwen.config.ts: ${CHOICE}, ` +
  `received "${HTML}" and "${CANVAS}", which both implement "#gwen/visual", imported by `;

/** A game file that imports the entry, and one that draws through the kit. */
const DIRECT = 'import { visual } from "#gwen/visual";\nconsole.log(visual());\n';
const THROUGH_KIT = [
  'import { defineSystem } from "@gwenjs/core/system";',
  `import { draw } from "${KIT}";`,
  "console.log(draw(), defineSystem);",
  "",
].join("\n");

const VITEST_CONFIG = [
  'import { gwen } from "@gwenjs/vite";',
  'import { defineConfig } from "vitest/config";',
  'export default defineConfig({ plugins: [gwen()], test: { include: ["tests/*.test.ts"] } });',
  "",
].join("\n");

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function write(root: string, file: string, text: string): void {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
}

/** A temp game that lists both renderers, with `line` added to its config. */
function openProject(files: Readonly<Record<string, string>>, line = ""): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "gwen-contract-choice-")));
  roots.push(root);
  const modules = join(root, "node_modules");
  mkdirSync(join(modules, "@gwenjs"), { recursive: true });
  for (const name of ["app", "core", "kit"]) {
    symlinkSync(join(tools, "@gwenjs", name), join(modules, "@gwenjs", name), "dir");
  }
  symlinkSync(vitePackage, join(modules, "@gwenjs", "vite"), "dir");
  for (const name of ["vite", "vitest"]) {
    symlinkSync(join(tools, name), join(modules, name), "dir");
  }
  cpSync(join(fixture, "kit"), join(modules, KIT), { recursive: true });
  cpSync(peerFixture, join(modules, PEERLESS), { recursive: true });
  cpSync(join(fixture, "html"), join(modules, HTML), { recursive: true });
  cpSync(join(fixture, "canvas"), join(modules, CANVAS), { recursive: true });
  write(root, "package.json", '{ "private": true, "type": "module" }\n');
  write(
    root,
    "gwen.config.ts",
    [
      `import html from "${HTML}/module";`,
      `import canvas from "${CANVAS}/module";`,
      `export default { modules: [html, canvas], ${line} };`,
      "",
    ].join("\n"),
  );
  for (const [file, text] of Object.entries(files)) write(root, file, text);
  return root;
}

/** The whole message of the error: the head with the config file, then the issue. */
function messageFor(root: string, importer: string): string {
  return `Invalid gwen.config (${join(root, "gwen.config.ts")}):\n${ISSUE}${importer}`;
}

/** The code of a production build of `src/main.ts`: the browser one, or the server one. */
async function bundled(root: string, plugins: PluginOption = gwen(), ssr = false): Promise<string> {
  const previous = process.env["NODE_ENV"];
  process.env["NODE_ENV"] = "production";
  const main = join(root, "src/main.ts");
  try {
    const result = await build({
      configFile: false,
      root,
      mode: "production",
      logLevel: "silent",
      plugins: [plugins],
      build: { write: false, ...(ssr ? { ssr: main } : { rollupOptions: { input: main } }) },
    });
    const code: string[] = [];
    for (const group of Array.isArray(result) ? result : [result]) {
      if (!("output" in group)) continue;
      for (const item of group.output) if (item.type === "chunk") code.push(item.code);
    }
    return code.join("\n");
  } finally {
    if (previous === undefined) delete process.env["NODE_ENV"];
    else process.env["NODE_ENV"] = previous;
  }
}

interface Outcome {
  /** `name` and code of each error of the build. */
  readonly failures: readonly (readonly unknown[])[];
  /** Everything the rejection says. */
  readonly text: string;
  readonly ms: number;
}

function failureOf(error: unknown): readonly unknown[] {
  if (typeof error !== "object" || error === null) return [undefined, undefined];
  const name = "name" in error ? error.name : undefined;
  const code = "pluginCode" in error ? error.pluginCode : "code" in error ? error.code : undefined;
  return [name, code];
}

/** Builds the game and gives back why it failed. A build that passes has no failure. */
async function failedBuild(root: string, plugins?: PluginOption, ssr?: boolean): Promise<Outcome> {
  const start = performance.now();
  try {
    await bundled(root, plugins, ssr);
  } catch (error) {
    const list: unknown =
      typeof error === "object" && error !== null && "errors" in error ? error.errors : [error];
    const errors: unknown[] = Array.isArray(list) ? list : [list];
    const messages = errors.map((each) => (each instanceof Error ? each.message : String(each)));
    const text = stripVTControlCharacters([String(error), ...messages].join("\n"));
    return { failures: errors.map(failureOf), text, ms: performance.now() - start };
  }
  return { failures: [], text: "", ms: performance.now() - start };
}

/** `vitest run` in `root`, without the variables of this run of Vitest. */
function vitestRun(root: string): Promise<{ status: number; output: string }> {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) => key !== "VITEST" && !/^VITEST_(MODE|WORKER_ID|POOL_ID)$/.test(key),
    ),
  );
  const cli = join(root, "node_modules", "vitest", "vitest.mjs");
  return new Promise((done) => {
    execFile(process.execPath, [cli, "run"], { cwd: root, env }, (error, stdout, stderr) => {
      const status = error === null ? 0 : typeof error.code === "number" ? error.code : 1;
      done({ status, output: stripVTControlCharacters(`${stdout}\n${stderr}`) });
    });
  });
}

/** A dev server of the game, closed after `body`. */
async function served(
  root: string,
  body: (transform: (url: string) => Promise<unknown>) => Promise<void>,
): Promise<void> {
  const opening = createServer({
    root,
    configFile: false,
    logLevel: "silent",
    plugins: [...gwen(), withoutPrebundle()],
  });
  await expect(opening, "the server starts with no choice").resolves.toBeDefined();
  const server = await opening;
  try {
    await body((url) => server.environments.client.transformRequest(url));
  } finally {
    await server.close();
  }
}

const refusal = (message: string): object => ({
  name: "GwenAppConfigError",
  code: CODE,
  message: expect.stringContaining(message),
});

/** A game file that imports the entry under the name `draw<name>`. */
const drawer = (name: string): string =>
  `import { visual } from "#gwen/visual";\nexport const draw${name} = () => visual();\n`;

describe("contract choice", () => {
  it("unused clash builds", async () => {
    const root = openProject({ "src/main.ts": 'console.log("PLAYS");\n' });
    await expect(bundled(root)).resolves.toContain("PLAYS");
  }, 60_000);

  it("build names importer", async () => {
    const root = openProject({ "src/main.ts": DIRECT });
    const outcome = await failedBuild(root);
    expect(outcome.failures).toEqual(REFUSED);
    expect(outcome.text).toContain(messageFor(root, "src/main.ts"));
  }, 60_000);

  it("dev names importer", async () => {
    const root = openProject({ "src/main.ts": DIRECT });
    await served(root, async (transform) => {
      await expect(transform("/src/main.ts")).rejects.toMatchObject(
        refusal(messageFor(root, "src/main.ts")),
      );
    });
  }, 60_000);

  it("build names kit", async () => {
    const root = openProject({ "src/main.ts": THROUGH_KIT });
    const outcome = await failedBuild(root);
    expect(outcome.failures).toEqual(REFUSED);
    expect(outcome.text).toContain(messageFor(root, `node_modules/${KIT}/index.js`));
    expect(outcome.text).not.toContain("VITE:FEATURE_SCAN_TIMEOUT");
    // Far under the idle limit of the feature scan (30 s).
    expect(outcome.ms).toBeLessThan(10_000);
  }, 60_000);

  it("vitest names importer", async () => {
    const root = openProject({
      "src/mocked.ts": drawer("Mocked"),
      "src/unmocked.ts": drawer("Unmocked"),
      "vitest.config.ts": VITEST_CONFIG,
      "tests/mocked.test.ts": [
        'import { expect, it, vi } from "vitest";',
        'it("draws", async () => {',
        '  vi.doMock("#gwen/visual", () => ({ visual: () => "MOCK" }));',
        '  const { drawMocked } = await import("../src/mocked");',
        '  expect(drawMocked()).toBe("MOCK");',
        "});",
        "",
      ].join("\n"),
      "tests/unmocked.test.ts": [
        'import { expect, it } from "vitest";',
        'import { drawUnmocked } from "../src/unmocked";',
        'it("draws", () => {',
        "  expect(drawUnmocked).toBeDefined();",
        "});",
        "",
      ].join("\n"),
    });
    const { status, output } = await vitestRun(root);
    expect(status, output).not.toBe(0);
    expect(output).toContain(`Invalid gwen.config (${join(root, "gwen.config.ts")}):`);
    const after = output
      .split("\n")
      .find((line) => line.includes(ISSUE))
      ?.split(ISSUE)[1];
    const importers = after?.trim().split(", ") ?? [];
    expect(importers, output).toContain("src/unmocked.ts");
    // Only files that import the entry: never a test file that mocks it.
    for (const file of importers) expect(["src/mocked.ts", "src/unmocked.ts"]).toContain(file);
    expect(output).toMatch(/Tests\s+1 passed/);
  }, 120_000);

  it("vitest mock passes", async () => {
    const root = openProject({
      "vitest.config.ts": VITEST_CONFIG,
      "tests/draw.test.ts": [
        'import { expect, it, vi } from "vitest";',
        'it("draws", async () => {',
        '  vi.doMock("#gwen/visual", () => ({ visual: () => "MOCK" }));',
        `  const { draw } = await import("${KIT}");`,
        '  expect(draw()).toBe("MOCK");',
        "});",
        "",
      ].join("\n"),
    });
    const { status, output } = await vitestRun(root);
    expect(status, output).toBe(0);
  }, 120_000);

  it("peerless kit is told", async () => {
    const importer = `node_modules/${PEERLESS}/index.js`;
    const root = openProject({
      "src/main.ts": `import { draw } from "${PEERLESS}";\nconsole.log(draw());\n`,
      "vitest.config.ts": VITEST_CONFIG,
      "tests/draw.test.ts": [
        'import { expect, it } from "vitest";',
        `import { draw } from "${PEERLESS}";`,
        'it("draws", () => {',
        "  expect(draw).toBeDefined();",
        "});",
        "",
      ].join("\n"),
    });
    const server = await failedBuild(root, gwen(), true);
    expect(server.failures).toEqual(REFUSED);
    expect(server.text).toContain(messageFor(root, importer));
    const { output } = await vitestRun(root);
    expect(output).toContain(`${ISSUE}${importer}`);
  }, 120_000);

  it("message line repairs", async () => {
    const files = { "src/main.ts": DIRECT };
    const refused = openProject(files);
    const { text } = await failedBuild(refused);
    // The message of the import, not one of the config: that one has no importer.
    expect(text).toContain(messageFor(refused, "src/main.ts"));
    const line = /contracts: \{[^}]*\}/.exec(text)?.[0];
    expect(line).toBe(CHOICE);
    await expect(bundled(openProject(files, `${line},`))).resolves.toContain("VISUAL-HTML");
  }, 120_000);

  it("one message", async () => {
    const root = openProject({
      "src/main.ts":
        'import { drawA } from "./a";\nimport { drawB } from "./b";\ndrawA(drawB());\n',
      "src/a.ts": drawer("A"),
      "src/b.ts": drawer("B"),
    });
    const plugins = gwen();
    for (const turn of ["first build", "second build"]) {
      const outcome = await failedBuild(root, plugins);
      expect(outcome.failures, turn).toEqual(REFUSED);
      expect(outcome.text, turn).toMatch(/implement "#gwen\/visual", imported by src\/[ab]\.ts$/m);
    }
    await served(root, async (transform) => {
      for (const file of ["src/a.ts", "src/a.ts", "src/b.ts"]) {
        await expect(transform(`/${file}`)).rejects.toMatchObject(refusal(`${ISSUE}${file}`));
      }
    });
  }, 120_000);

  it("type import builds", async () => {
    const root = openProject({
      "src/main.ts": [
        'import type { visual } from "#gwen/visual";',
        "const draw: typeof visual | undefined = undefined;",
        'console.log("TYPED", draw);',
        "",
      ].join("\n"),
    });
    await expect(bundled(root)).resolves.toContain("TYPED");
  }, 60_000);
});
