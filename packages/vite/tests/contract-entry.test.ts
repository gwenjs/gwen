/**
 * `#gwen/<entry>` linked to the module that implements it. Each case copies the fixture packages in
 * the `node_modules` of a temp project of its own, builds or runs it with `gwen()`, and removes it.
 * A config is read once in a process, so a second config is a second project.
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
import { afterEach, describe, expect, it } from "vitest";
import { gwen } from "../src/index.js";
import { ENGINE_ENTRY_ROWS } from "../src/pipeline/engine-entries.js";
import { build } from "./isolated-server.js";

const fixture = fileURLToPath(new URL("./fixtures/contract-entry/", import.meta.url));
const vitePackage = fileURLToPath(new URL("../", import.meta.url));
const tools = fileURLToPath(new URL("../node_modules/", import.meta.url));

const KIT = "contract-entry-kit";
const HTML = "contract-entry-html";
const CANVAS = "contract-entry-canvas";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
  roots.length = 0;
});

function write(root: string, file: string, text: string): void {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
}

/** `modules` of the config by package name, plus what `contracts` and `extra` add. */
function configOf(modules: readonly string[], contracts?: object): string {
  const imports = modules.map(
    (name, index) => `import module${index} from ${JSON.stringify(`${name}/module`)};\n`,
  );
  const listed = modules.map((_, index) => `module${index}`).join(", ");
  const choice = contracts === undefined ? "" : ` contracts: ${JSON.stringify(contracts)},`;
  return `${imports.join("")}export default { modules: [${listed}],${choice} };\n`;
}

/** A temp project: this package and its dependencies linked, the kit and both providers installed. */
function openProject(config: string, files: Readonly<Record<string, string>> = {}): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "gwen-contract-entry-")));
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
  for (const [name, folder] of [
    [KIT, "kit"],
    [HTML, "html"],
    [CANVAS, "canvas"],
  ] as const) {
    cpSync(join(fixture, folder), join(modules, name), { recursive: true });
  }
  write(root, "package.json", '{ "private": true, "type": "module" }\n');
  write(root, "gwen.config.ts", config);
  for (const [file, text] of Object.entries(files)) write(root, file, text);
  return root;
}

/** A game file that draws through the kit. */
const DRAWS = { "src/main.ts": `import { draw } from "${KIT}";\nconsole.log(draw());\n` };

/** Every chunk of a production build of `root`. `input` absent: the game entry of the framework. */
async function chunks(root: string, input?: string): Promise<[string, string][]> {
  const previous = process.env["NODE_ENV"];
  process.env["NODE_ENV"] = "production";
  try {
    const result = await build({
      configFile: false,
      root,
      mode: "production",
      logLevel: "silent",
      plugins: gwen(),
      build: {
        write: false,
        ...(input === undefined ? {} : { rollupOptions: { input: join(root, input) } }),
      },
    });
    const found: [string, string][] = [];
    for (const group of Array.isArray(result) ? result : [result]) {
      if (!("output" in group)) continue;
      for (const item of group.output) {
        if (item.type === "chunk") found.push([item.fileName, item.code]);
      }
    }
    return found;
  } finally {
    if (previous === undefined) delete process.env["NODE_ENV"];
    else process.env["NODE_ENV"] = previous;
  }
}

/** The code of a build of the game file `src/main.ts`. */
async function bundled(root: string): Promise<string> {
  return (await chunks(root, "src/main.ts")).map(([, code]) => code).join("\n");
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
      done({ status, output: `${stdout}\n${stderr}` });
    });
  });
}

describe("contract entry", () => {
  it("config changes provider", async () => {
    const html = openProject(configOf([HTML]), DRAWS);
    await expect(bundled(html)).resolves.toContain("VISUAL-HTML");
    const canvas = openProject(configOf([CANVAS]), DRAWS);
    await expect(bundled(canvas)).resolves.toContain("VISUAL-CANVAS");
    const none = openProject(configOf([]), DRAWS);
    await expect(bundled(none)).rejects.toThrow("#gwen/visual");
  }, 120_000);

  it("game reaches local path", async () => {
    const root = openProject(configOf([]), {
      "src/modules/draw.ts":
        'export default { meta: { name: "local-draw" }, implements: { visual: "/src/draw/visual.ts" }, setup() {} };\n',
      "src/draw/visual.ts": 'export const visual = (): string => "VISUAL-LOCAL";\n',
      "src/main.ts": 'import { visual } from "#gwen/visual";\nconsole.log(visual());\n',
    });
    await expect(bundled(root)).resolves.toContain("VISUAL-LOCAL");
  }, 120_000);

  it("a core name is no link", async () => {
    // Every core entry, so a core entry the app does not know would clash here.
    const core = Object.fromEntries(
      ENGINE_ENTRY_ROWS.map((row) => [row.id.slice("#gwen/".length), `${HTML}/core-name`]),
    );
    const config = (choice: string): string =>
      [
        'import { defineGwenModule } from "@gwenjs/kit/module";',
        `const core = ${JSON.stringify(core)};`,
        `const draws = defineGwenModule({ meta: { name: "draws" }, implements: { ...core, visual: "${HTML}/visual" }, setup() {} });`,
        'const other = defineGwenModule({ meta: { name: "other" }, implements: core, setup() {} });',
        `export default { modules: [draws, other]${choice} };`,
        "",
      ].join("\n");
    const main = {
      "src/main.ts": [
        'import { defineSystem } from "#gwen/system";',
        'import { visual } from "#gwen/visual";',
        "console.log(visual(), defineSystem);",
        "",
      ].join("\n"),
    };
    const output = bundled(openProject(config(""), main));
    await expect(output).resolves.toContain("VISUAL-HTML");
    await expect(output).resolves.not.toContain("NOT-THE-CORE");
    const chosen = openProject(config(', contracts: { system: "draws" }'), main);
    await expect(bundled(chosen)).rejects.toThrow("contracts.system");
  }, 120_000);

  it("choice drops the other", async () => {
    const canvas = openProject(configOf([HTML, CANVAS], { visual: CANVAS }), DRAWS);
    const drawn = bundled(canvas);
    await expect(drawn).resolves.toContain("VISUAL-CANVAS");
    await expect(drawn).resolves.not.toContain("VISUAL-HTML");
    const html = openProject(configOf([HTML, CANVAS], { visual: HTML }), DRAWS);
    const other = bundled(html);
    await expect(other).resolves.toContain("VISUAL-HTML");
    await expect(other).resolves.not.toContain("VISUAL-CANVAS");
  }, 120_000);

  it("vitest run links", async () => {
    const root = openProject(configOf([HTML]), {
      "vitest.config.ts": [
        'import { gwen } from "@gwenjs/vite";',
        'import { defineConfig } from "vitest/config";',
        'export default defineConfig({ plugins: [gwen()], test: { include: ["tests/*.test.ts"] } });',
        "",
      ].join("\n"),
      "tests/draw.test.ts": [
        'import { expect, it } from "vitest";',
        `import { draw } from "${KIT}";`,
        'it("draws", () => {',
        '  expect(draw()).toBe("VISUAL-HTML:unset");',
        "});",
        "",
      ].join("\n"),
    });
    const result = await vitestRun(root);
    expect(result.status, result.output).toBe(0);
  }, 120_000);

  it("no entry, no byte", async () => {
    const page =
      '<!doctype html><html><body><script type="module" src="/@gwenjs/gwen-entry"></script></body></html>\n';
    const config = (keys: { implements: string; contracts: string }): string =>
      [
        'import { defineGwenModule } from "@gwenjs/kit/module";',
        `const draws = defineGwenModule({ meta: { name: "draws" },${keys.implements} setup() {} });`,
        `export default { modules: [draws],${keys.contracts} };`,
        "",
      ].join("\n");
    const without = openProject(config({ implements: "", contracts: "" }), { "index.html": page });
    const both = openProject(
      config({
        implements: ` implements: { visual: "${HTML}/visual" },`,
        contracts: ' contracts: { visual: "draws" },',
      }),
      { "index.html": page },
    );
    const plain = await chunks(without);
    expect(plain.length).toBeGreaterThan(0);
    await expect(chunks(both)).resolves.toEqual(plain);
  }, 180_000);
});
