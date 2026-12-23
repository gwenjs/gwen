import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { extractFences } from "../src/fences.js";
import { checkFence, checkFences } from "../src/snippets.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const EN = "docs/kit/leaving-core.md";
const FR = "docs/fr/kit/leaving-core.md";
const SECTIONS = ["why", "replacements", "editor-types", "manifest", "conformance", "tests"];
const CONFIG = "docs/.vitepress/config.ts";
const TABLE = "packages/vite/src/pipeline/engine-entries.ts";
const MIGRATIONS: readonly { file: string; link: string }[] = [
  { file: "docs/api/core.md", link: "](/kit/leaving-core)" },
  { file: "docs/api/schema.md", link: "](/kit/leaving-core)" },
  { file: "docs/fr/api/core.md", link: "](/fr/kit/leaving-core)" },
  { file: "docs/fr/api/schema.md", link: "](/fr/kit/leaving-core)" },
];

function read(file: string): string {
  expect(existsSync(path.join(root, file)), `${file} exists`).toBe(true);
  return readFileSync(path.join(root, file), "utf8");
}

/** The ids of the `## Title {#id}` headings of a page, in order. */
function sectionIds(markdown: string): string[] {
  return [...markdown.matchAll(/^## .*\{#([a-z0-9-]+)\}\s*$/gm)].map((match) => match[1] ?? "");
}

/** The text of the `## Migration` section: from its heading to the next `## ` heading. */
function migrationOf(markdown: string): string {
  const start = markdown.indexOf("\n## Migration\n");
  expect(start, "the page has a ## Migration section").toBeGreaterThanOrEqual(0);
  const rest = markdown.slice(start + 1);
  const next = rest.indexOf("\n## ", 1);
  return next === -1 ? rest : rest.slice(0, next);
}

/** The text of the `## ... {#id}` section: from its heading to the next `## ` heading. */
function sectionOf(markdown: string, id: string): string {
  const match = new RegExp(`^## .*\\{#${id}\\}\\s*$`, "m").exec(markdown);
  expect(match, `the page has a {#${id}} section`).not.toBeNull();
  const rest = markdown.slice(match?.index ?? 0);
  const next = rest.indexOf("\n## ", 1);
  return next === -1 ? rest : rest.slice(0, next);
}

/** The names a fence imports, each with its specifier. */
function namedImports(code: string): { specifier: string; name: string }[] {
  const source = ts.createSourceFile("fence.ts", code, ts.ScriptTarget.Latest, true);
  return source.statements.filter(ts.isImportDeclaration).flatMap((statement) => {
    const bindings = statement.importClause?.namedBindings;
    const specifier = statement.moduleSpecifier;
    if (!bindings || !ts.isNamedImports(bindings) || !ts.isStringLiteral(specifier)) return [];
    return bindings.elements.map((element) => ({
      specifier: specifier.text,
      name: (element.propertyName ?? element.name).text,
    }));
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

describe("leaving-core guide", () => {
  it("guide pages exist with the same sections", () => {
    expect(sectionIds(read(EN))).toEqual(SECTIONS);
    expect(sectionIds(read(FR))).toEqual(SECTIONS);
  });

  it("sidebars and the four Migration sections link the guide", () => {
    const config = read(CONFIG);
    expect(config.includes("link: '/kit/leaving-core'"), "the EN kit sidebar lists the guide").toBe(
      true,
    );
    expect(
      config.includes("link: '/fr/kit/leaving-core'"),
      "the FR kit sidebar lists the guide",
    ).toBe(true);
    for (const { file, link } of MIGRATIONS) {
      expect(migrationOf(read(file)).includes(link), `${file} ## Migration links the guide`).toBe(
        true,
      );
    }
  });

  it("fences compile, use table entries, an internal entry fails", () => {
    const ids = [...read(TABLE).matchAll(/id:\s*"(#gwen\/[^"]+)"/g)].map((match) => match[1]);
    expect(ids.length, "the entry table has rows").toBeGreaterThan(0);
    const imported: string[] = [];
    for (const file of [EN, FR]) {
      const fences = extractFences(read(file), file);
      expect(checkFences(fences)).toEqual([]);
      for (const fence of fences) {
        for (const match of fence.code.matchAll(/from\s+["'](#gwen\/[^"']*)["']/g)) {
          imported.push(match[1] ?? "");
        }
      }
    }
    expect(imported.length, "a fence of the guides imports an engine entry").toBeGreaterThan(0);
    for (const id of imported) expect(ids, `${id} is a row of the entry table`).toContain(id);

    const internal = checkFence({
      file: "internal.md",
      line: 1,
      language: "ts",
      tag: "check",
      code: 'import { defineSystem } from "#gwen/internal";\nexport const x = defineSystem;',
    });
    expect(internal?.message).toContain("#gwen/internal");
  });

  it("both guide pages type the plugin engine from the schema", () => {
    for (const file of [EN, FR]) {
      const markdown = read(file);
      const fences = extractFences(markdown, file);
      const imports = fences.flatMap((fence) => namedImports(fence.code));
      const schema = imports.filter((item) => item.specifier === "@gwenjs/schema");
      expect(
        schema.map((item) => item.name),
        `${file}: a fence imports from the schema`,
      ).toContain("GwenPluginEngine");
      const entryEngines = imports.filter(
        (item) => item.specifier.startsWith("#gwen/") && /^Gwen\w*Engine/.test(item.name),
      );
      expect(entryEngines, `${file}: no engine type from an entry`).toEqual([]);
      expect(checkFences(fences)).toEqual([]);
      const rule = sectionOf(markdown, "replacements")
        .split("\n")
        .find((line) => line.startsWith("1. "));
      expect(rule, `${file}: rule 1 names the type`).toContain("`GwenPluginEngine`");
      expect(rule, `${file}: rule 1 names what fits it`).toContain("`useEngine()`");
    }
  });

  it("the vitest config fence of both pages inlines plugin-conformance", () => {
    for (const file of [EN, FR]) {
      const markdown = read(file);
      const hits = extractFences(markdown, file).filter(
        (fence) => fence.tag === "check" && fence.code.startsWith("// vitest.config.ts"),
      );
      expect(hits.length, `${file}: one vitest config fence`).toBe(1);
      const inline = /inline:\s*\[([^\]]*)\]/.exec(hits[0]?.code ?? "");
      expect(inline, `${file}: the fence has a server.deps.inline array`).not.toBeNull();
      expect(inline?.[1] ?? "", `${file}: inline lists plugin-conformance`).toContain(
        '"@gwenjs/plugin-conformance"',
      );
      expect(sectionOf(markdown, "tests"), `${file}: the reason is named`).toContain(
        "ERR_PACKAGE_IMPORT_NOT_DEFINED",
      );
    }
  });

  it("the Tests section of both pages states extends true", () => {
    for (const file of [EN, FR]) {
      expect(sectionOf(read(file), "tests"), `${file} {#tests}`).toContain("extends: true");
    }
  });

  it("the Manifest section of both pages lists @gwenjs/vite as a devDependency", () => {
    for (const file of [EN, FR]) {
      const fences = extractFences(sectionOf(read(file), "manifest"), file).filter(
        (fence) => fence.language === "json",
      );
      expect(fences.length, `${file}: one json fence in {#manifest}`).toBe(1);
      const manifest: unknown = JSON.parse(fences[0]?.code ?? "null");
      const dev = isRecord(manifest) ? manifest.devDependencies : undefined;
      expect(isRecord(dev), `${file}: the fence has devDependencies`).toBe(true);
      if (!isRecord(dev)) continue;
      expect(Object.keys(dev), `${file}: devDependencies has @gwenjs/vite`).toContain(
        "@gwenjs/vite",
      );
      expect(dev["@gwenjs/vite"], `${file}: the same exact pin as core`).toBe(dev["@gwenjs/core"]);
    }
  });

  it("the Replacements section of both pages shows the dts fix", () => {
    for (const file of [EN, FR]) {
      const section = sectionOf(read(file), "replacements");
      expect(section, `${file} aliasesExclude`).toContain("aliasesExclude");
      expect(section, `${file} beforeWriteFile`).toContain("beforeWriteFile");
    }
  });
});
