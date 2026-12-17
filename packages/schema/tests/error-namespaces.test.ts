import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { GWEN_ERROR_NAMESPACES } from "../src/index";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const PAGES = [
  { rel: "docs/api/errors.md", heading: "Namespaces" },
  { rel: "docs/fr/api/errors.md", heading: "Espaces de noms" },
];
const ROW = /^\|\s*`([A-Z][A-Z0-9_]*)`\s*\|\s*`@gwenjs\/([^`]+)`[^|]*\|[^|]*\|\s*`([^`]+)`\s*\|$/gm;

interface Row {
  readonly prefix: string;
  readonly owner: string;
  readonly docsBase: string;
}

/** The rows of the namespace table of a docs page: prefix, owner package name without `@gwenjs/`, docsBase. */
function rowsOf(rel: string, heading: string): Row[] {
  const section =
    readFileSync(path.join(repo, rel), "utf8")
      .split(/^## /m)
      .find((part) => part.startsWith(`${heading}\n`)) ?? "";
  return [...section.matchAll(ROW)].map((hit) => ({
    prefix: hit[1] ?? "",
    owner: hit[2] ?? "",
    docsBase: hit[3] ?? "",
  }));
}

describe("GWEN_ERROR_NAMESPACES", () => {
  it("the constant equals the namespace rows of docs/api/errors.md and its FR twin", () => {
    expect(typeof GWEN_ERROR_NAMESPACES).toBe("object");
    for (const page of PAGES) {
      const rows = rowsOf(page.rel, page.heading);
      expect(rows.length, `${page.rel} has namespace rows`).toBeGreaterThanOrEqual(15);
      expect(Object.keys(GWEN_ERROR_NAMESPACES), page.rel).toEqual(rows.map((row) => row.prefix));
      expect(GWEN_ERROR_NAMESPACES, page.rel).toEqual(
        Object.fromEntries(
          rows.map((row) => [row.prefix, { owner: row.owner, docsBase: row.docsBase }]),
        ),
      );
    }
  });

  it("holds INPUT and RENDERER_HTML", () => {
    expect(GWEN_ERROR_NAMESPACES.INPUT).toEqual({
      owner: "input",
      docsBase: "https://gwenjs.github.io/input",
    });
    expect(GWEN_ERROR_NAMESPACES.RENDERER_HTML).toEqual({
      owner: "renderer-html",
      docsBase: "https://gwenjs.github.io/renderer-html",
    });
  });

  it("freezes the record and each row", () => {
    expect(typeof GWEN_ERROR_NAMESPACES).toBe("object");
    expect(Object.isFrozen(GWEN_ERROR_NAMESPACES)).toBe(true);
    for (const [prefix, row] of Object.entries(GWEN_ERROR_NAMESPACES)) {
      expect(Object.isFrozen(row), `row ${prefix}`).toBe(true);
    }
    expect(() =>
      Object.defineProperty(GWEN_ERROR_NAMESPACES, "EXTRA", {
        value: { owner: "x", docsBase: "y" },
      }),
    ).toThrow(TypeError);
    expect(Object.hasOwn(GWEN_ERROR_NAMESPACES, "EXTRA")).toBe(false);
    expect(() =>
      Object.defineProperty(GWEN_ERROR_NAMESPACES.CORE ?? {}, "owner", { value: "evil" }),
    ).toThrow(TypeError);
    expect(GWEN_ERROR_NAMESPACES.CORE?.owner).toBe("core");
  });
});
