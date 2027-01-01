import { describe, expect, it } from "vitest";
import { checkPluginPackage } from "@gwenjs/plugin-conformance";
import type { CheckPluginPackageOptions } from "@gwenjs/plugin-conformance";
import { runCli } from "../src/run-cli.js";
import { installBase } from "./helpers/extension.js";
import {
  editManifest,
  installKit,
  manifestExports,
  SLOW_TEST_MS,
  writeDeep,
  writeSource,
} from "./helpers/fixture.js";
import { check, depend, ENTRIES, install, openKit, told } from "./helpers/kit-fixture.js";

const KIT_CHECKS = [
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
  "kit-entries",
  "kit-names",
  "compiled",
  "free-names",
  "manifest",
];

/** One side-effect import per specifier. */
function imports(...specifiers: string[]): string {
  return specifiers.map((specifier) => `import ${JSON.stringify(specifier)};\n`).join("");
}

/** `src/a.ts` imports `specifiers`, and uses the peers of the clean kit. */
async function writeImports(root: string, ...specifiers: string[]): Promise<void> {
  const used = ["@gwenjs/physics2d", "@gwenjs/input", "lib-plugin"];
  await writeSource(root, "src/index.ts", imports(...used));
  await writeSource(root, "src/a.ts", imports(...specifiers));
}

const undeclared = (file: string, pkg: string, where = "peerDependencies"): string =>
  `IMPORT_UNDECLARED ${file} ${pkg} is imported but not declared in ${where}`;
const notEntry = (file: string, specifier: string, pkg: string): string =>
  `IMPORT_DEEP ${file} "${specifier}" is not an entry of ${pkg}`;
const internal = (file: string, specifier: string, pkg: string): string =>
  `IMPORT_INTERNAL ${file} "${specifier}" is an internal entry of ${pkg}`;
const forbidden = (file: string, pkg: string, specifier = pkg): string =>
  `IMPORT_FORBIDDEN_ENTRY ${file} ${pkg} cannot be imported by a plugin ("${specifier}")`;

describe("profile kit", { timeout: SLOW_TEST_MS * 2 }, () => {
  it("clean kit", async () => {
    const root = await openKit();
    const report = await check(root);
    expect(told(report)).toEqual([]);
    expect(report.checks).toEqual(KIT_CHECKS);

    await editManifest(root, (manifest) => {
      delete manifestExports(manifest)["./module"];
    });
    expect(told(await check(root))).toEqual([
      'EXPORTS_INVALID package.json subpath "./module" is required for profile kit',
    ]);
  });

  it("kit type", async () => {
    const root = await openKit();
    expect(told(await check(root, "plugin"))).toContain(
      'MANIFEST package.json gwen.type must be "plugin"',
    );
    await editManifest(root, (manifest) => {
      manifest.gwen = { type: "plugin" };
    });
    const wanted = ['MANIFEST package.json gwen.type must be "kit"'];
    expect(told(await check(root))).toEqual(wanted);
    await editManifest(root, (manifest) => {
      delete manifest.gwen;
    });
    expect(told(await check(root))).toEqual(wanted);
  });

  it("cli kit", async () => {
    const root = await openKit();
    let out = "";
    let err = "";
    const io = {
      cwd: root,
      stdout: { write: (chunk: string) => void (out += chunk) },
      stderr: { write: (chunk: string) => void (err += chunk) },
    };
    expect(await runCli(["check", "--profile", "kit"], io)).toBe(0);
    expect(out).toBe("CONFORMANCE: 0 findings (18 checks)\n");
    expect(await runCli(["check", "--profile", "kits"], io)).toBe(2);
    expect(err).toBe(
      "Usage: gwen-conformance check [--profile plugin|package|framework|kit] [--write] [--lockfile-base <ref>]\n",
    );
  });

  it("plugin peers", async () => {
    const root = await openKit();
    await install(root, "@gwenjs/string", { exports: "./index.js" }, "peerDependencies");
    const conditions = { import: "./index.js" };
    await install(root, "@gwenjs/conditions", { exports: conditions }, "peerDependencies");
    await install(root, "@gwenjs/bare", {}, "peerDependencies");
    await installBase(root, "fixture-base", "@gwenjs/camera2d");
    await depend(root, "@gwenjs/camera2d");
    await depend(root, "@gwenjs/camera2d", "devDependencies");
    await editManifest(root, (manifest) => {
      const gwen = { type: "kit", extends: ["@gwenjs/camera2d"] };
      manifest.gwen = gwen;
    });
    await writeImports(
      root,
      "@gwenjs/input/module",
      "@gwenjs/input/levels/one",
      "@gwenjs/string",
      "@gwenjs/conditions",
      "@gwenjs/bare",
      "lib-plugin/levels/deep/two",
    );
    await writeDeep(
      root,
      "src/base.ts",
      'export { cameraExtension } from "@gwenjs/camera2d/extension";\n',
    );
    expect(told(await check(root))).toEqual([]);

    await writeDeep(root, "src/base.ts", 'export { nope } from "@gwenjs/camera2d/extension";\n');
    expect(told(await check(root))).toEqual([
      'IMPORT_NOT_PUBLIC src/base.ts "nope" is not exported by "@gwenjs/camera2d/extension"',
    ]);
  });

  it("undeclared peer", async () => {
    const root = await openKit();
    await install(root, "@gwenjs/extra", { exports: ENTRIES });
    await install(root, "@gwenjs/physics3d", { exports: ENTRIES });
    await install(root, "lib-extra", { exports: ENTRIES, gwen: { type: "plugin" } });
    await install(root, "@gwenjs/dev-only", { exports: ENTRIES }, "devDependencies");
    await writeImports(
      root,
      "@gwenjs/extra",
      "@gwenjs/physics3d",
      "lib-extra/module",
      "@gwenjs/dev-only",
      "lib-plain",
    );
    expect(told(await check(root))).toEqual([
      undeclared("src/a.ts", "@gwenjs/dev-only"),
      undeclared("src/a.ts", "@gwenjs/extra"),
      undeclared("src/a.ts", "@gwenjs/physics3d"),
      undeclared("src/a.ts", "lib-extra"),
    ]);
  });

  it("not an entry", async () => {
    const root = await openKit();
    await install(root, "@gwenjs/string", { exports: "./index.js" }, "peerDependencies");
    const conditions = { import: "./index.js" };
    await install(root, "@gwenjs/conditions", { exports: conditions }, "peerDependencies");
    await install(root, "@gwenjs/bare", {}, "peerDependencies");
    const subpathOnly = { "./sub": "./sub.js" };
    await install(root, "@gwenjs/subpaths", { exports: subpathOnly }, "peerDependencies");
    await writeImports(
      root,
      "@gwenjs/input/nope",
      "@gwenjs/input/off",
      "@gwenjs/input/levels/secret/one",
      "@gwenjs/input/levels/",
      "@gwenjs/string/sub",
      "@gwenjs/conditions/sub",
      "@gwenjs/bare/sub",
      "@gwenjs/subpaths",
      "@gwenjs/physics3d-fracture",
      "lib-plugin/nope",
    );
    expect(told(await check(root))).toEqual(
      [
        notEntry("src/a.ts", "@gwenjs/input/nope", "@gwenjs/input"),
        notEntry("src/a.ts", "@gwenjs/input/off", "@gwenjs/input"),
        notEntry("src/a.ts", "@gwenjs/input/levels/secret/one", "@gwenjs/input"),
        notEntry("src/a.ts", "@gwenjs/input/levels/", "@gwenjs/input"),
        notEntry("src/a.ts", "@gwenjs/string/sub", "@gwenjs/string"),
        notEntry("src/a.ts", "@gwenjs/conditions/sub", "@gwenjs/conditions"),
        notEntry("src/a.ts", "@gwenjs/bare/sub", "@gwenjs/bare"),
        notEntry("src/a.ts", "@gwenjs/subpaths", "@gwenjs/subpaths"),
        notEntry("src/a.ts", "@gwenjs/physics3d-fracture", "@gwenjs/physics3d-fracture"),
        notEntry("src/a.ts", "lib-plugin/nope", "lib-plugin"),
      ].sort(),
    );
  });

  it("internals", async () => {
    const root = await openKit();
    const open = { ".": "./index.js", "./*": "./*" };
    await install(root, "@gwenjs/open", { exports: open }, "peerDependencies");
    await install(root, "lib-kit", { exports: open, gwen: { type: "kit" } }, "peerDependencies");
    await writeImports(
      root,
      "@gwenjs/open/fine",
      "@gwenjs/open/internal",
      "@gwenjs/open/wasm/light",
      "@gwenjs/open/dist/index.js",
      "lib-plugin/internal",
      "lib-kit/internal",
    );
    // The check runs `dist/module.js`: under vitest, each `import()` of it must name a real entry.
    const exports = { ...ENTRIES, "./internal": "./internal.js" };
    await install(root, "lib-plugin", { exports, peerDependencies: { "@gwenjs/core": "*" } });
    await writeSource(
      root,
      "dist/module.js",
      'export default function setup() {\n  return [import("lib-plugin/internal"), import("@gwenjs/open/dist/x.js")];\n}\n',
    );
    expect(told(await check(root))).toEqual(
      [
        `IMPORT_DEEP src/a.ts "@gwenjs/open/dist/index.js" reaches into the build output of @gwenjs/open`,
        internal("src/a.ts", "@gwenjs/open/internal", "@gwenjs/open"),
        internal("src/a.ts", "@gwenjs/open/wasm/light", "@gwenjs/open"),
        internal("src/a.ts", "lib-plugin/internal", "lib-plugin"),
        internal("src/a.ts", "lib-kit/internal", "lib-kit"),
        internal("dist/module.js", "lib-plugin/internal", "lib-plugin"),
      ].sort(),
    );
  });

  it("build tool in src", async () => {
    const root = await openKit();
    await depend(root, "@gwenjs/app", "devDependencies");
    await depend(root, "@gwenjs/vite", "devDependencies");
    await writeImports(root, "@gwenjs/app", "@gwenjs/vite");
    await writeDeep(root, "tests/build.test.ts", imports("@gwenjs/app", "@gwenjs/vite"));
    expect(told(await check(root))).toEqual([
      forbidden("src/a.ts", "@gwenjs/app"),
      forbidden("src/a.ts", "@gwenjs/vite"),
    ]);
  });

  it("test imports", async () => {
    const root = await openKit();
    await install(root, "@gwenjs/dev-only", { exports: ENTRIES }, "devDependencies");
    await install(root, "@gwenjs/extra", { exports: ENTRIES });
    await writeDeep(
      root,
      "tests/play.test.ts",
      imports(
        "@gwenjs/physics2d",
        "lib-plugin/module",
        "@gwenjs/dev-only/levels/one",
        "@gwenjs/dev-only/nope",
        "@gwenjs/extra",
      ),
    );
    expect(told(await check(root))).toEqual([
      notEntry("tests/play.test.ts", "@gwenjs/dev-only/nope", "@gwenjs/dev-only"),
      undeclared("tests/play.test.ts", "@gwenjs/extra", "peerDependencies or devDependencies"),
    ]);
  });

  it("build tool in test", async () => {
    const root = await openKit();
    await depend(root, "@gwenjs/app", "devDependencies");
    await depend(root, "@gwenjs/vite");
    await writeImports(root);
    await writeDeep(
      root,
      "tests/build.test.ts",
      imports("@gwenjs/app", "@gwenjs/app/sub", "@gwenjs/vite"),
    );
    expect(told(await check(root))).toEqual([
      forbidden("tests/build.test.ts", "@gwenjs/app", "@gwenjs/app/sub"),
      forbidden("tests/build.test.ts", "@gwenjs/vite"),
      'PEER_UNUSED package.json peer "@gwenjs/vite" is declared but src never uses it',
    ]);
  });

  it("kit imports kit", async () => {
    const root = await openKit();
    const kit = { exports: ENTRIES, gwen: { type: "kit" } };
    await install(root, "lib-kit", kit, "peerDependencies");
    await install(root, "@gwenjs/arcade-kit", kit, "peerDependencies");
    await install(root, "@gwenjs/kit", kit, "peerDependencies");
    await writeImports(root, "lib-kit", "@gwenjs/kit", "@fixture/good-plugin");
    await writeDeep(root, "tests/play.test.ts", imports("@gwenjs/arcade-kit/nope"));
    const refused = (file: string, specifier: string): string =>
      `IMPORT_FOREIGN_PLUGIN ${file} "${specifier}" is a kit: a kit cannot import another kit`;
    expect(told(await check(root))).toEqual([
      refused("src/a.ts", "lib-kit"),
      refused("tests/play.test.ts", "@gwenjs/arcade-kit/nope"),
    ]);
  });
});

describe("profile plugin and kits", { timeout: SLOW_TEST_MS * 2 }, () => {
  it("plugin imports kit", async () => {
    const root = await openKit();
    const core = { "@gwenjs/core": "*" };
    const kit = { exports: ENTRIES, gwen: { type: "kit" } };
    await install(root, "lib-kit", kit, "peerDependencies");
    await install(root, "lib-core-kit", { ...kit, peerDependencies: core }, "peerDependencies");
    await install(root, "@gwenjs/arcade-kit", kit, "peerDependencies");
    await installKit(root);
    await depend(root, "@gwenjs/kit");
    await installBase(root, "fixture-base", "listed-kit");
    await install(root, "listed-kit", {
      exports: { ".": "./index.js", "./extension": "./extension.js" },
      gwen: { type: "kit", hookNamespace: "listed-kit" },
      peerDependencies: core,
    });
    await depend(root, "listed-kit");
    await depend(root, "listed-kit", "devDependencies");
    await editManifest(root, (manifest) => {
      manifest.gwen = { type: "plugin", extends: ["listed-kit"] };
      delete manifest.peerDependencies?.["@gwenjs/physics2d"];
      delete manifest.peerDependencies?.["@gwenjs/input"];
    });
    await writeSource(root, "src/index.ts", imports("lib-plugin", "@gwenjs/kit"));
    await writeSource(
      root,
      "src/a.ts",
      imports(
        "lib-kit",
        "lib-core-kit",
        "@gwenjs/arcade-kit",
        "listed-kit",
        "listed-kit/extension",
        "listed-kit/internal",
        "listed-kit/dist/x",
      ),
    );
    await writeDeep(root, "tests/play.test.ts", imports("listed-kit/testing"));
    const refused = (file: string, specifier: string, why: string): string =>
      `IMPORT_FOREIGN_PLUGIN ${file} "${specifier}" is another plugin package${why}`;
    const listed = (file: string, specifier: string): string =>
      refused(file, specifier, ": listed-kit is a kit");
    const findings = told(await check(root, "plugin"));
    expect(findings).toEqual(
      [
        refused("src/a.ts", "lib-kit", ": lib-kit is a kit"),
        refused("src/a.ts", "lib-core-kit", ": lib-core-kit peers on or depends on @gwenjs/core"),
        refused("src/a.ts", "@gwenjs/arcade-kit", ""),
        refused("src/index.ts", "lib-plugin", ": lib-plugin peers on or depends on @gwenjs/core"),
        listed("src/a.ts", "listed-kit"),
        listed("src/a.ts", "listed-kit/extension"),
        listed("tests/play.test.ts", "listed-kit/testing"),
        listed("src/a.ts", "listed-kit/internal"),
        listed("src/a.ts", "listed-kit/dist/x"),
      ].sort(),
    );
  });

  it("unknown profile", async () => {
    const root = await openKit();
    const options: CheckPluginPackageOptions = JSON.parse(
      JSON.stringify({ root, profile: "kits" }),
    );
    const report = await checkPluginPackage(options);
    expect(report.findings.map((finding) => [finding.message, finding.hint])).toEqual([
      [
        'profile "kits" is not valid. Allowed values: "plugin", "package", "framework", "kit"',
        'Pass profile "plugin", "package", "framework", or "kit".',
      ],
    ]);
    expect(report.checks).toEqual([]);
  });
});
