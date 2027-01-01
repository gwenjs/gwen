/**
 * @file The check `compiled`, on packages built by a real `vite build` in lib mode, outside of the
 * workspace. `@gwenjs/*` stays external, as in a published package.
 */
import { readFileSync, rmSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { checkPluginPackage } from "@gwenjs/plugin-conformance";
import type { CheckPluginPackageOptions } from "@gwenjs/plugin-conformance";
import { gwenLibrary } from "@gwenjs/vite";
import { build } from "vite";
import { afterAll, describe, expect, it } from "vitest";
import { writeDeep } from "./helpers/fixture.js";

const SYSTEM = `import { defineSystem } from "@gwenjs/core/system";\n`;
const ACTORS = `import { defineActor, definePrefab, useActor } from "@gwenjs/core/actor";\n`;
const SCENE = `import { defineScene, onEnter } from "@gwenjs/core/scene";\n`;
/** One system the build of a package would name. */
const UNNAMED = `${SYSTEM}export const Falling = defineSystem(() => {});\n`;

/** A kit that writes no name, no `deps` and no async context: `gwenLibrary()` writes them. */
const KIT = `${ACTORS}${SCENE}import { defineComponent, Types } from "@gwenjs/core";
const Height = defineComponent({ name: "drops:height", schema: { y: Types.f32 } });
const Body = definePrefab([{ def: Height, defaults: { y: 10 } }]);
export const Drop = defineActor(Body, () => ({}));
export const Cloud = defineActor(Body, () => ({ drops: useActor(Drop) }));
export const Rain = defineScene("drops:rain", () => {
  onEnter(async () => {
    await Promise.resolve();
    useActor(Drop).spawn();
  });
});
`;

/** `count` unnamed systems, called `<prefix>0`, `<prefix>1` and so on. */
const systems = (prefix: string, count: number): string =>
  SYSTEM +
  Array.from(
    { length: count },
    (_, index) => `export const ${prefix}${index} = defineSystem(() => {});\n`,
  ).join("");

const folders: string[] = [];

afterAll(async () => {
  for (const folder of folders.splice(0)) await rm(folder, { recursive: true, force: true });
});

/** `{ types, import }` of the built entry `name`. */
const entry = (name: string) => ({ types: `./dist/${name}.d.ts`, import: `./dist/${name}.js` });

interface Built {
  /** Each file of `src`, by its path from there. */
  readonly sources: Readonly<Record<string, string>>;
  /** The entries of the build besides `index` and `module`, which every kit has. */
  readonly entries?: readonly string[];
  /** `exports` of the package besides `.` and `./module`. */
  readonly exports?: Readonly<Record<string, unknown>>;
  readonly imports?: Readonly<Record<string, string>>;
  /** Built with `gwenLibrary()`. */
  readonly compiled?: boolean;
  /** One built file for each source file. */
  readonly preserveModules?: boolean;
}

/** A folder with the manifest and the types of a kit, and no built script yet. */
async function kitFolder(built: Omit<Built, "sources">): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "gwen-conformance-built-"));
  folders.push(root);
  const manifest = {
    name: "@publish-kit/built",
    version: "1.0.0",
    license: "MPL-2.0",
    type: "module",
    sideEffects: false,
    files: ["dist"],
    exports: { ...built.exports, ".": entry("index"), "./module": entry("module") },
    ...(built.imports === undefined ? {} : { imports: built.imports }),
    gwen: { type: "kit" },
  };
  await writeDeep(root, "package.json", JSON.stringify(manifest));
  await writeDeep(root, "LICENSE", "MPL-2.0\n");
  for (const name of ["index", "module", ...(built.entries ?? [])]) {
    await writeDeep(root, `dist/${name}.d.ts`, "export {};\n");
  }
  return root;
}

/** A package built from `built.sources`, as its author would publish it. */
async function builtPackage(built: Built): Promise<string> {
  const root = await kitFolder(built);
  const sources = { "module.ts": "export default {};\n", ...built.sources };
  for (const [file, text] of Object.entries(sources)) await writeDeep(root, `src/${file}`, text);
  const names = ["index", "module", ...(built.entries ?? [])];
  await build({
    root,
    configFile: false,
    logLevel: "silent",
    mode: "production",
    server: { host: "127.0.0.1" },
    plugins: built.compiled === true ? [gwenLibrary()] : [],
    build: {
      // The types files are there already.
      emptyOutDir: false,
      minify: false,
      lib: {
        entry: Object.fromEntries(names.map((name) => [name, path.join(root, `src/${name}.ts`)])),
        formats: ["es"],
        fileName: (_format, name) => `${name}.js`,
      },
      rollupOptions: {
        external: /^(@gwenjs\/|#)/,
        output:
          built.preserveModules === true
            ? { preserveModules: true, preserveModulesRoot: path.join(root, "src") }
            : {},
      },
    },
  });
  return root;
}

/** A kit built by an older `gwenLibrary()`, frozen in `fixtures/frozen-kit`. */
async function frozenKit(): Promise<string> {
  const root = await kitFolder({});
  const frozen = new URL("./fixtures/frozen-kit/index.js.txt", import.meta.url);
  await writeDeep(root, "dist/index.js", readFileSync(frozen, "utf8"));
  await writeDeep(root, "dist/module.js", "export default {};\n");
  return root;
}

/** What `checkPluginPackage` says of `compiled` for the package in `root`. */
async function compiledOf(root: string, profile: CheckPluginPackageOptions["profile"] = "kit") {
  const report = await checkPluginPackage({ root, profile });
  return {
    ran: report.checks.includes("compiled"),
    findings: report.findings.filter((found) => found.code === "CONFORMANCE:NOT_COMPILED"),
    codes: report.findings.map((found) => String(found.code)),
  };
}

describe("gwen-conformance on a built kit", { timeout: 300_000 }, () => {
  it("refuses an uncompiled kit", async () => {
    const checked = await compiledOf(await builtPackage({ sources: { "index.ts": KIT } }));

    expect(checked.ran, "the check compiled").toBe(true);
    expect(checked.findings).toHaveLength(1);
    const [found] = checked.findings;
    expect(found?.file).toBe("dist/index.js");
    expect(found?.message).toContain("dist/index.js");
    expect(found?.message).toContain("Body, Drop, Cloud");
    expect(found?.hint).toContain("gwenLibrary()");
    expect(found?.hint).toContain("const");
    expect(found?.hint).toContain("define*");
    expect(found?.hint).toContain("kit/publish-a-kit");
  });

  it("one finding per package", async () => {
    // `./module` comes first in `exports`: the first file by path is still `dist/index.js`.
    const root = await builtPackage({
      sources: { "index.ts": systems("A", 150), "module.ts": systems("B", 150) },
      exports: { "./module": entry("module"), ".": entry("index") },
    });

    const checked = await compiledOf(root);

    expect(checked.ran, "the check compiled").toBe(true);
    expect(checked.findings).toHaveLength(1);
    expect(checked.findings[0]?.file).toBe("dist/index.js");
    expect(checked.findings[0]?.message).toContain("A0, A1, A2");
    expect(checked.findings[0]?.message).not.toContain("A3");
  });

  it("passes complete builds", async () => {
    const byHand = `${SYSTEM}declare const __GWEN_DEV__: boolean;
export const checked = (value: number) =>
  (typeof __GWEN_DEV__ !== "undefined" ? __GWEN_DEV__ : true) && value < 0;
export const strict = (value: number) => __GWEN_DEV__ && value < 0;
export const Falling = defineSystem("Falling", () => {});
`;
    const components = `import { defineComponent, Types } from "@gwenjs/core";
export const Height = defineComponent({ name: "drops:height", schema: { y: Types.f32 } });
export const fallOf = (speed: number) => speed < 0;
`;
    const actor = (name: string, needs: string) => `${ACTORS}${needs}
export const ${name} = defineActor("${name}", definePrefab([], { name: "${name}Body" }), () => ({
  needed: ${needs === "" ? "null" : "useActor(Drop)"},
}), { deps: [${needs === "" ? "" : "Drop"}] });
`;
    const actors = {
      "index.ts": `export * from "./drop.js";\nexport * from "./cloud.js";\n`,
      "drop.ts": actor("Drop", ""),
      "cloud.ts": actor("Cloud", `import { Drop } from "./drop.js";`),
    };
    const roots = [
      await builtPackage({ sources: { "index.ts": KIT }, compiled: true }),
      await frozenKit(),
      await builtPackage({ sources: { "index.ts": components } }),
      await builtPackage({ sources: { "index.ts": byHand } }),
      await builtPackage({ sources: actors, preserveModules: true }),
    ];

    for (const root of roots) {
      const checked = await compiledOf(root);

      expect(checked.ran, root).toBe(true);
      expect(checked.findings, root).toEqual([]);
    }

    // The same guard says nothing for an actor with no name.
    const unnamed = `${byHand}
import { defineActor } from "@gwenjs/core/actor";
export const Cloud = defineActor(null, () => ({}));
`;
    const beside = await compiledOf(await builtPackage({ sources: { "index.ts": unnamed } }));

    expect(beside.findings).toHaveLength(1);
    expect(beside.findings[0]?.message).toContain("Cloud");
  });

  it("refuses a call after await", async () => {
    const scene = `${ACTORS}${SCENE}const Drop = defineActor("Drop", null, () => ({}));
export const Rain = defineScene("drops:rain", () => {
  onEnter(async () => {
    await Promise.resolve();
    useActor(Drop).spawn();
  });
});
`;

    const checked = await compiledOf(await builtPackage({ sources: { "index.ts": scene } }));

    expect(checked.ran, "the check compiled").toBe(true);
    expect(checked.findings).toHaveLength(1);
    expect(checked.findings[0]?.message).toContain("Rain");
  });

  it("runs by profile", async () => {
    const root = await builtPackage({ sources: { "index.ts": UNNAMED } });

    for (const profile of ["plugin", "kit"] as const) {
      const checked = await compiledOf(root, profile);
      expect(checked.ran, profile).toBe(true);
      expect(checked.findings, profile).toHaveLength(1);
    }
    for (const profile of ["package", "framework"] as const) {
      expect((await compiledOf(root, profile)).ran, profile).toBe(false);
    }

    rmSync(path.join(root, "dist/module.js"));
    const broken = await compiledOf(root);

    expect(broken.codes).toContain("CONFORMANCE:EXPORTS_INVALID");
    expect(broken.ran).toBe(false);
  });

  it("reads all of exports", async () => {
    const reached = [
      {
        route: "a static import",
        file: "dist/deep/falling.js",
        built: {
          sources: {
            "index.ts": `export * from "./deep/falling.js";\n`,
            "deep/falling.ts": UNNAMED,
          },
          preserveModules: true,
        },
      },
      {
        route: "a dynamic import",
        file: "dist/lazy.js",
        built: {
          sources: {
            "index.ts": `export const load = () => import("./lazy.js");\n`,
            "lazy.ts": UNNAMED,
          },
          preserveModules: true,
        },
      },
      {
        route: "a pattern of exports",
        file: "dist/levels/one.js",
        built: {
          sources: { "index.ts": "export const ready = true;\n", "levels/one.ts": UNNAMED },
          entries: ["levels/one"],
          exports: { "./levels/*": "./dist/levels/*.js" },
        },
      },
      {
        route: "a # alias",
        file: "dist/hidden.js",
        built: {
          sources: { "index.ts": `export * from "#hidden";\n`, "hidden.ts": UNNAMED },
          entries: ["hidden"],
          imports: { "#hidden": "./dist/hidden.js" },
        },
      },
      {
        route: "a cycle",
        file: "dist/second.js",
        built: {
          sources: {
            "index.ts": `export * from "./first.js";\nexport { Falling } from "./second.js";\n`,
            "first.ts": `import { two } from "./second.js";\nexport const one = () => two();\n`,
            "second.ts": `import { one } from "./first.js";
${SYSTEM}export const two = () => one();
export const Falling = defineSystem(() => {});
`,
          },
          preserveModules: true,
        },
      },
    ];

    for (const { route, file, built } of reached) {
      const checked = await compiledOf(await builtPackage(built));

      expect(checked.ran, route).toBe(true);
      expect(
        checked.findings.map((found) => found.file),
        route,
      ).toEqual([file]);
    }
  });

  it("word lists match", async () => {
    const vite = await import("@gwenjs/vite/internal");
    const check: typeof import("../src/check-compiled.js") | undefined = await import(
      /* @vite-ignore */ new URL("../src/check-compiled.ts", import.meta.url).href
    ).catch(() => undefined);

    expect(check?.WORDS ?? [], "the words of the check").toContain("defineActor");
    expect(check?.WORDS).toEqual(vite.NOT_COMPILED_WORDS);
  });

  it("the pages name the unseen calls", () => {
    const pages = {
      "docs/kit/plugin-conformance.md": [
        "a method of an object",
        "`new Foo()`",
        "`(0, f)()`",
        "a tagged template",
        "`var` in a nested block",
      ],
      "docs/fr/kit/plugin-conformance.md": [
        "une méthode d'objet",
        "`new Foo()`",
        "`(0, f)()`",
        "un gabarit étiqueté",
        "`var` dans un bloc imbriqué",
      ],
    };

    for (const [page, calls] of Object.entries(pages)) {
      const text = readFileSync(new URL(`../../../${page}`, import.meta.url), "utf8");
      // One sentence for all of them.
      const sentence = text.split(/(?<=\.)\s/).find((each) => each.includes("`(0, f)()`")) ?? "";
      for (const call of calls) expect(sentence, page).toContain(call);
    }
  });
});
