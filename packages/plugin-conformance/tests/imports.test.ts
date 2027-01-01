import { chmod, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { checkPluginPackage, ConformanceErrorCodes } from "@gwenjs/plugin-conformance";
import type { ConformanceFinding, ConformanceReport } from "@gwenjs/plugin-conformance";
import { indexJson } from "../src/json.js";
import { installBase } from "./helpers/extension.js";
import {
  declarePeers,
  editManifest,
  fixtureOpener,
  goodPluginRoot,
  importLines,
  SLOW_TEST_MS,
  writeDeep,
  writeInstalledPackage,
  writeSource,
} from "./helpers/fixture.js";

const openFixture = fixtureOpener();

/** A directory mode 000 stays readable for root, and Windows has no such mode. */
const CAN_LOCK_DIRECTORY = process.platform !== "win32" && process.getuid?.() !== 0;

const ALL_CHECKS = [
  "exports",
  "snapshot-values",
  "snapshot-types",
  "publint",
  "attw",
  "readme",
  "imports",
  "augment",
  "hooks",
  "test-mocks",
  "peers",
  "side-effects",
  "module-types",
  "compiled",
  "free-names",
  "manifest",
];

const BUILD_IMPORT = 'import { gwen } from "@gwenjs/vite";\nexport { gwen };\n';
const LAZY_BUILD_IMPORT = 'export const lazy = () => import("@gwenjs/vite");\n';
const CONFIG_IMPORT = 'import { defineConfig } from "@gwenjs/app";\nexport { defineConfig };\n';

/** The two packages that a bundle proof builds with, declared in `devDependencies` as a plugin does. */
async function declareBuildTools(root: string): Promise<void> {
  await editManifest(root, (manifest) => {
    manifest.devDependencies = { "@gwenjs/app": "1.0.0", "@gwenjs/vite": "1.0.0" };
  });
}

function importFindings(report: ConformanceReport): ConformanceFinding[] {
  return report.findings.filter((finding) => finding.code.startsWith("CONFORMANCE:IMPORT_"));
}

/** `<code> <file>:<line>` of each import finding, in report order. */
function sites(report: ConformanceReport): string[] {
  return importFindings(report).map((finding) => {
    const code: string = finding.code;
    return `${code.replace("CONFORMANCE:", "")} ${finding.file}:${finding.line}`;
  });
}

async function checkCopy(
  edit: (root: string) => Promise<void>,
  profile: "plugin" | "package" = "plugin",
): Promise<ConformanceReport> {
  const fixture = await openFixture();
  await edit(fixture.root);
  const report = await checkPluginPackage({ root: fixture.root, profile });
  expect(report.checks).toContain("imports");
  return report;
}

function only(report: ConformanceReport): ConformanceFinding {
  const [first, ...rest] = importFindings(report);
  expect(rest).toEqual([]);
  if (first === undefined) throw new Error("expected one import finding, got none");
  return first;
}

describe("imports check", () => {
  it(
    "reports an import of @gwenjs/core/internal with its file and line",
    { timeout: SLOW_TEST_MS },
    async () => {
      const report = await checkCopy((root) =>
        writeSource(
          root,
          "src/a.ts",
          '// header\nexport const marker = 1;\nimport { engineInternals } from "@gwenjs/core/internal";\nexport { engineInternals };\n',
        ),
      );
      const finding = only(report);
      expect(finding.code).toBe(ConformanceErrorCodes.IMPORT_INTERNAL);
      expect(finding.file).toBe("src/a.ts");
      expect(finding.line).toBe(3);
      expect(finding.message).toContain("@gwenjs/core/internal");
      expect(finding.message.startsWith("[")).toBe(false);
      expect(finding.hint.length).toBeGreaterThan(0);
      expect(report.findings).toHaveLength(1);
    },
  );

  it("reports an internal specifier bundled into dist", { timeout: SLOW_TEST_MS }, async () => {
    const report = await checkCopy((root) =>
      writeSource(
        root,
        "dist/index.js",
        'export const ready = true;\nexport const lazy = () => import("@gwenjs/core/internal");\n',
      ),
    );
    expect(sites(report)).toEqual(["IMPORT_INTERNAL dist/index.js:2"]);
  });

  it("reports an import of another plugin package", { timeout: SLOW_TEST_MS }, async () => {
    const report = await checkCopy((root) =>
      writeSource(root, "src/a.ts", 'export { useInput } from "@gwenjs/input";\n'),
    );
    const finding = only(report);
    expect(finding.code).toBe(ConformanceErrorCodes.IMPORT_FOREIGN_PLUGIN);
    expect(finding.file).toBe("src/a.ts");
    expect(finding.line).toBe(1);
    expect(finding.message).toContain("@gwenjs/input");
  });

  it(
    "reports a third-party package that peers on @gwenjs/core as another plugin",
    { timeout: SLOW_TEST_MS },
    async () => {
      const report = await checkCopy(async (root) => {
        await writeInstalledPackage(root, "lib-plugin", {
          peerDependencies: { "@gwenjs/core": "*" },
        });
        await writeInstalledPackage(root, "lib-plain", { dependencies: { left: "1.0.0" } });
        await writeSource(
          root,
          "src/a.ts",
          'import { a } from "lib-plugin/sub";\nimport { b } from "lib-plain";\nexport { a, b };\n',
        );
      });
      expect(sites(report)).toEqual(["IMPORT_FOREIGN_PLUGIN src/a.ts:1"]);
      expect(importFindings(report)[0]?.message).toContain("lib-plugin");
    },
  );

  it(
    "reports a third-party package of type plugin found above the root",
    { timeout: SLOW_TEST_MS },
    async () => {
      const fixture = await openFixture();
      const parent = path.dirname(fixture.root);
      await writeInstalledPackage(parent, "lib-up", { gwen: { type: "plugin" } });
      await writeSource(fixture.root, "src/a.ts", 'export { a } from "lib-up";\n');
      const report = await checkPluginPackage({ root: fixture.root, profile: "plugin" });
      expect(sites(report)).toEqual(["IMPORT_FOREIGN_PLUGIN src/a.ts:1"]);
    },
  );

  it(
    "accepts <base>/extension of a package listed in gwen.extends",
    { timeout: SLOW_TEST_MS * 2 },
    async () => {
      const report = await checkCopy(async (root) => {
        await editManifest(root, (manifest) => {
          manifest.name = "community-plugin";
          manifest.gwen = { type: "plugin", extends: ["@gwenjs/camera2d"] };
          manifest.peerDependencies = { "@gwenjs/camera2d": "^1.0.0" };
          manifest.devDependencies = { "@gwenjs/camera2d": "1.0.0" };
        });
        await installBase(root, "fixture-base", "@gwenjs/camera2d");
        await writeSource(
          root,
          "src/a.ts",
          'export { cameraExtension } from "@gwenjs/camera2d/extension";\n',
        );
      });
      expect(report.checks).toEqual(ALL_CHECKS);
      expect(report.findings).toEqual([]);
      let bareExtendsLine = 1;
      const bare = await checkCopy(async (root) => {
        await editManifest(root, (manifest) => {
          manifest.name = "community-plugin";
          manifest.gwen = { type: "plugin", extends: ["@gwenjs/camera2d"] };
        });
        await writeSource(
          root,
          "src/a.ts",
          'export { cameraExtension } from "@gwenjs/camera2d/extension";\n',
        );
        const text = await readFile(path.join(root, "package.json"), "utf8");
        const line = indexJson(text).valueLine(["gwen", "extends", "0"]);
        if (line === undefined) {
          throw new Error("gwen.extends[0] has no value line");
        }
        bareExtendsLine = line;
      });
      const extensionPeers = bare.findings.filter((finding) => {
        const code: string = finding.code;
        return code === "CONFORMANCE:EXTENSION_PEER";
      });
      expect(
        extensionPeers.map((finding) => {
          const code: string = finding.code;
          return {
            code,
            file: finding.file,
            line: finding.line,
            message: finding.message,
          };
        }),
      ).toEqual([
        {
          code: "CONFORMANCE:EXTENSION_PEER",
          file: "package.json",
          line: bareExtendsLine,
          message: 'base "@gwenjs/camera2d" is listed in gwen.extends but not in peerDependencies',
        },
      ]);
      const peerFinding = extensionPeers[0];
      if (peerFinding === undefined) {
        throw new Error("expected one CONFORMANCE:EXTENSION_PEER finding");
      }
      expect(peerFinding.hint.length).toBeGreaterThan(0);
    },
  );

  it("reports the same import without gwen.extends", { timeout: SLOW_TEST_MS }, async () => {
    const report = await checkCopy(async (root) => {
      await editManifest(root, (manifest) => {
        manifest.name = "community-plugin";
      });
      await writeSource(
        root,
        "src/a.ts",
        'export { cameraExtension } from "@gwenjs/camera2d/extension";\n',
      );
    });
    expect(sites(report)).toEqual(["IMPORT_FOREIGN_PLUGIN src/a.ts:1"]);
  });

  it(
    "never grants the gwen.extends exception to an official package",
    { timeout: SLOW_TEST_MS },
    async () => {
      const report = await checkCopy(async (root) => {
        await editManifest(root, (manifest) => {
          manifest.name = "@gwenjs/official-plugin";
          manifest.gwen = { type: "plugin", extends: ["@gwenjs/camera2d"] };
        });
        await writeSource(
          root,
          "src/a.ts",
          'export { cameraExtension } from "@gwenjs/camera2d/extension";\n',
        );
      });
      expect(sites(report)).toEqual(["IMPORT_FOREIGN_PLUGIN src/a.ts:1"]);
    },
  );

  it(
    "reports cameraPathStore imported from the camera-core root",
    { timeout: SLOW_TEST_MS },
    async () => {
      const report = await checkCopy(async (root) => {
        await declarePeers(root, ["@gwenjs/camera-core"]);
        await writeSource(
          root,
          "src/a.ts",
          'import { CameraCorePlugin, cameraPathStore } from "@gwenjs/camera-core";\nexport { CameraCorePlugin, cameraPathStore };\n',
        );
      });
      const finding = only(report);
      expect(finding.code).toBe(ConformanceErrorCodes.IMPORT_NOT_PUBLIC);
      expect(finding.file).toBe("src/a.ts");
      expect(finding.line).toBe(1);
      expect(finding.message).toContain("cameraPathStore");
      expect(finding.message).toContain("@gwenjs/camera-core");
    },
  );

  it(
    "reports a namespace import whose accessed property is not public",
    { timeout: SLOW_TEST_MS },
    async () => {
      const report = await checkCopy(async (root) => {
        await declarePeers(root, ["@gwenjs/core"]);
        await writeSource(
          root,
          "src/a.ts",
          [
            'import * as core from "@gwenjs/core";',
            "export const fine = core.createEngine;",
            "export const bad = core.notPublic;",
            'export const worse = core["alsoNotPublic"];',
            "export type Typed = core.NotPublicType;",
            "",
          ].join("\n"),
        );
      });
      expect(sites(report)).toEqual([
        "IMPORT_NOT_PUBLIC src/a.ts:3",
        "IMPORT_NOT_PUBLIC src/a.ts:4",
        "IMPORT_NOT_PUBLIC src/a.ts:5",
      ]);
      const names = importFindings(report).map((finding) => finding.message);
      expect(names[0]).toContain("notPublic");
      expect(names[1]).toContain("alsoNotPublic");
      expect(names[2]).toContain("NotPublicType");
    },
  );

  it(
    "reports @gwenjs/core/testing in src and accepts it in tests",
    { timeout: SLOW_TEST_MS },
    async () => {
      const text =
        'import { createRealEngine } from "@gwenjs/core/testing";\nexport { createRealEngine };\n';
      const report = await checkCopy(async (root) => {
        await declarePeers(root, ["@gwenjs/core"]);
        await writeSource(root, "src/a.ts", text);
        await writeSource(root, "src/b.test.ts", text);
        await writeDeep(root, "tests/c.ts", text);
      });
      const finding = only(report);
      expect(finding.code).toBe(ConformanceErrorCodes.IMPORT_FORBIDDEN_ENTRY);
      expect(finding.file).toBe("src/a.ts");
      expect(finding.line).toBe(1);
      expect(finding.message).toContain("@gwenjs/core/testing");
    },
  );

  it(
    "accepts startScenes from @gwenjs/core/testing in a test file and reports it in src",
    { timeout: SLOW_TEST_MS },
    async () => {
      const text = 'import { startScenes } from "@gwenjs/core/testing";\nexport { startScenes };\n';
      const report = await checkCopy(async (root) => {
        await declarePeers(root, ["@gwenjs/core"]);
        await writeSource(root, "src/a.ts", text);
        await writeSource(root, "src/b.test.ts", text);
        await writeDeep(root, "tests/c.ts", text);
      });
      const finding = only(report);
      expect(finding.code).toBe(ConformanceErrorCodes.IMPORT_FORBIDDEN_ENTRY);
      expect(finding.file).toBe("src/a.ts");
      expect(finding.line).toBe(1);
    },
  );

  it(
    "accepts hotReplaceScene from @gwenjs/core/testing in a test file and still refuses @gwenjs/core/hmr",
    { timeout: SLOW_TEST_MS },
    async () => {
      const from = (entry: string): string =>
        `import { hotReplaceScene } from "${entry}";\nexport { hotReplaceScene };\n`;
      const report = await checkCopy(async (root) => {
        await declarePeers(root, ["@gwenjs/core"]);
        await writeSource(root, "src/a.test.ts", from("@gwenjs/core/testing"));
        await writeDeep(root, "tests/b.ts", from("@gwenjs/core/hmr"));
      });
      expect(sites(report)).toEqual(["IMPORT_DEEP tests/b.ts:1"]);
    },
  );

  it(
    "reports @gwenjs/core/dist/index.js and a relative path leaving the root",
    { timeout: SLOW_TEST_MS },
    async () => {
      const report = await checkCopy(async (root) => {
        await writeSource(
          root,
          "src/a.ts",
          [
            'import { a } from "@gwenjs/core/dist/index.js";',
            'import { b } from "../../outside.js";',
            'import { c } from "./local.js";',
            'import d from "../package.json";',
            "export { a, b, c, d };",
            "",
          ].join("\n"),
        );
      });
      expect(sites(report)).toEqual(["IMPORT_DEEP src/a.ts:1", "IMPORT_DEEP src/a.ts:2"]);
    },
  );

  it(
    "reports a dist path of another plugin as deep, not as foreign",
    { timeout: SLOW_TEST_MS },
    async () => {
      const report = await checkCopy((root) =>
        writeSource(root, "src/a.ts", 'export { a } from "@gwenjs/input/dist/index.js";\n'),
      );
      expect(sites(report)).toEqual(["IMPORT_DEEP src/a.ts:1"]);
    },
  );

  it(
    "reports an unknown subpath of a framework package as deep",
    { timeout: SLOW_TEST_MS },
    async () => {
      const report = await checkCopy(async (root) => {
        await declarePeers(root, ["@gwenjs/core"]);
        await writeSource(root, "src/a.ts", 'export { a } from "@gwenjs/core/nope";\n');
      });
      expect(sites(report)).toEqual(["IMPORT_DEEP src/a.ts:1"]);
    },
  );

  it(
    "reports an @gwenjs import missing from peerDependencies",
    { timeout: SLOW_TEST_MS },
    async () => {
      const report = await checkCopy(async (root) => {
        await editManifest(root, (manifest) => {
          manifest.devDependencies = { "@gwenjs/kit": "*" };
        });
        await writeSource(
          root,
          "src/a.ts",
          'import { useLogger } from "@gwenjs/kit";\nexport { useLogger };\n',
        );
        await writeDeep(
          root,
          "tests/b.test.ts",
          'import { useLogger } from "@gwenjs/kit";\nexport { useLogger };\n',
        );
      });
      const finding = only(report);
      expect(finding.code).toBe(ConformanceErrorCodes.IMPORT_UNDECLARED);
      expect(finding.file).toBe("src/a.ts");
      expect(finding.line).toBe(1);
      expect(finding.message).toContain("@gwenjs/kit");
      expect(finding.message).toContain("peerDependencies");
    },
  );

  it(
    "reports one finding per line that imports an undeclared framework package",
    { timeout: SLOW_TEST_MS },
    async () => {
      const report = await checkCopy((root) =>
        writeSource(
          root,
          "src/a.ts",
          'import { useLogger } from "@gwenjs/kit";\nexport { definePlugin } from "@gwenjs/kit/plugin";\nexport { useLogger };\n',
        ),
      );
      expect(sites(report)).toEqual([
        "IMPORT_UNDECLARED src/a.ts:1",
        "IMPORT_UNDECLARED src/a.ts:2",
      ]);
    },
  );

  it(
    "reports a default import of an entry without a default export",
    { timeout: SLOW_TEST_MS },
    async () => {
      const report = await checkCopy(async (root) => {
        await declarePeers(root, ["@gwenjs/core"]);
        await writeSource(root, "src/a.ts", 'import core from "@gwenjs/core";\nexport { core };\n');
      });
      expect(sites(report)).toEqual(["IMPORT_NOT_PUBLIC src/a.ts:1"]);
      expect(importFindings(report)[0]?.message).toContain("default");
    },
  );

  it("accepts a module entry through its default export", { timeout: SLOW_TEST_MS }, async () => {
    const report = await checkCopy(async (root) => {
      await declarePeers(root, ["@gwenjs/core", "@gwenjs/renderer-core"]);
      await writeSource(
        root,
        "src/a.ts",
        [
          'import systemModule from "@gwenjs/core/system/module";',
          'import rendererModule from "@gwenjs/renderer-core/module";',
          "export { systemModule, rendererModule };",
          "",
        ].join("\n"),
      );
    });
    expect(importFindings(report)).toEqual([]);
  });

  it(
    "reports an app, vite or physics package as a forbidden entry",
    { timeout: SLOW_TEST_MS },
    async () => {
      const report = await checkCopy((root) =>
        writeSource(
          root,
          "src/a.ts",
          [
            'import { defineConfig } from "@gwenjs/app";',
            'import { gwen } from "@gwenjs/vite";',
            'import { usePhysics2D } from "@gwenjs/physics2d";',
            "export { defineConfig, gwen, usePhysics2D };",
            "",
          ].join("\n"),
        ),
      );
      expect(sites(report)).toEqual([
        "IMPORT_FORBIDDEN_ENTRY src/a.ts:1",
        "IMPORT_FORBIDDEN_ENTRY src/a.ts:2",
        "IMPORT_FORBIDDEN_ENTRY src/a.ts:3",
      ]);
    },
  );

  it(
    "accepts @gwenjs/app and @gwenjs/vite in test files when devDependencies declares them",
    { timeout: SLOW_TEST_MS },
    async () => {
      const report = await checkCopy(async (root) => {
        await declareBuildTools(root);
        await writeDeep(root, "tests/bundle.test.ts", BUILD_IMPORT + LAZY_BUILD_IMPORT);
        await writeDeep(root, "tests/fixtures/app/gwen.config.ts", CONFIG_IMPORT);
        await writeSource(root, "src/b.test.ts", BUILD_IMPORT);
      });
      expect(sites(report)).toEqual([]);
    },
  );

  it(
    "keeps reporting @gwenjs/app and @gwenjs/vite in src when devDependencies declares them",
    { timeout: SLOW_TEST_MS },
    async () => {
      const report = await checkCopy(async (root) => {
        await declareBuildTools(root);
        await writeSource(root, "src/a.ts", BUILD_IMPORT + CONFIG_IMPORT);
        await writeDeep(root, "tests/bundle.test.ts", BUILD_IMPORT + CONFIG_IMPORT);
      });
      expect(sites(report)).toEqual([
        "IMPORT_FORBIDDEN_ENTRY src/a.ts:1",
        "IMPORT_FORBIDDEN_ENTRY src/a.ts:3",
      ]);
      expect(importFindings(report)[0]?.hint).toContain("framework entries a plugin may import");
    },
  );

  it(
    "reports @gwenjs/app in a test file when only dependencies and peerDependencies declare it",
    { timeout: SLOW_TEST_MS },
    async () => {
      const report = await checkCopy(async (root) => {
        await editManifest(root, (manifest) => {
          manifest.devDependencies = { "@gwenjs/vite": "1.0.0" };
          manifest.peerDependencies = { "@gwenjs/app": "^1.0.0" };
          manifest.dependencies = { "@gwenjs/app": "1.0.0" };
        });
        await writeDeep(root, "tests/bundle.test.ts", BUILD_IMPORT + CONFIG_IMPORT);
      });
      expect(sites(report)).toEqual(["IMPORT_FORBIDDEN_ENTRY tests/bundle.test.ts:3"]);
      expect(importFindings(report)[0]?.hint).toContain("devDependencies");
    },
  );

  it(
    "reports a subpath of @gwenjs/app and @gwenjs/vite and any other forbidden package in test files",
    { timeout: SLOW_TEST_MS },
    async () => {
      const report = await checkCopy(async (root) => {
        await declareBuildTools(root);
        await editManifest(root, (manifest) => {
          manifest.devDependencies = { ...manifest.devDependencies, "@gwenjs/physics2d": "1.0.0" };
        });
        await writeDeep(
          root,
          "tests/bundle.test.ts",
          [
            BUILD_IMPORT,
            'export { x } from "@gwenjs/vite/scanners";\n',
            'export { y } from "@gwenjs/app/resolve";\n',
            'export { usePhysics2D } from "@gwenjs/physics2d";\n',
            'export { z } from "@gwenjs/vite/internal";\n',
          ].join(""),
        );
      });
      expect(sites(report)).toEqual([
        "IMPORT_FORBIDDEN_ENTRY tests/bundle.test.ts:3",
        "IMPORT_FORBIDDEN_ENTRY tests/bundle.test.ts:4",
        "IMPORT_FORBIDDEN_ENTRY tests/bundle.test.ts:5",
        "IMPORT_INTERNAL tests/bundle.test.ts:6",
      ]);
    },
  );

  it(
    "reports nothing in any check for a plugin whose bundle proof builds with @gwenjs/vite",
    { timeout: SLOW_TEST_MS },
    async () => {
      const report = await checkCopy(async (root) => {
        await declareBuildTools(root);
        await writeDeep(root, "tests/bundle.test.ts", BUILD_IMPORT);
        await writeDeep(root, "tests/fixtures/app/gwen.config.ts", CONFIG_IMPORT);
        await writeDeep(
          root,
          "tests/fixtures/app/src/scenes/main.ts",
          'import { name } from "@fixture/good-plugin";\nexport { name };\n',
        );
      });
      expect(report.checks).toEqual(ALL_CHECKS);
      expect(report.findings).toEqual([]);
    },
  );

  it(
    "reads export-from, type-only, dynamic, require and import-equals specifiers",
    { timeout: SLOW_TEST_MS },
    async () => {
      const report = await checkCopy(async (root) => {
        await declarePeers(root, ["@gwenjs/kit"]);
        await writeSource(
          root,
          "src/a.ts",
          [
            'export { missingA } from "@gwenjs/kit";',
            'import type { MissingB } from "@gwenjs/kit";',
            'export const lazy = () => import("@gwenjs/core/internal");',
            'export const loaded = require("@gwenjs/core/internal");',
            'import legacy = require("@gwenjs/core/internal");',
            'export type Shape = import("@gwenjs/kit").MissingC;',
            "export { legacy, type MissingB };",
            "",
          ].join("\n"),
        );
      });
      expect(sites(report)).toEqual([
        "IMPORT_NOT_PUBLIC src/a.ts:1",
        "IMPORT_NOT_PUBLIC src/a.ts:2",
        "IMPORT_INTERNAL src/a.ts:3",
        "IMPORT_INTERNAL src/a.ts:4",
        "IMPORT_INTERNAL src/a.ts:5",
        "IMPORT_NOT_PUBLIC src/a.ts:6",
      ]);
    },
  );

  it("accepts the package's own name and subpaths", { timeout: SLOW_TEST_MS }, async () => {
    const report = await checkCopy(async (root) => {
      await editManifest(root, (manifest) => {
        manifest.name = "@gwenjs/official-plugin";
      });
      await writeSource(
        root,
        "src/a.ts",
        'export { ready } from "@gwenjs/official-plugin";\nexport { x } from "@gwenjs/official-plugin/internal";\n',
      );
    });
    expect(importFindings(report)).toEqual([]);
  });

  it("reports the same specifier in src and in tests", { timeout: SLOW_TEST_MS }, async () => {
    const text = 'import { x } from "@gwenjs/core/internal";\nexport { x };\n';
    const report = await checkCopy(async (root) => {
      await writeSource(root, "src/a.ts", text);
      await writeDeep(root, "tests/a.test.ts", text);
    });
    expect(sites(report)).toEqual([
      "IMPORT_INTERNAL src/a.ts:1",
      "IMPORT_INTERNAL tests/a.test.ts:1",
    ]);
  });

  it(
    "does not accept a framework package that is only in dependencies",
    { timeout: SLOW_TEST_MS },
    async () => {
      const report = await checkCopy(async (root) => {
        await editManifest(root, (manifest) => {
          manifest.dependencies = { "@gwenjs/kit": "*" };
        });
        await writeSource(
          root,
          "src/a.ts",
          'import { useLogger } from "@gwenjs/kit";\nexport { useLogger };\n',
        );
      });
      expect(sites(report)).toEqual(["IMPORT_UNDECLARED src/a.ts:1"]);
    },
  );

  it(
    "reads the imports of a test file outside src and tests",
    { timeout: SLOW_TEST_MS },
    async () => {
      const report = await checkCopy(async (root) => {
        await declarePeers(root, ["@gwenjs/core"]);
        await writeDeep(
          root,
          "e2e/a.test.ts",
          'import { x } from "@gwenjs/core/internal";\nimport { createRealEngine } from "@gwenjs/core/testing";\nexport { x, createRealEngine };\n',
        );
      });
      expect(sites(report)).toEqual(["IMPORT_INTERNAL e2e/a.test.ts:1"]);
    },
  );

  it(
    "ignores a script outside src that is not a test file",
    { timeout: SLOW_TEST_MS },
    async () => {
      const report = await checkCopy((root) =>
        writeDeep(root, "scripts/a.ts", 'export { x } from "@gwenjs/core/internal";\n'),
      );
      expect(importFindings(report)).toEqual([]);
    },
  );

  it("skips a declaration file of src", { timeout: SLOW_TEST_MS }, async () => {
    const report = await checkCopy((root) =>
      writeSource(root, "src/types.d.ts", 'export { x } from "@gwenjs/core/internal";\n'),
    );
    expect(importFindings(report)).toEqual([]);
  });

  it(
    "reads .mjs and .d.ts files of dist and only their internal specifiers",
    { timeout: SLOW_TEST_MS },
    async () => {
      const report = await checkCopy(async (root) => {
        await writeSource(
          root,
          "dist/index.js",
          [
            'export { createEngine } from "@gwenjs/core";',
            'export { a } from "@gwenjs/core/testing";',
            'export { b } from "../../outside.js";',
            'export { c } from "lib-plain";',
            "",
          ].join("\n"),
        );
        await writeDeep(root, "dist/chunk.mjs", 'export * from "@gwenjs/core/internal";\n');
        await writeDeep(
          root,
          "dist/types/a.d.ts",
          'export type Shape = import("@gwenjs/core/wasm/glue").Glue;\n',
        );
        await writeDeep(root, "dist/notes.txt", 'import "@gwenjs/core/internal"\n');
      });
      expect(sites(report)).toEqual([
        "IMPORT_INTERNAL dist/chunk.mjs:1",
        "IMPORT_INTERNAL dist/types/a.d.ts:1",
      ]);
    },
  );

  it(
    "accepts the plugin-conformance entries in a test file and reports them in src",
    { timeout: SLOW_TEST_MS },
    async () => {
      const report = await checkCopy(async (root) => {
        await editManifest(root, (manifest) => {
          manifest.devDependencies = { "@gwenjs/plugin-conformance": "*" };
        });
        await writeSource(
          root,
          "src/a.ts",
          'export { describePluginConformance } from "@gwenjs/plugin-conformance/vitest";\n',
        );
        await writeDeep(
          root,
          "tests/plugin.conformance.test.ts",
          [
            'import { describePluginConformance } from "@gwenjs/plugin-conformance/vitest";',
            'import { runComposableSurfaceSuite } from "@gwenjs/plugin-conformance";',
            'import { runPluginConformance } from "@gwenjs/plugin-conformance/runtime";',
            "export { describePluginConformance, runComposableSurfaceSuite, runPluginConformance };",
            "",
          ].join("\n"),
        );
      });
      expect(sites(report)).toEqual(["IMPORT_FOREIGN_PLUGIN src/a.ts:1"]);
    },
  );

  it(
    "reports a plugin-conformance entry that a test file does not declare",
    { timeout: SLOW_TEST_MS },
    async () => {
      const report = await checkCopy((root) =>
        writeDeep(
          root,
          "tests/plugin.conformance.test.ts",
          [
            'import { describePluginConformance } from "@gwenjs/plugin-conformance/vitest";',
            'import { runComposableSurfaceSuite } from "@gwenjs/plugin-conformance";',
            'import { runPluginConformance } from "@gwenjs/plugin-conformance/runtime";',
            "export { describePluginConformance, runComposableSurfaceSuite, runPluginConformance };",
            "",
          ].join("\n"),
        ),
      );
      expect(sites(report)).toEqual([
        "IMPORT_UNDECLARED tests/plugin.conformance.test.ts:1",
        "IMPORT_UNDECLARED tests/plugin.conformance.test.ts:2",
        "IMPORT_UNDECLARED tests/plugin.conformance.test.ts:3",
      ]);
      expect(importFindings(report)[0]?.message).toContain("@gwenjs/plugin-conformance");
    },
  );

  it(
    "reports another subpath of plugin-conformance in a test file as deep",
    { timeout: SLOW_TEST_MS },
    async () => {
      const report = await checkCopy(async (root) => {
        await editManifest(root, (manifest) => {
          manifest.devDependencies = { "@gwenjs/plugin-conformance": "*" };
        });
        await writeDeep(
          root,
          "tests/a.test.ts",
          'import { x } from "@gwenjs/plugin-conformance/nope";\nexport { x };\n',
        );
      });
      expect(sites(report)).toEqual(["IMPORT_DEEP tests/a.test.ts:1"]);
    },
  );

  it(
    "reports an internal entry even when its package is listed in gwen.extends",
    { timeout: SLOW_TEST_MS },
    async () => {
      const report = await checkCopy(async (root) => {
        await editManifest(root, (manifest) => {
          manifest.name = "community-plugin";
          manifest.gwen = { type: "plugin", extends: ["@gwenjs/core/internal"] };
        });
        await writeSource(
          root,
          "src/a.ts",
          'export { x } from "@gwenjs/core/internal/extension";\n',
        );
      });
      expect(sites(report)).toEqual(["IMPORT_INTERNAL src/a.ts:1"]);
    },
  );

  it(
    "reports the extension of a framework package as deep even when it is listed in gwen.extends",
    { timeout: SLOW_TEST_MS },
    async () => {
      const report = await checkCopy(async (root) => {
        await editManifest(root, (manifest) => {
          manifest.name = "community-plugin";
          manifest.gwen = { type: "plugin", extends: ["@gwenjs/core"] };
        });
        await writeSource(root, "src/a.ts", 'export { x } from "@gwenjs/core/extension";\n');
      });
      expect(sites(report)).toEqual(["IMPORT_DEEP src/a.ts:1"]);
    },
  );

  it(
    "reports the extension of a forbidden package even when it is listed in gwen.extends",
    { timeout: SLOW_TEST_MS },
    async () => {
      const report = await checkCopy(async (root) => {
        await editManifest(root, (manifest) => {
          manifest.name = "community-plugin";
          manifest.gwen = { type: "plugin", extends: ["@gwenjs/physics2d"] };
        });
        await writeSource(root, "src/a.ts", 'export { x } from "@gwenjs/physics2d/extension";\n');
      });
      expect(sites(report)).toEqual(["IMPORT_FORBIDDEN_ENTRY src/a.ts:1"]);
    },
  );

  it(
    "does not grant the gwen.extends exception to a subpath other than extension",
    { timeout: SLOW_TEST_MS },
    async () => {
      const report = await checkCopy(async (root) => {
        await editManifest(root, (manifest) => {
          manifest.name = "community-plugin";
          manifest.gwen = { type: "plugin", extends: ["@gwenjs/camera2d"] };
        });
        await writeSource(root, "src/a.ts", 'export { x } from "@gwenjs/camera2d/other";\n');
      });
      const atSource = report.findings.filter((finding) => finding.file === "src/a.ts");
      expect(atSource).toHaveLength(1);
      const finding = atSource[0];
      if (finding === undefined) {
        throw new Error("expected one finding at src/a.ts");
      }
      const code: string = finding.code;
      expect(code).toBe("CONFORMANCE:EXTENSION_ENTRY");
      expect(finding.line).toBe(1);
      expect(finding.message).toContain('"@gwenjs/camera2d/other"');
      expect(finding.message).toContain(
        "is not the extension entry of @gwenjs/camera2d, which is listed in gwen.extends",
      );
      expect(finding.hint).toBe('Import only "@gwenjs/camera2d/extension" from a base.');
    },
  );

  it(
    "does not grant the gwen.extends exception to a base that has a subpath",
    { timeout: SLOW_TEST_MS },
    async () => {
      const report = await checkCopy(async (root) => {
        await editManifest(root, (manifest) => {
          manifest.name = "community-plugin";
          manifest.gwen = { type: "plugin", extends: ["@gwenjs/camera2d/sub"] };
        });
        await writeSource(
          root,
          "src/a.ts",
          'export { x } from "@gwenjs/camera2d/sub/extension";\n',
        );
      });
      expect(sites(report)).toEqual(["IMPORT_FOREIGN_PLUGIN src/a.ts:1"]);
    },
  );

  it(
    "reads the first argument of a dynamic import that has an options argument",
    { timeout: SLOW_TEST_MS },
    async () => {
      const report = await checkCopy((root) =>
        writeSource(
          root,
          "src/a.ts",
          'export const lazy = () => import("@gwenjs/core/internal", { with: { type: "json" } });\n',
        ),
      );
      expect(sites(report)).toEqual(["IMPORT_INTERNAL src/a.ts:1"]);
    },
  );

  it(
    "ignores a namespace property read on a parameter or a var that shadows the import",
    { timeout: SLOW_TEST_MS },
    async () => {
      const report = await checkCopy(async (root) => {
        await declarePeers(root, ["@gwenjs/core"]);
        await writeSource(
          root,
          "src/a.ts",
          [
            'import * as core from "@gwenjs/core";',
            "export const fine = core.createEngine;",
            "export function byParameter(core: { foo: number }) {",
            "  return core.foo;",
            "}",
            "export function byHoistedVar() {",
            "  if (Math.random() > 2) {",
            "    var core = { bar: 1 };",
            "  }",
            "  return core.bar;",
            "}",
            "export const arrow = (core: { baz: number }) => core.baz;",
            "export const outside = core.notPublic;",
            "",
          ].join("\n"),
        );
      });
      expect(sites(report)).toEqual(["IMPORT_NOT_PUBLIC src/a.ts:13"]);
    },
  );

  it(
    "ignores a namespace property read on a block const, a catch binding or a for let",
    { timeout: SLOW_TEST_MS },
    async () => {
      const report = await checkCopy(async (root) => {
        await declarePeers(root, ["@gwenjs/core"]);
        await writeSource(
          root,
          "src/a.ts",
          [
            'import * as core from "@gwenjs/core";',
            "export function blocks() {",
            "  {",
            "    const core = { one: 1 };",
            "    void core.one;",
            "  }",
            "  try {",
            '    throw new Error("x");',
            "  } catch (core) {",
            "    void core.two;",
            "  }",
            "  for (let core = { three: 3 }; ; ) {",
            "    void core.three;",
            "    break;",
            "  }",
            "  return core.notPublic;",
            "}",
            "",
          ].join("\n"),
        );
      });
      expect(sites(report)).toEqual(["IMPORT_NOT_PUBLIC src/a.ts:16"]);
    },
  );

  it(
    "still reads a namespace type where a parameter has the same name",
    { timeout: SLOW_TEST_MS },
    async () => {
      const report = await checkCopy(async (root) => {
        await declarePeers(root, ["@gwenjs/core"]);
        await writeSource(
          root,
          "src/a.ts",
          [
            'import * as core from "@gwenjs/core";',
            "export function f(core: number): core.NotPublicType {",
            "  throw new Error(String(core));",
            "}",
            "",
          ].join("\n"),
        );
      });
      expect(sites(report)).toEqual(["IMPORT_NOT_PUBLIC src/a.ts:2"]);
    },
  );

  it(
    "reports an absolute path or a drive path as deep without looking in node_modules",
    { timeout: SLOW_TEST_MS },
    async () => {
      const report = await checkCopy(async (root) => {
        await writeInstalledPackage(root, "", { peerDependencies: { "@gwenjs/core": "*" } });
        await writeSource(
          root,
          "src/a.ts",
          [
            'import { a } from "/abs/outside.js";',
            'import { b } from "C:\\\\win\\\\outside.js";',
            "export { a, b };",
            "",
          ].join("\n"),
        );
      });
      expect(sites(report)).toEqual(["IMPORT_DEEP src/a.ts:1", "IMPORT_DEEP src/a.ts:2"]);
    },
  );

  it.skipIf(process.platform === "win32")(
    "reports a file: URL as deep without looking in node_modules",
    { timeout: SLOW_TEST_MS },
    async () => {
      const report = await checkCopy(async (root) => {
        await writeInstalledPackage(root, "file:", { peerDependencies: { "@gwenjs/core": "*" } });
        await writeSource(
          root,
          "src/a.ts",
          'import { a } from "file:///tmp/outside.js";\nexport { a };\n',
        );
      });
      expect(sites(report)).toEqual(["IMPORT_DEEP src/a.ts:1"]);
    },
  );

  it.skipIf(process.platform === "win32")(
    "skips node: builtins, # aliases and URL schemes before the node_modules lookup",
    { timeout: SLOW_TEST_MS },
    async () => {
      const report = await checkCopy(async (root) => {
        const decoy = { peerDependencies: { "@gwenjs/core": "*" } };
        for (const name of ["node:fs", "#internal", "https:", "data:text"]) {
          await writeInstalledPackage(root, name, decoy);
        }
        await writeSource(
          root,
          "src/a.ts",
          [
            'import { readFile } from "node:fs";',
            'import { x } from "#internal/x";',
            'import { y } from "https://example.com/y.js";',
            'import z from "data:text/javascript,export default 1";',
            "export { readFile, x, y, z };",
            "",
          ].join("\n"),
        );
      });
      expect(importFindings(report)).toEqual([]);
    },
  );

  it(
    "reads .cjs, .d.mts and .d.cts files of dist for internal specifiers",
    { timeout: SLOW_TEST_MS },
    async () => {
      const report = await checkCopy(async (root) => {
        await writeSource(
          root,
          "dist/index.cjs",
          'module.exports = require("@gwenjs/core/internal");\nmodule.exports.x = require("/abs/outside.js");\n',
        );
        await writeSource(
          root,
          "dist/index.d.mts",
          'export type A = import("@gwenjs/core/internal").A;\n',
        );
        await writeSource(
          root,
          "dist/index.d.cts",
          'export type B = import("@gwenjs/core/wasm/glue").B;\n',
        );
      });
      expect(sites(report)).toEqual([
        "IMPORT_INTERNAL dist/index.cjs:1",
        "IMPORT_INTERNAL dist/index.d.cts:1",
        "IMPORT_INTERNAL dist/index.d.mts:1",
      ]);
    },
  );

  it(
    "reports a third-party package that depends on @gwenjs/core as another plugin",
    { timeout: SLOW_TEST_MS },
    async () => {
      const report = await checkCopy(async (root) => {
        await writeInstalledPackage(root, "lib-dep", {
          dependencies: { "@gwenjs/core": "*" },
        });
        await writeSource(root, "src/a.ts", 'export { a } from "lib-dep";\n');
      });
      expect(sites(report)).toEqual(["IMPORT_FOREIGN_PLUGIN src/a.ts:1"]);
      expect(importFindings(report)[0]?.message).toContain("lib-dep");
    },
  );

  it(
    "ignores an installed package.json that cannot be parsed",
    { timeout: SLOW_TEST_MS },
    async () => {
      const report = await checkCopy(async (root) => {
        await writeDeep(root, "node_modules/lib-bad/package.json", "{ not json");
        await writeSource(root, "src/a.ts", 'export { a } from "lib-bad";\n');
      });
      expect(importFindings(report)).toEqual([]);
    },
  );

  it(
    "reports a property read on an import-equals namespace that is not public",
    { timeout: SLOW_TEST_MS },
    async () => {
      const report = await checkCopy(async (root) => {
        await declarePeers(root, ["@gwenjs/core"]);
        await writeSource(
          root,
          "src/a.ts",
          [
            'import core = require("@gwenjs/core");',
            "export const fine = core.createEngine;",
            "export const bad = core.notPublic;",
            "",
          ].join("\n"),
        );
      });
      expect(sites(report)).toEqual(["IMPORT_NOT_PUBLIC src/a.ts:3"]);
      expect(importFindings(report)[0]?.message).toContain("notPublic");
    },
  );

  it.skipIf(!CAN_LOCK_DIRECTORY)(
    "rejects when an installed package cannot be read",
    { timeout: SLOW_TEST_MS },
    async () => {
      const fixture = await openFixture();
      await writeInstalledPackage(fixture.root, "lib-locked", {});
      await writeSource(fixture.root, "src/a.ts", 'export { a } from "lib-locked";\n');
      const locked = path.join(fixture.root, "node_modules", "lib-locked");
      await chmod(locked, 0o000);
      try {
        await expect(
          checkPluginPackage({ root: fixture.root, profile: "plugin" }),
        ).rejects.toMatchObject({ code: "EACCES" });
      } finally {
        await chmod(locked, 0o755);
      }
    },
  );

  it("reports nothing for an empty source file", { timeout: SLOW_TEST_MS }, async () => {
    const report = await checkCopy((root) => writeSource(root, "src/empty.ts", ""));
    expect(report.findings).toEqual([]);
  });

  it(
    "runs every check and reports nothing for the clean fixture",
    { timeout: SLOW_TEST_MS },
    async () => {
      const report = await checkPluginPackage({ root: goodPluginRoot(), profile: "plugin" });
      expect(report.checks).toEqual(ALL_CHECKS);
      expect(report.findings).toEqual([]);
    },
  );

  it("reports a plugin with no source file", { timeout: SLOW_TEST_MS }, async () => {
    const report = await checkCopy((root) => rm(path.join(root, "src"), { recursive: true }));
    expect(report.checks).toContain("imports");
    expect(importFindings(report)).toEqual([]);
  });

  it("reports all 200 offending lines of one file", { timeout: SLOW_TEST_MS }, async () => {
    const report = await checkCopy((root) =>
      writeSource(root, "src/long.ts", importLines("@gwenjs/core/internal", 200)),
    );
    const found = importFindings(report);
    expect(found).toHaveLength(200);
    expect(found.map((finding) => finding.line)).toEqual(
      Array.from({ length: 200 }, (_, index) => index + 1),
    );
  });

  it("reports 201 offending lines as 201 findings", { timeout: SLOW_TEST_MS }, async () => {
    const report = await checkCopy((root) =>
      writeSource(root, "src/long.ts", importLines("@gwenjs/core/internal", 201)),
    );
    expect(importFindings(report)).toHaveLength(201);
  });
});
