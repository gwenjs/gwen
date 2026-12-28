import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const ADR_FILE = "internals-docs/adr/0014-contract-entries.md";
const README_FILE = "internals-docs/README.md";
const ENTRIES_FILE = "packages/schema/src/contract-entries.ts";

function read(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8");
}

/** The members of `GwenContractEntries`, read from the source of schema. */
function contractKeys(): string[] {
  const source = ts.createSourceFile(
    ENTRIES_FILE,
    read(ENTRIES_FILE),
    ts.ScriptTarget.Latest,
    true,
  );
  return source.statements
    .filter(ts.isInterfaceDeclaration)
    .filter((node) => node.name.text === "GwenContractEntries")
    .flatMap((node) => node.members.map((member) => member.name?.getText(source) ?? ""));
}

describe("ADR 0014 contract entries", () => {
  it("ADR 0014 is accepted, linked and names every contract entry", () => {
    expect(existsSync(path.join(repoRoot, ADR_FILE)), `${ADR_FILE} does not exist`).toBe(true);
    const adr = read(ADR_FILE);
    expect(adr).toMatch(/^## Status\n\nAccepted\b/m);
    expect(read(README_FILE)).toContain("](./adr/0014-contract-entries.md)");

    const keys = contractKeys();
    expect(keys.length).toBeGreaterThan(0);
    expect(keys.filter((key) => !adr.includes(`\`#gwen/${key}\``))).toEqual([]);
  });
});
