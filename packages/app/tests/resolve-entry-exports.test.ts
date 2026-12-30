import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import * as resolveEntry from "../src/resolve.js";

describe("@gwenjs/app/resolve entry", () => {
  it("resolve entry drops resolveLoadedConfig, keeps resolveGwenConfig", () => {
    const names = Object.keys(resolveEntry);
    expect(names).not.toContain("resolveLoadedConfig");
    expect(typeof resolveEntry.resolveGwenConfig).toBe("function");
  });

  it("resolve entry lists the types InstalledModule and OptionSource", () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const file = path.resolve(here, "../src/resolve.ts");
    const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest);
    const types = source.statements.flatMap((node) => {
      if (!ts.isExportDeclaration(node) || !node.isTypeOnly) return [];
      const clause = node.exportClause;
      return clause && ts.isNamedExports(clause)
        ? clause.elements.map((element) => element.name.text)
        : [];
    });

    expect(types).toEqual(expect.arrayContaining(["InstalledModule", "OptionSource"]));
  });

  it("exports it", () => {
    expect(resolveEntry).toHaveProperty("readPackageIssues", expect.any(Function));
    const file = fileURLToPath(new URL("../src/resolve.ts", import.meta.url));

    expect(readFileSync(file, "utf8")).toMatch(/export type \{[^}]*\bPackageIssue\b/);
  });

  it("lists GwenPackageError", () => {
    const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
    const snapshot: unknown = JSON.parse(read("public-api.snap.json"));
    const regions = read("README.md").split("<!-- readme-exports:start ");

    expect(resolveEntry).toHaveProperty("GwenPackageError", expect.any(Function));
    expect(snapshot).toHaveProperty(
      ["./resolve", "values"],
      expect.arrayContaining(["GwenPackageError"]),
    );
    expect(regions.find((region) => region.startsWith("./resolve "))).toContain(
      "`GwenPackageError`",
    );
  });

  it("snapshot and README list readListedPackages", () => {
    const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
    const snapshot: unknown = JSON.parse(read("public-api.snap.json"));
    const [prose, ...regions] = read("README.md").split("<!-- readme-exports:start ");

    expect(snapshot).toHaveProperty(
      ["./resolve", "values"],
      expect.arrayContaining(["readListedPackages"]),
    );
    expect(regions.find((region) => region.startsWith("./resolve "))).toContain(
      "`readListedPackages`",
    );
    expect(prose?.split("`readListedPackages(root)`")).toHaveLength(2);
  });

  it("lists ProjectInspection", () => {
    expect(new resolveEntry.GwenApp()).toHaveProperty("inspect", expect.any(Function));
    const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
    const snapshot: unknown = JSON.parse(read("public-api.snap.json"));
    const regions = read("README.md").split("<!-- readme-exports:start ");

    expect(read("src/resolve.ts")).toMatch(/export type \{[^}]*\bProjectInspection\b/);
    expect(snapshot).toHaveProperty(
      ["./resolve", "types"],
      expect.arrayContaining(["ProjectInspection"]),
    );
    expect(regions.find((region) => region.startsWith("./resolve "))).toContain(
      "`ProjectInspection`",
    );
  });
});
