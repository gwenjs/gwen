import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as schema from "@gwenjs/schema";

const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Every `CORE:NAME` of `packages/core/errors.table.json`. */
function coreTableCodes(): string[] {
  const raw: unknown = JSON.parse(
    readFileSync(path.join(pkgRoot, "..", "core", "errors.table.json"), "utf8"),
  );
  const codes: unknown = typeof raw === "object" && raw !== null && "codes" in raw ? raw.codes : [];
  if (!Array.isArray(codes)) return [];
  return codes.flatMap((item: unknown) => {
    const name =
      typeof item === "object" && item !== null && "name" in item ? item.name : undefined;
    return typeof name === "string" ? [`CORE:${name}`] : [];
  });
}

describe("introspection contract", () => {
  it("exports the introspection service key", () => {
    expect(schema.GWEN_INTROSPECTION_SERVICE).toBe("introspection");
  });

  it("exports contract version 2", () => {
    expect(schema.GWEN_INTROSPECTION_VERSION).toBe(2);
  });

  it("exports a default maxPageSize of 1000", () => {
    expect(schema.GWEN_INTROSPECTION_DEFAULT_MAX_PAGE).toBe(1000);
  });

  it("exports a frozen code table with PAGE_INVALID", () => {
    expect(typeof schema.GWEN_INTROSPECTION_ERROR_CODES).toBe("object");
    expect(Object.isFrozen(schema.GWEN_INTROSPECTION_ERROR_CODES)).toBe(true);
    const table = coreTableCodes();
    const entries = Object.entries(schema.GWEN_INTROSPECTION_ERROR_CODES);
    expect(Object.keys(schema.GWEN_INTROSPECTION_ERROR_CODES)).toContain("PAGE_INVALID");
    for (const [, value] of entries) expect(table).toContain(value);
  });

  it("the introspection module imports no @gwenjs package", () => {
    const file = path.join(pkgRoot, "src", "introspection.ts");
    expect(existsSync(file)).toBe(true);
    const text = readFileSync(file, "utf8");
    const imports = [...text.matchAll(/["']@gwenjs\//g)].map((match) => match[0]);
    expect(imports).toEqual([]);
  });

  it("the entity row of both schema pages says a dormant entity is returned", () => {
    const repoRoot = path.join(pkgRoot, "..", "..");
    for (const file of ["docs/api/schema.md", "docs/fr/api/schema.md"]) {
      const rows = readFileSync(path.join(repoRoot, file), "utf8")
        .split("\n")
        .filter((line) => line.startsWith("| `entity` | `(id: bigint)"));
      expect(rows).toHaveLength(1);
      const row = rows[0] ?? "";
      expect(row).not.toMatch(/awake|éveillée/);
      expect(row).toContain("`dormant: true`");
    }
  });
});
