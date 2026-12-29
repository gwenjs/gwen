import { mkdir, readdir, symlink } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { checkPluginPackage } from "@gwenjs/plugin-conformance";
import type { ConformanceFinding, ConformanceReport } from "@gwenjs/plugin-conformance";
import {
  editManifest,
  fixtureOpener,
  installKit,
  manifestExports,
  SLOW_TEST_MS,
  withPrivateTmpdir,
  writeDeep,
  writeInstalledPackage,
} from "./helpers/fixture.js";

const openFixture = fixtureOpener();

const CODE: string = "CONFORMANCE:MODULE_TYPES";
const OPTIONS = "interface Opt {\n  size?: number;\n}\n";
const KIT = 'import type { GwenModuleFactory } from "@gwenjs/kit/module";\n';
/** Line of the `./module` key in the fixture `package.json`. */
const MODULE_LINE = 12;

function declarations(body: string, factory: string): string {
  return `${KIT}${body}declare const _default: ${factory};\nexport default _default;\n`;
}

/** The clean fixture with these declaration files of `./module`. */
async function openPlugin(files: Readonly<Record<string, string>>): Promise<string> {
  const { root } = await openFixture();
  for (const [name, body] of Object.entries(files)) await writeDeep(root, `dist/${name}`, body);
  return root;
}

/** {@link openPlugin} with `@gwenjs/kit` installed, checked with profile `plugin`. */
async function report(files: Readonly<Record<string, string>>): Promise<ConformanceReport> {
  const root = await openPlugin(files);
  await installKit(root);
  return checkPluginPackage({ root, profile: "plugin" });
}

/**
 * {@link report} with a peer that declares `Opt`, installed as pnpm does: its real path is under
 * `node_modules/.pnpm`.
 */
async function reportWithPeer(): Promise<ConformanceReport> {
  const root = await openPlugin({
    "module.d.ts": declarations(
      'import type { Opt } from "@fixture/options";\n',
      "GwenModuleFactory<Opt>",
    ),
  });
  await installKit(root);
  const store = path.join(root, "node_modules/.pnpm/@fixture+options@1.0.0");
  await writeInstalledPackage(store, "@fixture/options", { types: "./index.d.ts" });
  await writeDeep(store, "node_modules/@fixture/options/index.d.ts", `export ${OPTIONS}`);
  await mkdir(path.join(root, "node_modules/@fixture"), { recursive: true });
  await symlink(
    path.join(store, "node_modules/@fixture/options"),
    path.join(root, "node_modules/@fixture/options"),
    "junction",
  );
  await editManifest(root, (manifest) => {
    manifest.peerDependencies = { "@fixture/options": "^1.0.0" };
  });
  return checkPluginPackage({ root, profile: "plugin" });
}

function moduleTypesOf(found: ConformanceReport): ConformanceFinding[] {
  return found.findings.filter((finding) => String(finding.code) === CODE);
}

const UNNAMEABLE = {
  "module.d.ts": declarations(OPTIONS, "GwenModuleFactory<Opt>"),
};

describe("module-types check", () => {
  it("names the unnamed type", { timeout: SLOW_TEST_MS }, async () => {
    const chunked = await report({
      "module.d.ts": declarations(
        'import type { Opt } from "./opt.js";\n',
        "GwenModuleFactory<Opt>",
      ),
      "opt.d.ts": `export ${OPTIONS}`,
    });
    const local = await report(UNNAMEABLE);
    const two = await report({
      "module.d.ts": declarations(
        'import type { One, Two } from "./opt.js";\n',
        "GwenModuleFactory<One | Two>",
      ),
      "opt.d.ts": "export interface One {\n  a?: 1;\n}\nexport interface Two {\n  b?: 2;\n}\n",
    });

    for (const [found, diagnostic] of [
      [chunked, "TS2883"],
      [local, "TS4023"],
    ] as const) {
      const findings = moduleTypesOf(found);
      expect(findings.map(({ file, line }) => ({ file, line }))).toEqual([
        { file: "package.json", line: MODULE_LINE },
      ]);
      const message = findings[0]?.message;
      expect(message).toContain('"@fixture/good-plugin/module"');
      expect(message).toContain('"Opt"');
      expect(message).toContain(diagnostic);
    }
    const names = moduleTypesOf(two).map(({ message }) => /"(One|Two)"/.exec(message)?.[1]);
    expect(names.sort()).toEqual(["One", "Two"]);
  });

  it("accepts nameable types", { timeout: SLOW_TEST_MS }, async () => {
    const exported = await report({
      "module.d.ts": declarations(`export ${OPTIONS}`, "GwenModuleFactory<Opt>"),
    });
    const bare = await report({ "module.d.ts": declarations("", "GwenModuleFactory") });

    for (const found of [exported, bare, await reportWithPeer()]) {
      expect(found.checks).toContain("module-types");
      expect(moduleTypesOf(found)).toEqual([]);
    }
  });

  it("runs module types only on clean exports", { timeout: SLOW_TEST_MS }, async () => {
    const clean = await openPlugin(UNNAMEABLE);
    const broken = await openPlugin(UNNAMEABLE);
    await installKit(clean);
    await installKit(broken);
    await editManifest(broken, (manifest) => {
      manifestExports(manifest)["./gone"] = { import: "./dist/gone.js" };
    });
    const before = await readdir(clean, { recursive: true });

    const [ran, left] = await withPrivateTmpdir(async (dir) => {
      const found = await checkPluginPackage({ root: clean, profile: "plugin" });
      const scratch = await readdir(dir);
      return [found, scratch.filter((name) => name.startsWith("gwen-conformance-"))] as const;
    });
    const skipped = [
      await checkPluginPackage({ root: broken, profile: "plugin" }),
      await checkPluginPackage({ root: clean, profile: "package" }),
    ];

    expect(moduleTypesOf(ran)).toHaveLength(1);
    expect(left).toEqual([]);
    expect(await readdir(clean, { recursive: true })).toEqual(before);
    for (const found of skipped) {
      expect(found.checks).not.toContain("module-types");
      expect(moduleTypesOf(found)).toEqual([]);
    }
  });
});
