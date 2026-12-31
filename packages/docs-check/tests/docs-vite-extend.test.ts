/**
 * The build hook `vite:extendConfig` is gone: the types refuse it, no page under `docs/` names
 * it, the app pages copy the four hooks left, and the engine pages show how to compute the Vite
 * config instead.
 */

import { readdirSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { extractFences } from "../src/fences.js";
import { checkFences } from "../src/snippets.js";
import {
  configFences,
  EN_PAGE,
  FR_PAGE,
  repoRoot,
  sectionOf,
  textOf,
} from "./docs-vite-extend-section.js";

/** Dependencies and the VitePress output: no page of ours. */
const SKIPPED_FOLDERS = new Set(["node_modules", ".vitepress"]);

/** Every `.md` page under `folder`, from the root of the repository. */
function pagesUnder(folder: string): string[] {
  return readdirSync(path.join(repoRoot, folder), { withFileTypes: true }).flatMap((entry) => {
    const file = `${folder}/${entry.name}`;
    if (entry.isDirectory()) return SKIPPED_FOLDERS.has(entry.name) ? [] : pagesUnder(file);
    return entry.name.endsWith(".md") ? [file] : [];
  });
}

/** The hook names the `GwenBuildHooks` copy of an app page declares, and whether it imports. */
function hookCopyOf(file: string): { hooks: string[]; imports: boolean } {
  const section = sectionOf({ file, heading: "### GwenBuildHooks" });
  const code = extractFences(section, file)[0]?.code ?? "";
  const source = ts.createSourceFile("hooks.ts", code, ts.ScriptTarget.ES2022, true);
  const hooks = source.statements
    .filter(ts.isInterfaceDeclaration)
    .filter((declaration) => declaration.name.text === "GwenBuildHooks")
    .flatMap((declaration) => [...declaration.members])
    .map((member) =>
      member.name !== undefined && ts.isStringLiteral(member.name) ? member.name.text : "",
    );
  return { hooks, imports: /\bimport\b/.test(code) };
}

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

  it("no page under docs names the removed Vite hook", () => {
    const pages = pagesUnder("docs");
    expect(pages).not.toEqual([]);
    expect(pages.filter((page) => textOf(page).includes("vite:extendConfig"))).toEqual([]);
  });

  it("each app page copies the four build hooks with no import", () => {
    const hooks = ["build:before", "build:done", "module:before", "module:done"];
    for (const file of ["docs/api/app.md", "docs/fr/api/app.md"]) {
      expect([file, hookCopyOf(file)]).toEqual([file, { hooks, imports: false }]);
    }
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
