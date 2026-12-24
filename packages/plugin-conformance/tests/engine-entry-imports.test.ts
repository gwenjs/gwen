import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import ts from "typescript";
import { expect, it } from "vitest";
import { CORE_RANGE } from "@gwenjs/schema";
import { checkPluginPackage } from "@gwenjs/plugin-conformance";
import type { ConformanceReport } from "@gwenjs/plugin-conformance";
import { editManifest, fixtureOpener, SLOW_TEST_MS, writeSource } from "./helpers/fixture.js";

const run = promisify(execFile);
const openFixture = fixtureOpener();
const here = path.dirname(fileURLToPath(import.meta.url));
const script = path.resolve(here, "../scripts/generate-framework-entries.mjs");
const committed = path.resolve(here, "../src/framework-entries.generated.ts");
const viteFixture = path.resolve(here, "../../vite/tests/fixtures/engine-entry/plugin/index.js");
const TABLE_FILE = "vite/src/pipeline/engine-entries.ts";

const CORE = "@gwenjs/core";
const ENTRY_ROWS: Readonly<Record<string, string>> = {
  "#gwen/actor": "@gwenjs/core/actor",
  "#gwen/bridge": "@gwenjs/core/bridge",
  "#gwen/core": "@gwenjs/core",
  "#gwen/scene": "@gwenjs/core/scene",
  "#gwen/system": "@gwenjs/core/system",
  "#gwen/tween": "@gwenjs/core/tween",
  "#gwen/zone": "@gwenjs/core/zone",
  "#gwen/store": "@gwenjs/core/store",
};

/** `<code> <file>:<line> <message>` of each import or peer finding, in report order. */
function summary(report: ConformanceReport): string[] {
  return report.findings
    .filter((finding) => /^CONFORMANCE:(IMPORT_|PEER_)/.test(finding.code))
    .map(
      (finding) =>
        `${finding.code.replace("CONFORMANCE:", "")} ${finding.file ?? "-"}:${finding.line ?? 0} ${finding.message}`,
    );
}

/** Check a copy of the clean plugin whose only source file is `source`, with these peers. */
async function check(
  source: string,
  peers: Record<string, string>,
  file = "src/a.ts",
): Promise<string[]> {
  const fixture = await openFixture();
  await editManifest(fixture.root, (manifest) => {
    manifest.peerDependencies = peers;
  });
  await writeSource(fixture.root, file, source);
  return summary(await checkPluginPackage({ root: fixture.root, profile: "plugin" }));
}

it("entry imports satisfy the core peer", { timeout: SLOW_TEST_MS }, async () => {
  const source = [
    'import { defineSystem } from "#gwen/system";',
    'import { useEngine } from "#gwen/core";',
    "export { defineSystem, useEngine };",
    "",
  ].join("\n");
  expect(await check(source, { [CORE]: CORE_RANGE })).toEqual([]);
  // Bare `#gwen` and `#gwenx/core` are not rows: nothing is imported from core.
  const bare = 'import "#gwen";\nimport "#gwenx/core";\n';
  expect(await check(bare, { [CORE]: CORE_RANGE })).toEqual([
    'PEER_UNUSED package.json:20 peer "@gwenjs/core" is declared but src never uses it',
  ]);
});

it(
  "entry imports without the core peer report IMPORT_UNDECLARED for @gwenjs/core",
  { timeout: SLOW_TEST_MS },
  async () => {
    const source = 'import { defineSystem } from "#gwen/system";\nexport { defineSystem };\n';
    expect(await check(source, {})).toEqual([
      "IMPORT_UNDECLARED src/a.ts:1 @gwenjs/core is imported but not declared in peerDependencies",
    ]);
  },
);

it("an internal name from #gwen/core is IMPORT_NOT_PUBLIC", { timeout: SLOW_TEST_MS }, async () => {
  const source = 'import { getWasmBridge } from "#gwen/core";\nexport { getWasmBridge };\n';
  expect(await check(source, { [CORE]: CORE_RANGE })).toEqual([
    'IMPORT_NOT_PUBLIC src/a.ts:1 "getWasmBridge" is not exported by "#gwen/core"',
  ]);
});

it(
  "an id without a row is IMPORT_DEEP and #gwen/bridge gets the verdict of core/bridge",
  { timeout: SLOW_TEST_MS },
  async () => {
    const ids = ["#gwen/internal", "#gwen/testing", "#gwen/core/x", "#gwen/bridge"];
    const source = `${ids.map((id) => `import ${JSON.stringify(id)};`).join("\n")}\n`;
    const findings = await check(source, { [CORE]: CORE_RANGE });
    const deep = ids.map(
      (id, index) => `IMPORT_DEEP src/a.ts:${index + 1} "${id}" is not an entry of @gwenjs/core`,
    );
    // `#gwen/bridge` is a row: it counts for the core peer, so no PEER_UNUSED.
    expect(findings).toEqual(deep);
    // Same verdict as the target written out.
    expect(await check('import "@gwenjs/core/bridge";\n', { [CORE]: CORE_RANGE })).toEqual([
      'IMPORT_DEEP src/a.ts:1 "@gwenjs/core/bridge" is not an entry of @gwenjs/core',
    ]);
  },
);

it("the generated entry mapping holds the six rows of the vite table", async () => {
  const generated = await load((await run(process.execPath, [script, "--stdout"])).stdout);
  expect(generated).toEqual(ENTRY_ROWS);
  expect((await run(process.execPath, [script, "--stdout"])).stdout).toBe(
    await readFile(committed, "utf8"),
  );
});

it("a five-row or seven-row table changes the mapping and fails --check", async () => {
  const rows = Object.entries(ENTRY_ROWS).map(([id, target]) => ({ id, target }));
  const five = rows.slice(0, 5);
  const seven = [...rows, { id: "#gwen/extra", target: "@gwenjs/core/extra" }];
  await withTree(async (root) => {
    await writeTable(root, rows);
    const out = path.join(root, "out.ts");
    await run(process.execPath, [script, "--packages", root, "--out", out]);
    expect(await load(await readFile(out, "utf8"))).toEqual(ENTRY_ROWS);

    for (const changed of [five, seven]) {
      await writeTable(root, changed);
      const mapping = await load(
        (await run(process.execPath, [script, "--stdout", "--packages", root])).stdout,
      );
      expect(mapping).toEqual(Object.fromEntries(changed.map((row) => [row.id, row.target])));
      const result = await runScript(["--check", "--packages", root, "--out", out]);
      expect(result.code).toBe(1);
      expect(result.stderr).toContain(out);
    }
  });
  // A tree with no table file gives an empty mapping and no error.
  await withTree(async (root) => {
    const { stdout } = await run(process.execPath, [script, "--stdout", "--packages", root]);
    expect(await load(stdout)).toEqual({});
  });
});

it(
  "the engine-entry fixture plugin passes imports and peers",
  { timeout: SLOW_TEST_MS },
  async () => {
    const source = await readFile(viteFixture, "utf8");
    expect(source).toContain("#gwen/system");
    expect(await check(source, { [CORE]: CORE_RANGE }, "src/index.js")).toEqual([]);
  },
);

async function load(text: string): Promise<Record<string, string>> {
  const output = ts.transpileModule(text, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  });
  const directory = await mkdtemp(path.join(tmpdir(), "gwen-conformance-load-"));
  try {
    const file = path.join(directory, "generated.mjs");
    await writeFile(file, output.outputText);
    const loaded: Record<string, unknown> = await import(pathToFileURL(file).href);
    const mapping = loaded.ENGINE_ENTRY_TARGETS;
    return typeof mapping === "object" && mapping !== null
      ? Object.fromEntries(Object.entries(mapping))
      : { "<missing ENGINE_ENTRY_TARGETS>": String(mapping) };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function withTree<T>(body: (root: string) => Promise<T>): Promise<T> {
  const root = await mkdtemp(path.join(tmpdir(), "gwen-conformance-engine-"));
  try {
    return await body(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

async function writeTable(
  root: string,
  rows: readonly { readonly id: string; readonly target: string }[],
): Promise<void> {
  await mkdir(path.join(root, path.dirname(TABLE_FILE)), { recursive: true });
  const body = rows.map(
    (row) => `  { id: ${JSON.stringify(row.id)}, target: ${JSON.stringify(row.target)} },`,
  );
  await writeFile(
    path.join(root, TABLE_FILE),
    `export const ENGINE_ENTRY_ROWS: readonly { readonly id: string; readonly target: string }[] = [\n${body.join("\n")}\n];\n`,
  );
}

async function runScript(
  args: readonly string[],
): Promise<{ readonly code: number; readonly stderr: string }> {
  try {
    await run(process.execPath, [script, ...args]);
    return { code: 0, stderr: "" };
  } catch (error) {
    if (typeof error !== "object" || error === null) throw error;
    const code = "code" in error && typeof error.code === "number" ? error.code : -1;
    const stderr = "stderr" in error && typeof error.stderr === "string" ? error.stderr : "";
    return { code, stderr };
  }
}
