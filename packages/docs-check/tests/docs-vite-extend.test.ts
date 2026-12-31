/**
 * The build hook `vite:extendConfig` is gone: the types refuse it, no listed page names it, and
 * the engine pages show how to compute the Vite config instead.
 */

import ts from "typescript";
import { describe, expect, it } from "vitest";
import { checkFences } from "../src/snippets.js";
import { configFences, EN_PAGE, FR_PAGE, sectionOf, textOf } from "./docs-vite-extend-section.js";

const PAGES = [
  "docs/advanced/hooks.md",
  "docs/fr/advanced/hooks.md",
  "docs/api/kit.md",
  "docs/fr/api/kit.md",
  "docs/essentials/engine.md",
  "docs/fr/essentials/engine.md",
  "docs/kit/custom-module.md",
  "docs/fr/kit/custom-module.md",
];

const REMOVED_HOOK = `import { defineConfig } from "@gwenjs/app";

export default defineConfig({
  hooks: { "vite:extendConfig": () => {} },
});
`;

/** The four hooks, with their signatures: `build:*` take nothing, `module:*` give a name. */
const KEPT_HOOKS = `import { defineConfig } from "@gwenjs/app";
import type { GwenBuildHooks } from "@gwenjs/schema";

export default defineConfig({
  hooks: {
    "build:before": () => {},
    "build:done": () => {},
    "module:before": (mod) => {
      const name: string = mod.meta.name;
      console.log(name);
    },
    "module:done": (mod) => {
      const name: string = mod.meta.name;
      console.log(name);
    },
  },
});

declare const hooks: GwenBuildHooks;
hooks["build:before"]();
hooks["build:done"]();
`;

function messages(code: string): string[] {
  const fence = { file: "hooks.md", line: 1, language: "ts", tag: "check" as const, code };
  return checkFences([fence]).map((failure) => failure.message);
}

/** The names declared by a top-level `const` of the config file. */
function constNames(source: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    if ((statement.declarationList.flags & ts.NodeFlags.Const) === 0) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (ts.isIdentifier(declaration.name)) names.add(declaration.name.text);
    }
  }
  return names;
}

/** The identifiers read by a value: the key of a property is not one. */
function readNames(node: ts.Node): string[] {
  if (ts.isPropertyAssignment(node)) return readNames(node.initializer);
  if (ts.isIdentifier(node)) return [node.text];
  return node.getChildren().flatMap(readNames);
}

/** Whether the config has a `hooks` key, and whether its `vite` value reads a top-level const. */
function shapeOf(code: string): { hooks: boolean; computed: boolean } {
  const source = ts.createSourceFile("gwen.config.ts", code, ts.ScriptTarget.ES2022, true);
  const consts = constNames(source);
  const shape = { hooks: false, computed: false };
  for (const statement of source.statements) {
    if (!ts.isExportAssignment(statement)) continue;
    if (!ts.isCallExpression(statement.expression)) continue;
    const config = statement.expression.arguments[0];
    if (config === undefined || !ts.isObjectLiteralExpression(config)) continue;
    for (const property of config.properties) {
      const key = property.name?.getText(source);
      if (key === "hooks") shape.hooks = true;
      if (key === "vite") shape.computed = readNames(property).some((name) => consts.has(name));
    }
  }
  return shape;
}

describe("the Vite hook removed from the build hooks", () => {
  it("only the four remaining build hooks type-check", () => {
    expect(messages(KEPT_HOOKS)).toEqual([]);
    expect(messages(REMOVED_HOOK)).toEqual([expect.stringContaining("vite:extendConfig")]);
  });

  it("the listed pages do not name the removed Vite hook", () => {
    expect(PAGES.filter((page) => textOf(page).includes("vite:extendConfig"))).toEqual([]);
  });

  it("the programmatic config computes a value and gives it to vite", () => {
    for (const page of [EN_PAGE, FR_PAGE]) {
      const second = configFences(page)[1]?.code ?? "";
      expect([page.file, shapeOf(second)]).toEqual([page.file, { hooks: false, computed: true }]);
    }
  });

  it("the Extending Vite section sends a module author to kit.extendViteConfig", () => {
    for (const page of [EN_PAGE, FR_PAGE]) {
      const section = sectionOf(page);
      expect([page.file, section]).toEqual([
        page.file,
        expect.stringContaining("kit.extendViteConfig"),
      ]);
      expect([page.file, section]).toEqual([page.file, expect.stringContaining(page.moduleLink)]);
    }
  });
});
