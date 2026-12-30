/** The faults of a kit that `kit-entries` reads in the built graph of each code entry. */
import { describe, expect, it } from "vitest";
import { checkPluginPackage } from "@gwenjs/plugin-conformance";
import type { ConformanceReport } from "@gwenjs/plugin-conformance";
import { editManifest, manifestExports, SLOW_TEST_MS, writeDeep } from "./helpers/fixture.js";
import { check, depend, openKit, told } from "./helpers/kit-fixture.js";

const INPUT = "@gwenjs/input";
const READY = "export declare const ready: boolean;";

/** The clean kit, with `@gwenjs/input` as an optional peer. */
async function openOptional(): Promise<string> {
  const root = await openKit();
  await editManifest(root, (manifest) => {
    manifest.peerDependenciesMeta = { [INPUT]: { optional: true } };
  });
  return root;
}

/** Write each file of `files` in `dist`, one string per line. */
async function build(root: string, files: Record<string, readonly string[]>): Promise<void> {
  for (const [file, lines] of Object.entries(files)) {
    await writeDeep(root, `dist/${file}`, `${lines.join("\n")}\n`);
  }
}

/** Export `./<name>` from `dist/<name>.js` and its types. */
async function addEntry(root: string, name: string): Promise<void> {
  await editManifest(root, (manifest) => {
    manifestExports(manifest)[`./${name}`] = {
      types: `./dist/${name}.d.ts`,
      import: `./dist/${name}.js`,
    };
  });
}

/** The lines of `told` that are a fault of the built graph. */
function faults(report: ConformanceReport): string[] {
  return told(report).filter((line) => /^(KIT_ENTRY|IMPORT_UNDECLARED) /.test(line));
}

const undeclared = (file: string, entry: string, pkg: string): string =>
  `IMPORT_UNDECLARED ${file} entry "${entry}" reaches ${pkg}, not declared in peerDependencies or dependencies, in ${file}`;
const loads = (file: string): string =>
  `KIT_ENTRY ${file} entry "." loads the optional peer ${INPUT} with a static import in ${file}`;
const contract = (file: string, id: string): string =>
  `KIT_ENTRY ${file} entry "." reaches the renderer contract ${id} in ${file}`;
const names = (file: string): string =>
  `KIT_ENTRY ${file} the types of entry "." name the optional peer ${INPUT} in ${file}`;

/** The faults of a clean kit whose `.` types are `lines`. */
async function typesFaults(...lines: readonly string[]): Promise<string[]> {
  const root = await openOptional();
  await build(root, { "index.d.ts": lines });
  return faults(await check(root));
}

describe("kit-entries", { timeout: SLOW_TEST_MS * 2 }, () => {
  it("undeclared package", async () => {
    const root = await openKit();
    await editManifest(root, (manifest) => {
      manifest.dependencies = { listed: "1.0.0", "@types/typed": "1.0.0" };
    });
    await build(root, {
      "index.js": ["export const ready = true;", 'export * from "./a.js";'],
      "a.js": [
        'export { z } from "zod";',
        'export { l } from "listed";',
        'export const lazy = () => import("@scope/dyn/sub");',
        'export * from "./b.js";',
      ],
      "b.js": ['export { y } from "zod";', 'export { s } from "#gwen/system";'],
      "index.d.ts": [
        '/// <reference types="node" />',
        '/// <reference types="typed" />',
        '/// <reference types="vite/client" />',
        'export declare const ready: import("types-only").Flag;',
      ],
      "module.js": ['export * from "zod";', "export default function setup() {}"],
    });
    expect(faults(await check(root))).toEqual(
      [
        undeclared("dist/a.js", ".", "@scope/dyn"),
        undeclared("dist/a.js", ".", "zod"),
        undeclared("dist/b.js", ".", "@gwenjs/core"),
        undeclared("dist/index.d.ts", ".", "node"),
        undeclared("dist/index.d.ts", ".", "types-only"),
        undeclared("dist/index.d.ts", ".", "vite"),
        undeclared("dist/module.js", "./module", "zod"),
      ].sort(),
    );
  });

  it("static path to a peer", async () => {
    const root = await openOptional();
    await build(root, {
      "index.js": [
        "export const ready = true;",
        'export const lazy = () => import("./a.js");',
        'export * from "./b.js";',
      ],
      "a.js": [`export { b } from "${INPUT}";`],
      "b.js": ['export * from "./a.js";'],
    });
    expect(faults(await check(root))).toEqual([loads("dist/a.js")]);
  });

  it("renderer contracts", async () => {
    const root = await openKit();
    await addEntry(root, "look");
    await build(root, {
      "index.js": [
        "export const ready = true;",
        'export * from "./a.js";',
        'export const hud = () => import("#gwen/hud");',
      ],
      "a.js": ['export { useBox } from "#gwen/visual";'],
      "look.js": ['export { useBox } from "#gwen/visual";'],
      "look.d.ts": ["export {};"],
    });
    expect(faults(await check(root))).toEqual([
      contract("dist/a.js", "#gwen/visual"),
      contract("dist/index.js", "#gwen/hud"),
    ]);
  });

  it("import type", async () => {
    const root = await openOptional();
    await build(root, {
      "index.d.ts": [`import type { A } from "${INPUT}";`, "export declare const ready: A;"],
    });
    expect(faults(await check(root))).toEqual([names("dist/index.d.ts")]);

    await build(root, { "index.js": [`export { ready } from "${INPUT}";`] });
    expect(faults(await check(root))).toEqual([loads("dist/index.js")]);
  });

  it("inline import type", async () => {
    expect(await typesFaults(`export declare const ready: import("${INPUT}").A;`)).toEqual([
      names("dist/index.d.ts"),
    ]);
  });

  it("export from in types", async () => {
    expect(await typesFaults(`export type { A } from "${INPUT}";`, READY)).toEqual([
      names("dist/index.d.ts"),
    ]);
  });

  it("reference types", async () => {
    expect(await typesFaults(`/// <reference types="${INPUT}" />`, READY)).toEqual([
      names("dist/index.d.ts"),
    ]);
  });

  it("cycles and types paths", async () => {
    const root = await openOptional();
    await build(root, {
      "index.js": ["export const ready = true;", 'export * from "./a.js";'],
      "a.js": ['export * from "./index.js";', 'export * from "./gone.js";'],
      "index.d.ts": ['export * from "./a.js";', READY],
      "a.d.ts": ['export * from "./index.js";', 'export * from "./nested";'],
      "nested/index.d.ts": ['export * from "../b";'],
      "b.d.ts": [`export type { A } from "${INPUT}";`],
    });
    expect(faults(await check(root))).toEqual([names("dist/b.d.ts")]);
  });

  it("input through a second file", async () => {
    const root = await openOptional();
    await build(root, {
      "index.js": ["export const ready = true;", 'export * from "./input.js";'],
      "input.js": ["// The second file.", `export { b } from "${INPUT}";`],
    });
    const report = await check(root);
    expect(faults(report)).toEqual([loads("dist/input.js")]);
    const found = report.findings.find((finding) => finding.file === "dist/input.js");
    expect(found?.line).toBe(2);
    expect(found?.hint).toBe(
      `Load "${INPUT}" with import(), move the import out of ".", or make the peer required.`,
    );
  });

  it("near misses pass", async () => {
    const root = await openOptional();
    await addEntry(root, "look");
    await build(root, {
      "index.js": [
        "export const ready = true;",
        'export { a } from "@gwenjs/physics2d";',
        'export const lazy = () => import("./lazy.js");',
      ],
      "lazy.js": [`export { b } from "${INPUT}";`],
      "module.d.ts": [
        `import type { B } from "${INPUT}";`,
        "export default function setup(): B | undefined;",
      ],
      "look.js": [`export { b } from "${INPUT}";`],
      "look.d.ts": ["export {};"],
    });
    const report = await check(root);
    expect(report.checks).toContain("kit-entries");
    expect(faults(report)).toEqual([]);
  });

  it("only profile kit", async () => {
    const root = await openOptional();
    await depend(root, "@gwenjs/camera-core");
    await writeDeep(
      root,
      "src/a.ts",
      '/// <reference types="@gwenjs/camera-core" />\n/// <reference types="@gwenjs/string" />\n',
    );
    const report = await check(root);
    expect(report.checks).toContain("kit-entries");
    expect(told(report)).toEqual([
      'PEER_UNUSED package.json peer "@gwenjs/camera-core" is declared but src never uses it',
    ]);
    expect((await check(root, "plugin")).checks).not.toContain("kit-entries");
    expect((await check(root, "package")).checks).not.toContain("kit-entries");

    await editManifest(root, (manifest) => {
      delete manifestExports(manifest)["./module"];
    });
    expect((await check(root)).checks).not.toContain("kit-entries");
  });

  it("clean kit passes", async () => {
    const root = await openOptional();
    await depend(root, "@gwenjs/core");
    await editManifest(root, (manifest) => {
      manifest.imports = { "#internal/x": "./dist/x.js" };
    });
    await addEntry(root, "look");
    await writeDeep(root, "src/a.ts", 'import "#gwen/system";\n');
    await build(root, {
      "index.js": [
        "export const ready = true;",
        'export * from "./world.js";',
        'export const lazy = () => import("./lazy.js");',
      ],
      "world.js": [
        'import { basename } from "node:path";',
        'export { a } from "@gwenjs/physics2d";',
        'export { s } from "#gwen/system";',
        'export { x } from "#internal/x";',
        'export { ready as self } from "@fixture/good-plugin";',
        "export const short = (file) => basename(file);",
      ],
      "x.js": ["export const x = 1;"],
      "lazy.js": [`export { b } from "${INPUT}";`],
      "look.js": ['export { useBox } from "#gwen/visual";', `export { b } from "${INPUT}";`],
      "look.d.ts": ["export {};"],
    });
    const report = await checkPluginPackage({ root, profile: "kit", write: true });
    expect(report.checks).toContain("kit-entries");
    expect(told(report)).toEqual([]);
  });
});
