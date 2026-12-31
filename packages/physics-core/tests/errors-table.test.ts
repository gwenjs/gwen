/**
 * The error table of physics-core, its namespace and its entries in both pages.
 */

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GWEN_DOCS_BASE, GWEN_ERROR_NAMESPACES } from "@gwenjs/schema";
import { describe, expect, it } from "vitest";
import * as api from "../src/index.js";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const TABLE = path.join(repo, "packages/physics-core/errors.table.json");
const PAGES = ["docs/api/errors.md", "docs/fr/api/errors.md"];
const HEADING = "### PHYSICS:INVALID_COLLISION_GROUPS {#physics-invalid-collision-groups}";

/** The lines of the PHYSICS region of a page. */
function region(rel: string): string[] {
  const lines = readFileSync(path.join(repo, rel), "utf8").split("\n");
  const open = lines.findIndex((line) => line.startsWith("<!-- errors-table:start PHYSICS |"));
  const close = lines.indexOf("<!-- errors-table:end PHYSICS -->");
  return open === -1 || close === -1 ? [] : lines.slice(open + 1, close);
}

/** The text of one code in a page, up to the next one. */
function entry(rel: string, code: string): string {
  const text = region(rel).join("\n");
  return text.split(`### PHYSICS:${code} `)[1]?.split("\n### ")[0] ?? "";
}

describe("physics-core errors table", () => {
  it("the PHYSICS table is registered and both pages hold its code", () => {
    expect(existsSync(TABLE), `${TABLE} exists`).toBe(true);
    const table: unknown = JSON.parse(readFileSync(TABLE, "utf8"));
    expect(table).toMatchObject({
      prefix: "PHYSICS",
      const: "PhysicsErrorCodes",
      codes: expect.arrayContaining([
        expect.objectContaining({ name: "INVALID_COLLISION_GROUPS" }),
      ]),
    });
    expect(api.PhysicsErrorCodes).toMatchObject({
      INVALID_COLLISION_GROUPS: "PHYSICS:INVALID_COLLISION_GROUPS",
    });
    expect(GWEN_ERROR_NAMESPACES["PHYSICS"]).toEqual({
      owner: "physics-core",
      docsBase: GWEN_DOCS_BASE,
    });
    for (const rel of PAGES) expect(region(rel), rel).toContain(HEADING);
    const script = path.join(repo, "scripts/errors-table.mjs");
    const check = spawnSync(process.execPath, [script, "--check", "--package", "physics-core"], {
      cwd: repo,
      encoding: "utf8",
    });
    expect(check.status, check.stdout).toBe(0);
  });

  it("group codes", () => {
    const table: unknown = JSON.parse(readFileSync(TABLE, "utf8"));
    expect(table).toMatchObject({
      shake: ["ContactCodes"],
      codes: [
        { name: "INVALID_COLLISION_GROUPS" },
        { name: "LAYER_OPTION_REMOVED", kind: "warning", constant: false },
        // Dev only too: its constant has a module of its own, which a production build drops.
        { name: "CONTACT_EXPIRED", kind: "error", const: "ContactCodes" },
        { name: "MADE_IN_STATE", kind: "error" },
      ],
    });
    // A warning has no constant: a production build ships none of its text.
    expect(api.PhysicsErrorCodes).toEqual({
      INVALID_COLLISION_GROUPS: "PHYSICS:INVALID_COLLISION_GROUPS",
      MADE_IN_STATE: "PHYSICS:MADE_IN_STATE",
    });
    for (const rel of PAGES) {
      expect(region(rel), rel).toContain(
        "### PHYSICS:LAYER_OPTION_REMOVED {#physics-layer-option-removed}",
      );
    }
  });

  it("removed layer option code", () => {
    const table: unknown = JSON.parse(readFileSync(TABLE, "utf8"));
    expect(table).toMatchObject({
      codes: expect.arrayContaining([
        expect.objectContaining({
          name: "LAYER_OPTION_REMOVED",
          kind: "warning",
          constant: false,
        }),
      ]),
    });
    expect(JSON.stringify(table)).not.toContain("GROUP_AND_LAYER");
    expect(api.PhysicsErrorCodes).not.toHaveProperty("LAYER_OPTION_REMOVED");
    for (const rel of PAGES) {
      expect(region(rel), rel).toContain(
        "### PHYSICS:LAYER_OPTION_REMOVED {#physics-layer-option-removed}",
      );
      expect(region(rel).join("\n"), rel).not.toContain("GROUP_AND_LAYER");
    }
  });

  it("causes name every caller", () => {
    for (const rel of PAGES) {
      expect(entry(rel, "CONTACT_EXPIRED"), rel).toContain("`onContact`");
    }
  });

  it("the group entry names linkGroups", () => {
    for (const rel of PAGES) {
      const [cause = "", fix = ""] = entry(rel, "INVALID_COLLISION_GROUPS").split(" Fix. ");
      expect(cause, `${rel} cause`).toContain("`linkGroups`");
      expect(fix, `${rel} fix`).toContain("`linkGroups`");
    }
  });

  it("the second table code is unknown", () => {
    const files = [
      "packages/physics-core/errors.table.json",
      "packages/physics-core/src/errors.generated.ts",
      ...PAGES,
    ];
    const holding = files.filter((rel) =>
      /SECOND_COLLISION_TABLE|second-collision-table/.test(
        readFileSync(path.join(repo, rel), "utf8"),
      ),
    );
    expect(holding).toEqual([]);
    expect(api.PhysicsErrorCodes).not.toHaveProperty("SECOND_COLLISION_TABLE");
  });

  it("the group limit holds in both dimensions", () => {
    const table: unknown = JSON.parse(readFileSync(TABLE, "utf8"));
    expect(table).toMatchObject({
      codes: expect.arrayContaining([
        expect.objectContaining({
          name: "INVALID_COLLISION_GROUPS",
          en: expect.objectContaining({ cause: expect.not.stringContaining("in 2D") }),
          fr: expect.objectContaining({ cause: expect.not.stringContaining("en 2D") }),
        }),
      ]),
    });
    const generated = readFileSync(
      path.join(repo, "packages/physics-core/src/errors.generated.ts"),
      "utf8",
    ).split("\n");
    // The doc comment of a constant is the line above it: the EN cause.
    const at = generated.findIndex((line) => line.includes("INVALID_COLLISION_GROUPS:"));
    const texts = [
      [generated[at - 1] ?? "", "33rd group of a world", "in 2D"],
      [entry("docs/api/errors.md", "INVALID_COLLISION_GROUPS"), "33rd group of a world", "in 2D"],
      [
        entry("docs/fr/api/errors.md", "INVALID_COLLISION_GROUPS"),
        "33e groupe d'un monde",
        "en 2D",
      ],
    ] as const;
    for (const [text, limit, only] of texts) {
      expect(text).toContain(limit);
      expect(text).not.toContain(only);
    }
  });
});
