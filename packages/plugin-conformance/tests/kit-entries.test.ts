/** The faults of a kit that `kit-entries` reads in the built graph of each code entry. */
import { describe, expect, it } from "vitest";
import { checkPluginPackage } from "@gwenjs/plugin-conformance";
import type { ConformanceReport } from "@gwenjs/plugin-conformance";
import {
  editManifest,
  installKit,
  manifestExports,
  SLOW_TEST_MS,
  writeDeep,
} from "./helpers/fixture.js";
import { check, depend, install, openKit, told } from "./helpers/kit-fixture.js";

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

const needs = (file: string, entry: string, peers: readonly string[]): string =>
  `KIT_ENTRY ${file} entry "${entry}" needs ${peers.length} optional peers (${peers.join(", ")}) with static imports in ${file}`;
const moduleLoads = (file: string): string =>
  `KIT_ENTRY ${file} entry "./module" loads the optional peer ${INPUT} with a static import in ${file}`;
const brings = (file: string, pkg: string): string =>
  `KIT_ENTRY ${file} entry "./module" brings the required package ${pkg}, which no code of the kit imports in ${file}`;

/** Give each installed package of `names` a `./module` that Node can load. */
async function loadable(root: string, ...names: readonly string[]): Promise<void> {
  for (const name of names) await writeDeep(root, `node_modules/${name}/module.js`, "");
}

/** Declare `listed`, a package of `dependencies` with a `./module`. */
async function dependsOnListed(root: string): Promise<void> {
  await install(root, "listed", { exports: { "./module": "./module.js" } });
  await loadable(root, "listed");
  await editManifest(root, (manifest) => {
    manifest.dependencies = { listed: "1.0.0" };
  });
}

/** Export `./levels/*` from `dist/levels`. */
async function addPattern(root: string): Promise<void> {
  await editManifest(root, (manifest) => {
    manifestExports(manifest)["./levels/*"] = {
      types: "./dist/levels/*.d.ts",
      import: "./dist/levels/*.js",
    };
  });
}

/** A built `./module` that brings `slots`, each written as `name: <expression of options>`. */
function bringer(slots: readonly string[], defaults = ""): string[] {
  return [
    'import { defineGwenModule, optionalModule } from "@gwenjs/kit/module";',
    'const load = () => { throw new Error("load is called"); };',
    "const slot = (name) => optionalModule(load, { package: name });",
    "export default defineGwenModule({",
    `  meta: { name: "@fixture/good-plugin" },${defaults}`,
    `  modules: async (options) => ({ ${slots.join(", ")} }),`,
    "  setup() {},",
    "});",
  ];
}

/** A clean kit whose built `./module` is `lines`, with what `prepare` adds, and its report. */
async function moduleKit(
  lines: readonly string[],
  prepare: (root: string) => Promise<void> = async () => {},
): Promise<ConformanceReport> {
  const root = await openOptional();
  await installKit(root);
  await depend(root, "@gwenjs/kit");
  await prepare(root);
  await build(root, { "module.js": lines });
  return check(root);
}

/** The faults of {@link moduleKit}, and that `kit-entries` ran. */
async function moduleFaults(
  lines: readonly string[],
  prepare?: (root: string) => Promise<void>,
): Promise<string[]> {
  const report = await moduleKit(lines, prepare);
  expect(report.checks).toContain("kit-entries");
  return faults(report);
}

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
      "module.js": [
        'export const lazy = () => import("zod");',
        "export default function setup() {}",
      ],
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

  it("module loads an optional peer", async () => {
    const found = await moduleKit(
      ['import "./a.js";', "export default function setup() {}"],
      async (root) => {
        await loadable(root, INPUT);
        await build(root, { "a.js": [`import "${INPUT}/module";`] });
      },
    );
    expect(faults(found)).toEqual([moduleLoads("dist/a.js")]);
    expect(found.findings.find((each) => each.file === "dist/a.js")?.hint).toBe(
      `Load "${INPUT}" with import(), move the import out of "./module", or make the peer required.`,
    );

    expect(
      await moduleFaults(
        [`export const lazy = () => import("${INPUT}/module");`, "export default () => {};"],
        (root) =>
          build(root, {
            "module.d.ts": [
              `import type { B } from "${INPUT}";`,
              "export default function setup(): B | undefined;",
            ],
          }),
      ),
    ).toEqual([]);
  });

  it("entry needs two optional peers", async () => {
    const root = await openOptional();
    await editManifest(root, (manifest) => {
      manifest.peerDependenciesMeta = {
        [INPUT]: { optional: true },
        "lib-plugin": { optional: true },
      };
    });
    await addEntry(root, "look");
    await build(root, {
      "look.js": ['import "lib-plugin";', 'export * from "./a.js";'],
      "a.js": [`import "${INPUT}";`, 'import "lib-plugin";'],
      "look.d.ts": ["export {};"],
    });
    expect(faults(await check(root))).toEqual([
      needs("dist/a.js", "./look", [INPUT, "lib-plugin"]),
    ]);

    await addEntry(root, "hud");
    await addPattern(root);
    await build(root, {
      "look.js": [`import "${INPUT}";`, 'export const lazy = () => import("lib-plugin");'],
      "look.d.ts": ['import type { C } from "lib-plugin";', "export declare const c: C;"],
      "hud.js": ['import "lib-plugin";'],
      "hud.d.ts": ["export {};"],
      "levels/a.js": [`import "${INPUT}";`],
      "levels/b.js": ['import "lib-plugin";'],
      "levels/c.js": [`import "${INPUT}";`, 'import "lib-plugin";', 'import "zod";'],
      "levels/a.d.ts": ["export {};"],
      "levels/b.d.ts": ["export {};"],
      "levels/c.d.ts": ["export {};"],
    });
    const report = await check(root);
    expect(report.checks).toContain("kit-entries");
    expect(faults(report)).toEqual([]);
  });

  it("module brings an unused required package", async () => {
    const PHYSICS = "@gwenjs/physics2d";
    const ENGINE = ["core", "kit", "schema", "math"].map((name) => `@gwenjs/${name}`);
    const lines = [
      'import "#physics";',
      'import "#brought";',
      ...ENGINE.map((name) => `import "${name}/module";`),
      "export default function setup() {}",
    ];
    /** The planted `./module` on a kit whose other entries are what `files` builds. */
    const planted = (files: Record<string, readonly string[]> = {}) =>
      moduleFaults(lines, async (root) => {
        // `kit` is installed for real by `moduleKit`.
        for (const name of ENGINE.filter((each) => each !== "@gwenjs/kit")) {
          await install(root, name, { exports: { "./module": "./module.js" } }, "peerDependencies");
          await loadable(root, name);
        }
        await dependsOnListed(root);
        await loadable(root, PHYSICS);
        await editManifest(root, (manifest) => {
          // An alias of a file, of a pattern of files and of a package.
          manifest.imports = {
            "#brought": "./dist/brought.js",
            "#in/*": "./dist/in/*.js",
            "#physics": `${PHYSICS}/module`,
            "#world": PHYSICS,
          };
          manifestExports(manifest)["./m/*"] = "./dist/m*.js";
        });
        await build(root, { "brought.js": ["export {};"], ...files });
      });
    const listed = { "brought.js": ['import "listed/module";'] };
    expect(await planted(listed)).toEqual([
      brings("dist/brought.js", "listed"),
      brings("dist/module.js", PHYSICS),
    ]);

    // Value or type, from `.`, from a `*` entry or behind a `#` alias: the kit imports it.
    const usedByTypes = { "index.d.ts": [`import type { P } from "${PHYSICS}";`, READY] };
    expect(await planted(usedByTypes)).toEqual([]);
    const usedByPattern = { "more.js": [`export const lazy = () => import("${PHYSICS}");`] };
    expect(await planted(usedByPattern)).toEqual([]);
    const usedByAlias = {
      "index.js": ["export const ready = true;", 'export * from "#in/world";'],
      "in/world.js": [`export { a } from "${PHYSICS}";`],
    };
    expect(await planted(usedByAlias)).toEqual([]);
    const usedByPackageAlias = {
      "index.js": ["export const ready = true;", 'export * from "#world";'],
    };
    expect(await planted(usedByPackageAlias)).toEqual([]);
  });

  it("module slot names an unused required package", async () => {
    const PHYSICS = "@gwenjs/physics2d";
    const lines = bringer(
      [
        `physics: options.on && slot("${PHYSICS}")`,
        `again: slot("${PHYSICS}")`,
        'listed: slot("listed")',
        'core: slot("@gwenjs/core")',
        `input: slot("${INPUT}")`,
      ],
      " defaults: { on: true },",
    );
    const planted = async (root: string) => {
      await dependsOnListed(root);
      await depend(root, "@gwenjs/core");
    };
    const report = await moduleKit(lines, planted);
    expect(faults(report)).toEqual([
      brings("dist/module.js", PHYSICS),
      brings("dist/module.js", "listed"),
    ]);
    expect(report.findings.find((each) => each.message.includes(PHYSICS))?.hint).toBe(
      `Make "${PHYSICS}" an optional peer and bring it with optionalModule(), or import it from the code of the kit.`,
    );

    // A static import and a slot of one package: one finding, on the import.
    const twice = ['import "./a.js";', ...bringer(['listed: slot("listed")'])];
    expect(
      await moduleFaults(twice, async (root) => {
        await planted(root);
        await build(root, { "a.js": ['import "listed/module";'] });
      }),
    ).toEqual([brings("dist/a.js", "listed")]);

    // Slots of optional peers, a module with no `defaults`, a package the kit imports.
    const optional = bringer([
      `a: options.x && slot("${PHYSICS}")`,
      `b: slot("${INPUT}")`,
      'c: slot("lib-plugin")',
    ]);
    expect(
      await moduleFaults(optional, (root) =>
        editManifest(root, (manifest) => {
          manifest.peerDependenciesMeta = {
            [INPUT]: { optional: true },
            "lib-plugin": { optional: true },
          };
        }),
      ),
    ).toEqual([]);
    expect(
      await moduleFaults(bringer([`a: slot("${PHYSICS}")`]), (root) =>
        build(root, { "index.js": [`export { a } from "${PHYSICS}";`] }),
      ),
    ).toEqual([]);
  });

  it("module that cannot be read is a finding", async () => {
    const unread = (cause: string): string =>
      `KIT_ENTRY dist/module.js entry "./module" cannot be loaded, so its slots are not read: ${cause} in dist/module.js`;
    const throws = (cause: string): string =>
      `KIT_ENTRY dist/module.js modules() of entry "./module" throws, so its slots are not read: ${cause} in dist/module.js`;
    // The second line is left out, and so is the path of the package.
    const thrown =
      'throw new Error("no " + new URL("x.js", import.meta.url).pathname + "\\nsecond line");';
    expect(await moduleFaults([thrown])).toEqual([unread("no dist/x.js")]);
    expect(await moduleFaults(['throw "not an error";'])).toEqual([unread("not an error")]);
    expect(
      await moduleFaults(['export default { modules: () => { throw new Error("no slots"); } };']),
    ).toEqual([throws("no slots")]);
    expect(
      await moduleFaults(['export default { modules: () => Promise.reject("later") };']),
    ).toEqual([throws("later")]);
    expect(await moduleFaults(["export default { modules: () => undefined };"])).toEqual([]);
  });
});
