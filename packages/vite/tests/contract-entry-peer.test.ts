/**
 * An installed kit that imports `#gwen/visual` and has no `@gwenjs/core` peer: it lists a
 * `@gwenjs/*` devDependency only. Vitest and the server build bundle it, so Node never loads the
 * entry. Each case installs the kit and a renderer in a temp project of its own.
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
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { gwen } from "../src/index.js";
import { build } from "./isolated-server.js";

const kitFixture = fileURLToPath(new URL("./fixtures/contract-entry-peer/kit", import.meta.url));
const htmlFixture = fileURLToPath(new URL("./fixtures/contract-entry/html", import.meta.url));
const vitePackage = fileURLToPath(new URL("../", import.meta.url));
const tools = fileURLToPath(new URL("../node_modules/", import.meta.url));

const KIT = "contract-entry-peer-kit";
const HTML = "contract-entry-html";
const run = promisify(execFile);

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function write(root: string, file: string, text: string): void {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
}

/** A temp game: this package and its dependencies linked, the kit and the renderer installed. */
function openGame(files: Readonly<Record<string, string>>): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "gwen-contract-peer-")));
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
  cpSync(kitFixture, join(modules, KIT), { recursive: true });
  cpSync(htmlFixture, join(modules, HTML), { recursive: true });
  write(root, "package.json", '{ "private": true, "type": "module" }\n');
  write(
    root,
    "gwen.config.ts",
    `import html from "${HTML}/module";\nexport default { modules: [html] };\n`,
  );
  for (const [file, text] of Object.entries(files)) write(root, file, text);
  return root;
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

/** Build the server output of `src/main.ts` into `<root>/dist`. */
async function buildServer(root: string): Promise<void> {
  const previous = process.env["NODE_ENV"];
  process.env["NODE_ENV"] = "production";
  try {
    await build({
      configFile: false,
      root,
      mode: "production",
      logLevel: "silent",
      plugins: gwen(),
      build: {
        ssr: "src/main.ts",
        outDir: "dist",
        rollupOptions: { output: { entryFileNames: "main.js" } },
      },
    });
  } finally {
    if (previous === undefined) delete process.env["NODE_ENV"];
    else process.env["NODE_ENV"] = previous;
  }
}

describe("a kit with no core peer", () => {
  it("vitest run links a kit with no core peer", async () => {
    const root = openGame({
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

  it("server build bundles a kit with no core peer", async () => {
    const root = openGame({
      "src/main.ts": `import { draw } from "${KIT}";\nconsole.log(draw());\n`,
    });
    await buildServer(root);
    const output = readFileSync(join(root, "dist", "main.js"), "utf8");
    // The kit is no import any more. Its path stays in a comment of the bundler.
    expect(output).not.toContain(`"${KIT}"`);
    expect(output).not.toContain("#gwen/visual");
    // The renderer names no linked entry: it stays external, and Node loads it.
    expect(output).toContain(`"${HTML}/visual"`);
    const printed = await run(process.execPath, [join(root, "dist", "main.js")], { cwd: root });
    expect(printed.stdout).toBe("VISUAL-HTML:unset\n");
  }, 120_000);
});
