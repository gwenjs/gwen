import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { extractFences } from "../src/fences.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

/** The text of a repo file, or "" when it does not exist, so a missing page fails on an assertion. */
function textOf(file: string): string {
  try {
    return readFileSync(path.join(repoRoot, file), "utf8");
  } catch {
    return "";
  }
}

const COMPOSABLE_PAGES: readonly string[] = [
  "docs/kit/custom-plugin.md",
  "docs/kit/custom-renderer.md",
  "docs/fr/kit/custom-plugin.md",
  "docs/fr/kit/custom-renderer.md",
];

const PLUGIN_PAGES: ReadonlyArray<{ file: string; lang: "en" | "fr" }> = [
  { file: "docs/kit/custom-plugin.md", lang: "en" },
  { file: "docs/fr/kit/custom-plugin.md", lang: "fr" },
];

/** `import { ... onCleanup ... } from "@gwenjs/core"`, either quote. */
const CORE_ON_CLEANUP_IMPORT =
  /import\s*\{[^}]*\bonCleanup\b[^}]*\}\s*from\s*["']@gwenjs\/core["']/;
const KIT_GET_CURRENT_SCOPE_IMPORT =
  /import\s*\{[^}]*\bgetCurrentScope\b[^}]*\}\s*from\s*["']@gwenjs\/kit["']/;

describe("kit pages — scope-bound cleanup", () => {
  it("kit composable fences import no onCleanup from @gwenjs/core and call getCurrentScope()?.onCleanup", () => {
    const importing: string[] = [];
    const without: string[] = [];
    for (const file of COMPOSABLE_PAGES) {
      const fences = extractFences(textOf(file), file);
      for (const fence of fences) {
        if (CORE_ON_CLEANUP_IMPORT.test(fence.code)) importing.push(`${file}:${fence.line}`);
      }
      const sample = fences.some(
        (fence) =>
          fence.code.includes("getCurrentScope()?.onCleanup(") &&
          KIT_GET_CURRENT_SCOPE_IMPORT.test(fence.code),
      );
      if (!sample) without.push(file);
    }
    expect({ importing, without }).toEqual({ importing: [], without: [] });
  });

  it("custom-plugin page says getCurrentScope() is null outside a scope, names CORE:OUTSIDE_CLEANUP_CONTEXT and drops the silent no-op claim", () => {
    const rows: string[] = [];
    for (const { file, lang } of PLUGIN_PAGES) {
      const page = textOf(file).replace(/\s+/g, " ");
      const nullSentence =
        lang === "en" ? "`getCurrentScope()` is `null`" : "`getCurrentScope()` vaut `null`";
      const noOp = lang === "en" ? "silent no-op" : "no-op silencieux";
      if (!page.includes(nullSentence)) rows.push(`${file}: missing ${nullSentence}`);
      if (!page.includes("`CORE:OUTSIDE_CLEANUP_CONTEXT`"))
        rows.push(`${file}: missing CORE:OUTSIDE_CLEANUP_CONTEXT`);
      if (page.includes(noOp)) rows.push(`${file}: still says ${noOp}`);
    }
    expect(rows).toEqual([]);
  });

  it("custom-plugin withCleanup sample imports withCleanup and onCleanup from #gwen/core", () => {
    const rows: string[] = [];
    for (const { file } of PLUGIN_PAGES) {
      const sample = extractFences(textOf(file), file).find((fence) =>
        fence.code.includes("withCleanup(() => {"),
      );
      const imports =
        /import\s*\{\s*withCleanup\s*,\s*onCleanup\s*\}\s*from\s*["']#gwen\/core["']/.test(
          sample?.code ?? "",
        );
      if (!imports) rows.push(file);
    }
    expect(rows).toEqual([]);
  });

  it("custom-plugin cleanup table has a defineScene factory row and no future-update tip", () => {
    const rows: string[] = [];
    for (const { file, lang } of PLUGIN_PAGES) {
      const page = textOf(file);
      const row = page
        .split("\n")
        .find((line) =>
          lang === "en"
            ? line.startsWith("| `defineScene()` factory |")
            : line.startsWith("| Factory `defineScene()` |"),
        );
      const cells = row ?? "";
      const names = ["replace", "back()", "close", "engine.stop()"].filter(
        (name) => !cells.includes(name),
      );
      if (row === undefined) rows.push(`${file}: no defineScene factory row`);
      else if (names.length > 0) rows.push(`${file}: the row misses ${names.join(", ")}`);
      const stale =
        lang === "en"
          ? ["future update", "does not currently establish"]
          : ["mise à jour future", "n'établit pas actuellement"];
      for (const text of stale) {
        if (page.includes(text)) rows.push(`${file}: still says ${text}`);
      }
    }
    expect(rows).toEqual([]);
  });

  it("custom-plugin page has a GwenSceneOptions merging fence read from entry.options", () => {
    const rows: string[] = [];
    const comment = "/** On a modal overlay: dim the scenes it covers. */";
    for (const { file, lang } of PLUGIN_PAGES) {
      const page = textOf(file);
      const heading = lang === "en" ? "## Scene options" : "## Options de scène";
      const scopeBound =
        lang === "en" ? "## Scope-bound composables" : "## Composables liés au scope";
      const headingAt = page.indexOf(`\n${heading}\n`);
      if (headingAt === -1) rows.push(`${file}: no ${heading} heading`);
      else if (headingAt < page.indexOf(`\n${scopeBound}\n`))
        rows.push(`${file}: ${heading} is before ${scopeBound}`);
      const fences = extractFences(page, file).filter(
        (fence) =>
          fence.code.includes("declare module '@gwenjs/schema'") &&
          fence.code.includes("interface GwenSceneOptions") &&
          fence.code.includes("entry.options.dimCovered") &&
          fence.code.includes("scene:stack"),
      );
      if (fences.length !== 1) rows.push(`${file}: ${fences.length} GwenSceneOptions fences`);
      else if (!(fences[0]?.code ?? "").includes(comment)) rows.push(`${file}: JSDoc line differs`);
      if (!page.includes("TS2717")) rows.push(`${file}: no TS2717`);
    }
    expect(rows).toEqual([]);
  });
});
