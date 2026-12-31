/**
 * The types of `constantCalls` are public. The build runs `check`: no page says the opposite, and
 * the kit page on constant calls is in both sidebars.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { checkFence } from "../src/snippets.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const MODULE = "packages/schema/src/module.ts";
const TYPES = "packages/schema/src/constant-call.ts";
const EN_NOTICE = "Nothing calls `check` yet";
const FR_NOTICE = "Rien n’appelle encore `check`";

const PUBLIC_TYPES = `
import type { GwenConstantCall, GwenConstantReport, GwenError, GwenModuleDefinition } from "@gwenjs/schema"
import type { GwenConstantCall as KitCall, GwenConstantReport as KitReport } from "@gwenjs/kit/module"

interface Call {
  name: string
  call: string
  from: string
  argument: number
  check?(value: unknown, report: GwenConstantReport): void
}
interface Report {
  raise(path: readonly (string | number)[], error: GwenError): never
}

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
export const call: Equal<GwenConstantCall, Call> = true
export const report: Equal<GwenConstantReport, Report> = true
export const kitCall: Equal<KitCall, GwenConstantCall> = true
export const kitReport: Equal<KitReport, GwenConstantReport> = true
export const field: Equal<GwenModuleDefinition["constantCalls"], readonly GwenConstantCall[] | undefined> = true
`;

function text(rel: string): string {
  return readFileSync(path.join(root, rel), "utf8");
}

/** The JSDoc of `GwenModuleDefinition.constantCalls`, on one line, or "" when there is none. */
function fieldDoc(): string {
  const file = ts.createSourceFile(MODULE, text(MODULE), ts.ScriptTarget.Latest, true);
  for (const statement of file.statements) {
    if (!ts.isInterfaceDeclaration(statement)) continue;
    if (statement.name.text !== "GwenModuleDefinition") continue;
    for (const member of statement.members) {
      if (member.name?.getText(file) !== "constantCalls") continue;
      const docs = ts.getJSDocCommentsAndTags(member).map((doc) => doc.getText(file));
      return docs
        .join(" ")
        .replace(/\n\s*\*/g, "")
        .replace(/\s+/g, " ");
    }
  }
  return "";
}

describe("constant calls", () => {
  it("constant call types are public", () => {
    const fence = { file: "constant-calls", line: 0, language: "ts", code: PUBLIC_TYPES };
    expect(checkFence({ ...fence, tag: "check" })).toBeNull();
  });

  it("docs no longer say check is not called", () => {
    const said = { field: fieldDoc(), types: text(TYPES) };
    for (const [where, content] of Object.entries(said)) {
      expect(content, where).not.toContain("Nothing calls");
    }
    for (const [page, notice] of [
      ["docs/api/kit.md", EN_NOTICE],
      ["docs/fr/api/kit.md", FR_NOTICE],
      ["docs/api/schema.md", EN_NOTICE],
      ["docs/fr/api/schema.md", FR_NOTICE],
    ] as const) {
      expect(text(page), page).toContain("constantCalls");
      expect(text(page), page).not.toContain(notice);
    }
  });

  it("the constant calls page is listed", () => {
    const config = text("docs/.vitepress/config.ts");
    for (const prefix of ["", "fr/"]) {
      expect(config).toContain(`link: '/${prefix}kit/constant-calls'`);
      expect(text(`docs/${prefix}kit/custom-module.md`)).toContain("| `constantCalls`");
      const file = `docs/${prefix}kit/constant-calls.md`;
      expect(existsSync(path.join(root, file)), file).toBe(true);
      const page = text(file);
      for (const word of [
        "constantCalls",
        "report.raise",
        "gwen dev",
        "export default defineLevel",
      ]) {
        expect(page, file).toContain(word);
      }
      expect(page, file).not.toMatch(/packages\/[\w-]+\/src\/[\w./-]+:\d/);
    }
  });
});
