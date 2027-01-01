import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { RendererErrorCodes } from "../src/errors.js";
import { ScreenErrorCodes } from "../src/screen-errors.js";

const repo = fileURLToPath(new URL("../../..", import.meta.url));
const script = path.join(repo, "scripts/errors-table.mjs");
const TABLE = "packages/renderer-core/errors.table.json";
const GENERATED = "packages/renderer-core/src/errors.generated.ts";
const EN_PAGE = "docs/api/errors.md";
const FR_PAGE = "docs/fr/api/errors.md";
const OTHER = "packages/core/src/errors.ts";
const START = "<!-- errors-table:start RENDERER";
const END = "<!-- errors-table:end RENDERER -->";

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

interface Finding {
  rule: string;
  subject: string;
}

interface CheckResult {
  status: number | null;
  findings: Finding[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readJson(file: string): unknown {
  return JSON.parse(readFileSync(file, "utf8"));
}

function tableNames(file: string, constantsOnly = false): string[] {
  if (!existsSync(file)) return [];
  const table = readJson(file);
  if (!isRecord(table) || !Array.isArray(table.codes)) return [];
  return table.codes.flatMap((entry: unknown) =>
    isRecord(entry) &&
    typeof entry.name === "string" &&
    !(constantsOnly && entry.constant === false)
      ? [`RENDERER:${entry.name}`]
      : [],
  );
}

function region(file: string): string {
  const text = readFileSync(file, "utf8");
  const start = text.indexOf("\n", text.indexOf(START)) + 1;
  return text.slice(start, text.indexOf(END));
}

function outsideRegion(file: string): string {
  const text = readFileSync(file, "utf8");
  const start = text.indexOf("\n", text.indexOf(START)) + 1;
  return text.slice(0, start) + text.slice(text.indexOf(END));
}

function headings(file: string): { code: string; anchor: string }[] {
  return [...region(file).matchAll(/^### (RENDERER:\w+) \{#([\w-]+)\}$/gm)].map((hit) => ({
    code: hit[1] ?? "",
    anchor: hit[2] ?? "",
  }));
}

function copyRepo(): string {
  const base = process.env.TMPDIR ?? path.join(repo, "node_modules/.tmp");
  mkdirSync(base, { recursive: true });
  const dir = mkdtempSync(path.join(base, "errors-table-"));
  dirs.push(dir);
  for (const rel of [TABLE, GENERATED, EN_PAGE, FR_PAGE, OTHER]) {
    if (!existsSync(path.join(repo, rel))) continue;
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    cpSync(path.join(repo, rel), path.join(dir, rel));
  }
  return dir;
}

function run(root: string, mode: "--check" | "--write"): CheckResult {
  const result = spawnSync(
    process.execPath,
    [script, mode, "--package", "renderer-core", "--root", root],
    { encoding: "utf8" },
  );
  const line = result.stdout.trim();
  const parsed: unknown = line === "" ? undefined : JSON.parse(line);
  const raw = isRecord(parsed) && Array.isArray(parsed.findings) ? parsed.findings : [];
  const findings = raw.flatMap((item: unknown) =>
    isRecord(item) && typeof item.rule === "string" && typeof item.subject === "string"
      ? [{ rule: item.rule, subject: item.subject }]
      : [],
  );
  return { status: result.status, findings };
}

function snapshot(root: string): Map<string, string> {
  const files = new Map<string, string>();
  for (const rel of [TABLE, GENERATED, EN_PAGE, FR_PAGE, OTHER]) {
    const file = path.join(root, rel);
    files.set(rel, existsSync(file) ? readFileSync(file, "utf8") : "<missing>");
  }
  return files;
}

describe("renderer-core errors table", () => {
  it("table names match the page anchors and the constants values", () => {
    const names = tableNames(path.join(repo, TABLE));
    const page = headings(path.join(repo, EN_PAGE));
    const values = [...Object.values(RendererErrorCodes), ...Object.values(ScreenErrorCodes)];
    expect(page.map((item) => item.code)).toEqual(names);
    expect(page.map((item) => item.anchor)).toEqual(
      names.map((name) => name.toLowerCase().replace(/[:_]/g, "-")),
    );
    // A code of a development warning has no constant: a constant would ship in production.
    expect([...values].sort()).toEqual(tableNames(path.join(repo, TABLE), true).sort());
  });

  it("RENDERER:ROOT_NO_SIZE is in the error and screen pages", () => {
    const heading = "### RENDERER:ROOT_NO_SIZE {#renderer-root-no-size}";
    for (const page of [EN_PAGE, FR_PAGE]) {
      const entry =
        region(path.join(repo, page)).split(`${heading}\n\n`)[1]?.split("\n### ")[0] ?? "";
      expect(entry, page).toContain("Cause. ");
      expect(entry, page).toContain("Fix. ");
    }
    for (const page of ["docs/rendering/screen.md", "docs/fr/rendering/screen.md"]) {
      const rows = readFileSync(path.join(repo, page), "utf8").split("\n");
      expect(
        rows.filter((row) => row.startsWith("| `RENDERER:ROOT_NO_SIZE` |")),
        page,
      ).toHaveLength(1);
    }
  });

  it("IMAGE_LOAD_FAILED says how to mend an SVG", () => {
    const heading = "### RENDERER:IMAGE_LOAD_FAILED {#renderer-image-load-failed}";
    for (const [page, empty] of [
      [EN_PAGE, "size is 0"],
      [FR_PAGE, "taille est 0"],
    ] as const) {
      const entry =
        region(path.join(repo, page)).split(`${heading}\n\n`)[1]?.split("\n### ")[0] ?? "";
      const [cause = "", fix = ""] = entry.split(" Fix. ");
      expect(cause, page).toContain("SVG");
      expect(cause, page).toContain(empty);
      // The size in the file first, the CSP second.
      expect(fix, page).toMatch(/`width`.*`height`.*`connect-src`.*`data:`.*`img-src`/);
    }
  });

  it("check passes on the repo with the pages unchanged", () => {
    const result = run(repo, "--check");
    expect(result.status).toBe(0);
    expect(result.findings).toEqual([]);
  });

  it("check fails and names the stale page when a French text changes", () => {
    const dir = copyRepo();
    const before = snapshot(dir);
    const first = run(dir, "--check");
    expect(first.status).toBe(0);
    expect(first.findings).toEqual([]);

    const tableFile = path.join(dir, TABLE);
    const table = readJson(tableFile);
    if (!isRecord(table) || !Array.isArray(table.codes)) throw new Error("table has no codes");
    const entry: unknown = table.codes[0];
    if (!isRecord(entry) || !isRecord(entry.fr)) throw new Error("entry has no fr text");
    entry.fr.cause = `${String(entry.fr.cause)} Texte changé.`;
    writeFileSync(tableFile, `${JSON.stringify(table, null, 2)}\n`);
    const edited = snapshot(dir);

    const second = run(dir, "--check");
    const third = run(dir, "--check");
    expect(second.status).toBe(1);
    expect(second.findings).toEqual([{ rule: "stale", subject: FR_PAGE }]);
    expect(third).toEqual(second);
    expect(snapshot(dir)).toEqual(edited);
    for (const rel of [GENERATED, EN_PAGE, FR_PAGE, OTHER]) {
      expect(edited.get(rel)).toBe(before.get(rel));
    }
  });

  it("write adds a new code to the constants and both pages without touching another package", () => {
    const dir = copyRepo();
    const tableFile = path.join(dir, TABLE);
    expect(existsSync(tableFile)).toBe(true);
    const before = snapshot(dir);
    const countBefore = tableNames(tableFile).length;
    const table = readJson(tableFile);
    if (!isRecord(table) || !Array.isArray(table.codes)) throw new Error("table has no codes");
    table.codes.push({
      name: "NEW_CODE",
      kind: "error",
      en: { cause: "A new case.", fix: "Handle it." },
      fr: { cause: "Un nouveau cas.", fix: "Traitez-le." },
    });
    writeFileSync(tableFile, `${JSON.stringify(table, null, 2)}\n`);

    const result = run(dir, "--write");
    expect(result.status).toBe(0);
    expect(tableNames(tableFile)).toHaveLength(countBefore + 1);
    const generated = readFileSync(path.join(dir, GENERATED), "utf8");
    const group = generated.slice(
      generated.indexOf("export const RendererErrorCodes"),
      generated.indexOf("export const ScreenErrorCodes"),
    );
    expect(group).toContain('NEW_CODE: "RENDERER:NEW_CODE"');
    for (const page of [EN_PAGE, FR_PAGE]) {
      expect(region(path.join(dir, page))).toContain("### RENDERER:NEW_CODE {#renderer-new-code}");
      expect(outsideRegion(path.join(dir, page))).toBe(outsideRegion(path.join(repo, page)));
    }
    const after = snapshot(dir);
    expect(after.get(OTHER)).toBe(before.get(OTHER));
    expect(after.get(GENERATED)).not.toBe(before.get(GENERATED));
  });

  it("check fails and names the generated file after a hand edit", () => {
    const dir = copyRepo();
    const first = run(dir, "--check");
    expect(first.status).toBe(0);
    expect(first.findings).toEqual([]);

    const file = path.join(dir, GENERATED);
    const edited = readFileSync(file, "utf8").replace(
      '"RENDERER:MOUNT_FAILED"',
      '"RENDERER:MOUNT_FAILED_EDITED"',
    );
    writeFileSync(file, edited);

    const second = run(dir, "--check");
    expect(second.status).toBe(1);
    expect(second.findings).toEqual([{ rule: "stale", subject: GENERATED }]);
    expect(readFileSync(file, "utf8")).toBe(edited);
  });
});
