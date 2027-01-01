/** @file The check `free-names`, on packages built by a real `vite build` (see `helpers/built`). */
import { readdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { checkPluginPackage } from "@gwenjs/plugin-conformance";
import type { CheckPluginPackageOptions } from "@gwenjs/plugin-conformance";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { FRAMEWORK_ENTRIES } from "../src/framework-entries.generated.js";
import { builtPackage, frozenKit } from "./helpers/built.js";
import { writeDeep } from "./helpers/fixture.js";

/** A call of `useActor` that no import gives. */
const FREE = `export const spawn = () => useActor("drop");\n`;

/** Whether `free-names` ran on the package in `root`, and what it found. */
async function freeOf(root: string, profile: CheckPluginPackageOptions["profile"] = "kit") {
  const report = await checkPluginPackage({ root, profile });
  return {
    ran: report.checks.map(String).includes("free-names"),
    findings: report.findings.filter((found) => String(found.code) === "CONFORMANCE:FREE_NAME"),
    codes: report.findings.map((found) => String(found.code)),
  };
}

const textOf = (root: string, file: string): string => readFileSync(path.join(root, file), "utf8");

/** The first line of the built `file` that holds `text`. */
function lineWith(root: string, file: string, text: string): number {
  const line =
    textOf(root, file)
      .split("\n")
      .findIndex((each) => each.includes(text)) + 1;
  expect(line, `${file} holds ${text}`).toBeGreaterThan(0);
  return line;
}

/** Every name a library of TypeScript declares as a value: the language and the browser. */
function libraryValues(): ReadonlySet<string> {
  const lib = path.dirname(createRequire(import.meta.url).resolve("typescript"));
  const names = new Set<string>();
  for (const file of readdirSync(lib).filter((each) => /^lib\..*\.d\.ts$/.test(each))) {
    const text = readFileSync(path.join(lib, file), "utf8");
    for (const statement of ts.createSourceFile(file, text, ts.ScriptTarget.Latest).statements) {
      if (ts.isVariableStatement(statement)) {
        for (const { name } of statement.declarationList.declarations) {
          if (ts.isIdentifier(name)) names.add(name.text);
        }
      } else if (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) {
        if (statement.name !== undefined) names.add(statement.name.text);
      }
    }
  }
  return names;
}

/** One module per case of a name that is bound, or not read. */
const BOUND = {
  "index.ts": ["imported", "aliased", "local", "unread", "globals"]
    .map((name) => `export * from "./${name}.js";\n`)
    .join(""),
  "imported.ts": `import { useActor } from "@gwenjs/core/actor";
export const imported = () => ({ useActor, spawned: useActor("drop") });
`,
  "aliased.ts": `import { useActor as spawned } from "@gwenjs/core/actor";
export const aliased = () => spawned("drop");
export { useActor as spawner } from "@gwenjs/core/actor";
`,
  "local.ts": `export const parameter = (useActor: () => number) => useActor();
export const shorthand = (value: number) => {
  let useActor = value;
  useActor += 1;
  return { useActor };
};
export function hoisted() {
  return useActor();
  function useActor() {
    return 1;
  }
}
export function nested(flag: boolean) {
  if (flag) {
    var useActor = 2;
  }
  return useActor;
}
export function caught(run: () => void) {
  try {
    run();
  } catch (useActor) {
    return useActor;
  }
  return 0;
}
export function destructured(from: { useActor: number }) {
  const { useActor: renamed } = from;
  const [useActor] = [renamed, from];
  return useActor;
}
export function named() {
  class useActor {
    tag = 1;
  }
  return new useActor();
}
`,
  "unread.ts": `export const property = (from: { useActor: number }) => from.useActor;
export const key = (value: number) => ({ useActor: value });
export function label(count: number) {
  useActor: for (;;) {
    if (count > 3) break useActor;
    count += 1;
  }
  return count;
}
export const asked = () => typeof useActor;
const one = 1;
export { one as useActor };
`,
  "globals.ts": `export const browser = () => {
  setTimeout(() => {}, 1);
  return [window, document, performance, Math, JSON, Map, NaN, undefined, globalThis];
};
export const satellite = () => useInput();
`,
};

/** What the built files must still hold for the cases of `BOUND` to be proved. */
const HELD: Readonly<Record<string, readonly string[]>> = {
  "dist/imported.js": ["import { useActor }", "useActor,"],
  "dist/aliased.js": ["useActor as spawner"],
  "dist/local.js": [
    "(useActor) => useActor()",
    "return { useActor };",
    "function useActor()",
    "var useActor = 2",
    "catch (useActor)",
    "useActor: renamed",
    "const [useActor]",
    "class useActor",
  ],
  "dist/unread.js": [
    "from.useActor",
    "({ useActor: value })",
    "break useActor",
    "typeof useActor",
    "as useActor",
  ],
  "dist/globals.js": ["setTimeout(", "window,", "document,", "useInput()"],
};

describe("gwen-conformance and the names of a built package", { timeout: 300_000 }, () => {
  it("reports a free useActor with its place and import", async () => {
    const built = [
      { how: "plain", root: await builtPackage({ sources: { "index.ts": FREE } }) },
      {
        how: "minified",
        root: await builtPackage({ sources: { "index.ts": FREE }, minify: true }),
      },
      {
        how: "shorthand",
        root: await builtPackage({
          sources: { "index.ts": "export const api = () => ({ useActor });\n" },
        }),
      },
    ];

    for (const { how, root } of built) {
      for (const profile of ["plugin", "kit"] as const) {
        const { findings } = await freeOf(root, profile);

        expect(findings, `${how} ${profile}`).toHaveLength(1);
        expect(findings[0]?.message).toContain("useActor");
        expect(findings[0]?.file).toBe("dist/index.js");
        expect(findings[0]?.line).toBe(lineWith(root, "dist/index.js", "useActor"));
        expect(findings[0]?.hint).toContain('import { useActor } from "@gwenjs/core/actor"');
      }
    }
  });

  it("reports each name once, at its first use", async () => {
    // `b.js` is reached first: by path, `a.js` comes before it.
    const root = await builtPackage({
      sources: {
        "index.ts": `export * from "./b.js";\nexport * from "./a.js";\n`,
        "a.ts": `export const ready = true;
export const first = () => useActor("first");
export const again = () => useActor("again");
`,
        "b.ts": `export const second = () => useActor("second");
export const prefab = () => definePrefab([]);
`,
      },
      preserveModules: true,
    });

    const { findings } = await freeOf(root);

    expect(findings.map((found) => [found.file, found.line])).toEqual([
      ["dist/a.js", lineWith(root, "dist/a.js", "useActor(")],
      ["dist/b.js", lineWith(root, "dist/b.js", "definePrefab(")],
    ]);
    expect(findings[0]?.message).toContain("useActor");
    expect(findings[1]?.message).toContain("definePrefab");
  });

  it("says nothing for a name that is bound or not read", async () => {
    const root = await builtPackage({ sources: BOUND, preserveModules: true });
    for (const [file, cases] of Object.entries(HELD)) {
      for (const text of cases) expect(textOf(root, file), `${file} holds ${text}`).toContain(text);
    }
    // A minifier renames what a package imports.
    const minified = await builtPackage({
      sources: { "index.ts": BOUND["aliased.ts"] },
      minify: true,
    });
    expect(textOf(minified, "dist/index.js")).toMatch(/useActor as [\w$]+/);

    for (const each of [root, minified]) {
      const checked = await freeOf(each);

      expect(checked.ran, "the check free-names").toBe(true);
      expect(checked.findings).toEqual([]);
    }
  });

  it("writes an import a plugin may use", async () => {
    const root = await builtPackage({
      sources: {
        "index.ts": `export const all = () => [useActor, Types, createEngine, GwenError, createRealEngine];\n`,
      },
    });

    const { findings } = await freeOf(root, "plugin");
    const hintOf = (name: string): string =>
      findings.find((found) => found.message.includes(` ${name},`))?.hint ?? "";

    expect(findings).toHaveLength(5);
    expect(hintOf("useActor")).toContain('import { useActor } from "@gwenjs/core/actor"');
    // `@gwenjs/schema` also exports it, and `@gwenjs/core/node` the next one.
    expect(hintOf("Types")).toContain('import { Types } from "@gwenjs/core"');
    expect(hintOf("createEngine")).toContain('import { createEngine } from "@gwenjs/core"');
    expect(hintOf("GwenError")).toContain('import { GwenError } from "@gwenjs/schema"');
    // Only a test entry exports it.
    expect(hintOf("createRealEngine")).toContain("test");
    expect(hintOf("createRealEngine")).not.toContain("import {");
    expect(hintOf("createRealEngine")).not.toContain("/testing");
  });

  it("reads the scripts of exports, by profile", async () => {
    const root = await builtPackage({ sources: { "index.ts": FREE } });
    // No entry reaches this file.
    await writeDeep(root, "dist/stray.js", "export const prefab = () => definePrefab([]);\n");

    for (const profile of ["plugin", "kit"] as const) {
      const checked = await freeOf(root, profile);
      expect(checked.ran, profile).toBe(true);
      expect(
        checked.findings.map((found) => found.file),
        profile,
      ).toEqual(["dist/index.js"]);
    }
    for (const profile of ["package", "framework"] as const) {
      expect((await freeOf(root, profile)).ran, profile).toBe(false);
    }

    rmSync(path.join(root, "dist/module.js"));
    const broken = await freeOf(root);

    expect(broken.codes).toContain("CONFORMANCE:EXPORTS_INVALID");
    expect(broken.ran).toBe(false);
  });

  it("passes the frozen kit and clashes with no global", async () => {
    const checked = await freeOf(await frozenKit());

    expect(checked.ran, "the check free-names").toBe(true);
    expect(checked.findings).toEqual([]);

    const globals = libraryValues();
    for (const name of ["document", "setTimeout", "Map"]) expect(globals).toContain(name);
    expect(
      Object.values(FRAMEWORK_ENTRIES)
        .flat()
        .filter((name) => globals.has(name)),
    ).toEqual([]);
  });
});
