import { rm } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { checkPluginPackage, ConformanceErrorCodes } from "@gwenjs/plugin-conformance";
import type { ConformanceReport } from "@gwenjs/plugin-conformance";
import {
  editManifest,
  fixtureOpener,
  manifestExports,
  SLOW_TEST_MS,
  SNAPSHOT_FILE,
  writeDeep,
  writeSource,
} from "./helpers/fixture.js";
import type { Fixture } from "./helpers/fixture.js";

const openFixture = fixtureOpener();

const SURFACE_CHECKS = [
  "exports",
  "snapshot-values",
  "snapshot-types",
  "publint",
  "attw",
  "readme",
  "manifest",
];

/** The call a test file makes to replace a package, spelled so that this file holds no such call. */
const REPLACE_CALL = ["vi", "mock"].join(".");

/**
 * A package shaped like the gwen cli: a binary that imports `@gwenjs/app/resolve` and
 * `@gwenjs/vite`, keeps `@gwenjs/*` in `dependencies`, has no `gwen` block and no `./module`.
 * Each of the five plugin rules has one violation: imports, augment, hooks, test-mocks, peers.
 */
async function openCliShaped(): Promise<Fixture> {
  const fixture = await openFixture();
  await editManifest(fixture.root, (manifest) => {
    delete manifest.gwen;
    delete manifestExports(manifest)["./module"];
    manifest.dependencies = {
      "@gwenjs/app": "1.0.0",
      "@gwenjs/kit": "1.0.0",
      "@gwenjs/schema": "1.0.0",
      "@gwenjs/vite": "1.0.0",
    };
  });
  await writeSource(fixture.root, SNAPSHOT_FILE, '{".":{"values":["ready"],"types":[]}}\n');
  await writeDeep(
    fixture.root,
    "src/core/app-context.ts",
    'import { resolveConfig } from "@gwenjs/app/resolve";\nimport { defineGwenModule } from "@gwenjs/kit";\nexport const context = [resolveConfig, defineGwenModule];\n',
  );
  await writeDeep(
    fixture.root,
    "src/build.ts",
    'import { gwen } from "@gwenjs/vite";\nimport { emit } from "@gwenjs/core";\nexport const build = [gwen, emit];\nexport function announce(): void {\n  emit("cli:ready");\n}\n',
  );
  await writeDeep(
    fixture.root,
    "src/augment.d.ts",
    'declare module "@gwenjs/core" {\n  interface Extra {}\n}\nexport {};\n',
  );
  await writeDeep(
    fixture.root,
    "tests/unit/validation.test.ts",
    `import { resolveConfig } from "@gwenjs/app/resolve";\nimport { it } from "vitest";\n${REPLACE_CALL}("@gwenjs/kit", () => ({}));\nit("reads", () => resolveConfig);\n`,
  );
  return fixture;
}

function codes(report: ConformanceReport): string[] {
  return [...new Set(report.findings.map((finding) => finding.code as string))].sort();
}

describe("profile package", () => {
  it(
    "runs the checks of what the package ships and skips the plugin rules",
    { timeout: SLOW_TEST_MS },
    async () => {
      const fixture = await openFixture();

      const report = await checkPluginPackage({ root: fixture.root, profile: "package" });

      expect(report.checks).toEqual(SURFACE_CHECKS);
    },
  );

  it(
    "accepts a package that imports @gwenjs/app and @gwenjs/vite and keeps @gwenjs packages in dependencies",
    { timeout: SLOW_TEST_MS },
    async () => {
      const fixture = await openCliShaped();

      const asPlugin = await checkPluginPackage({ root: fixture.root, profile: "plugin" });
      const asPackage = await checkPluginPackage({ root: fixture.root, profile: "package" });

      // The same files are a plugin violation on every one of the five rules.
      expect(codes(asPlugin)).toEqual(
        expect.arrayContaining([
          ConformanceErrorCodes.AUGMENT_TARGET,
          ConformanceErrorCodes.HOOK_NAMESPACE_INVALID,
          ConformanceErrorCodes.IMPORT_FORBIDDEN_ENTRY,
          ConformanceErrorCodes.IMPORT_UNDECLARED,
          ConformanceErrorCodes.PEER_RANGE,
          ConformanceErrorCodes.TEST_MOCKS_FRAMEWORK,
        ]),
      );
      expect(asPackage.findings).toEqual([]);
    },
  );

  it(
    "still reports a snapshot drift and an absent LICENSE of a package that imports @gwenjs/app",
    { timeout: SLOW_TEST_MS },
    async () => {
      const fixture = await openCliShaped();
      await writeSource(fixture.root, SNAPSHOT_FILE, '{".":{"values":["gone"],"types":[]}}\n');
      await rm(path.join(fixture.root, "LICENSE"));

      const report = await checkPluginPackage({ root: fixture.root, profile: "package" });

      const found = codes(report);
      // The surface findings are still reported, and the plugin rules stay skipped.
      expect(found).toEqual(
        expect.arrayContaining([
          ConformanceErrorCodes.MANIFEST,
          ConformanceErrorCodes.SNAPSHOT_MISMATCH,
        ]),
      );
      for (const pluginCode of [
        ConformanceErrorCodes.AUGMENT_TARGET,
        ConformanceErrorCodes.HOOK_NAMESPACE_INVALID,
        ConformanceErrorCodes.IMPORT_FORBIDDEN_ENTRY,
        ConformanceErrorCodes.IMPORT_UNDECLARED,
        ConformanceErrorCodes.PEER_RANGE,
        ConformanceErrorCodes.TEST_MOCKS_FRAMEWORK,
      ]) {
        expect(found).not.toContain(pluginCode);
      }
    },
  );
});
