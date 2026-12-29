import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, rm, symlink, mkdir, writeFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { checkPluginPackage, ConformanceErrorCodes } from "@gwenjs/plugin-conformance";
import { editManifest, fixtureOpener, manifestExports, SLOW_TEST_MS } from "./helpers/fixture.js";
import { directoryOpener } from "./helpers/npm.js";

const openFixture = fixtureOpener();
const openDirectory = directoryOpener();

const packageDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const builtIndex = path.join(packageDir, "dist/index.js");

const CORE = "node_modules/@arethetypeswrong/core";
const UNTYPED_MODULE = [
  [ConformanceErrorCodes.ATTW, 'UntypedResolution at "./module" (node16-esm, bundler)'],
];

async function openUntypedModule(): Promise<string> {
  const { root } = await openFixture();
  await editManifest(root, (manifest) => {
    manifestExports(manifest)["./module"] = { import: "./dist/module.js" };
  });
  await rm(path.join(root, "dist/module.d.ts"));
  return root;
}

/** The files of the attw core among `urls`: its built entry, and any of its sources. */
function coreFiles(urls: readonly string[]): [boolean, boolean] {
  return [
    urls.some((url) => url.endsWith(`${CORE}/dist/index.js`)),
    urls.some((url) => url.includes(`${CORE}/src/`)),
  ];
}

/**
 * The test file of a plugin that inlines the built package: it records every module that Node
 * loads while the check runs, so an inlined module is not among them.
 */
function pluginTest(root: string, out: string): string {
  return `
import { writeFileSync } from "node:fs";
import { registerHooks } from "node:module";

it("checks", async () => {
  const loaded = [];
  const hooks = registerHooks({
    load(url, context, nextLoad) {
      loaded.push(url);
      return nextLoad(url, context);
    },
  });
  try {
    const { checkPluginPackage } = await import(${JSON.stringify(builtIndex)});
    const report = await checkPluginPackage({ root: ${JSON.stringify(root)}, profile: "plugin" });
    const findings = report.findings.map((finding) => [finding.code, finding.message]);
    writeFileSync(${JSON.stringify(out)}, JSON.stringify({ loaded, findings }));
  } finally {
    hooks.deregister();
  }
});
`;
}

const PLUGIN_CONFIG = `export default {
  test: {
    globals: true,
    include: ["plugin.test.mjs"],
    testTimeout: ${SLOW_TEST_MS},
    server: { deps: { inline: [/plugin-conformance[\\\\/]dist/] } },
  },
};
`;

function runVitest(root: string): Promise<string> {
  const vitest = path.join(packageDir, "node_modules/vitest/vitest.mjs");
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [vitest, "run", "--root", root],
      { cwd: root, encoding: "utf8", timeout: SLOW_TEST_MS },
      (error, stdout, stderr) => {
        resolve(error === null ? "" : `${stdout}\n${stderr}`);
      },
    );
  });
}

describe("the attw core", () => {
  it("loads the attw dist", { timeout: SLOW_TEST_MS }, async () => {
    const root = await openUntypedModule();
    const loaded: string[] = [];
    const hooks = registerHooks({
      load(url, context, nextLoad) {
        loaded.push(url);
        return nextLoad(url, context);
      },
    });
    try {
      const report = await checkPluginPackage({ root, profile: "plugin" });

      expect([
        coreFiles(loaded),
        report.findings.map((finding) => [finding.code, finding.message]),
      ]).toEqual([[true, false], UNTYPED_MODULE]);
    } finally {
      hooks.deregister();
    }
  });

  it("loads the attw dist inlined", { timeout: 2 * SLOW_TEST_MS }, async () => {
    expect(existsSync(builtIndex), "run pnpm build:ts").toBe(true);
    const root = await openUntypedModule();
    const plugin = await openDirectory();
    const out = path.join(plugin, "result.json");
    await mkdir(path.join(plugin, "node_modules"));
    await symlink(
      path.join(packageDir, "node_modules/vitest"),
      path.join(plugin, "node_modules/vitest"),
    );
    await writeFile(path.join(plugin, "vitest.config.mjs"), PLUGIN_CONFIG);
    await writeFile(path.join(plugin, "plugin.test.mjs"), pluginTest(root, out));

    expect(await runVitest(plugin)).toBe("");

    const result: unknown = JSON.parse(await readFile(out, "utf8"));
    const record = typeof result === "object" && result !== null ? result : {};
    const loaded = "loaded" in record && Array.isArray(record.loaded) ? record.loaded : [];
    const urls = loaded.filter((url): url is string => typeof url === "string");
    expect([
      urls.includes(pathToFileURL(builtIndex).href),
      coreFiles(urls),
      "findings" in record ? record.findings : undefined,
    ]).toEqual([false, [true, false], UNTYPED_MODULE]);
  });
});
