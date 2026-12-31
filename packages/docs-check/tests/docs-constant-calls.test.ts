/**
 * The types of `constantCalls` are public, and the JSDoc and the API pages say that nothing
 * calls `check` yet.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { checkFence } from "../src/snippets.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const MODULE = "packages/schema/src/module.ts";
const EN_PAGES = ["docs/api/schema.md", "docs/api/kit.md"];
const FR_PAGES = ["docs/fr/api/schema.md", "docs/fr/api/kit.md"];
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

  it("docs say check is not called yet", () => {
    expect(fieldDoc()).toContain(EN_NOTICE);
    for (const [pages, notice] of [
      [EN_PAGES, EN_NOTICE],
      [FR_PAGES, FR_NOTICE],
    ] as const) {
      for (const page of pages) {
        const content = text(page);
        expect(content, page).toContain("constantCalls");
        expect(content, page).toContain(notice);
      }
    }
  });
});
