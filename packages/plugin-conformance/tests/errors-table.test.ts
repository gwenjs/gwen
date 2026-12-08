import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const script = path.join(repo, "scripts/errors-table.mjs");

const TABLE = "packages/plugin-conformance/errors.table.json";
const GENERATED = "packages/plugin-conformance/src/errors.generated.ts";
const CODES_FILE = "packages/plugin-conformance/src/error-codes.ts";
const EN_PAGE = "docs/api/errors.md";
const FR_PAGE = "docs/fr/api/errors.md";
const OTHER = ["packages/math/errors.table.json", "packages/math/src/errors.generated.ts"];
const OPEN = "<!-- errors-table:start CONFORMANCE | node scripts/errors-table.mjs --write -->";
const CLOSE = "<!-- errors-table:end CONFORMANCE -->";
const COUNT = 44;

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readText(rel: string, root = repo): string {
  return readFileSync(path.join(root, rel), "utf8");
}

function readTable(root = repo): {
  head: Record<string, unknown>;
  codes: Record<string, unknown>[];
} {
  expect(existsSync(path.join(root, TABLE))).toBe(true);
  const head: unknown = JSON.parse(readText(TABLE, root));
  if (!isRecord(head) || !Array.isArray(head.codes)) throw new Error("table has no codes");
  return { head, codes: head.codes.filter(isRecord) };
}

function writeTable(root: string, head: Record<string, unknown>): void {
  writeFileSync(path.join(root, TABLE), `${JSON.stringify(head, null, 2)}\n`);
}

function regionOf(page: string): string {
  const lines = page.split("\n");
  return lines.slice(lines.indexOf(OPEN) + 1, lines.indexOf(CLOSE)).join("\n");
}

function headingNames(page: string): string[] {
  return [...regionOf(page).matchAll(/^### CONFORMANCE:(\w+) \{#/gm)].map(
    (match) => match[1] ?? "",
  );
}

/** A temp root with the table, its generated file, both pages and one other package. */
function copyRoot(): string {
  const root = mkdtempSync(path.join(tmpdir(), "conformance-errors-table-"));
  roots.push(root);
  for (const rel of [TABLE, GENERATED, EN_PAGE, FR_PAGE, ...OTHER]) {
    if (!existsSync(path.join(repo, rel))) continue;
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    cpSync(path.join(repo, rel), path.join(root, rel));
  }
  return root;
}

function snapshot(root: string): Map<string, string> {
  const files = new Map<string, string>();
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else files.set(path.relative(root, full), readFileSync(full, "utf8"));
    }
  };
  walk(root);
  return files;
}

function run(root: string, mode: "--check" | "--write") {
  const args = [script, mode, "--package", "plugin-conformance", "--root", root];
  const result = spawnSync(process.execPath, args, { cwd: repo, encoding: "utf8" });
  const parsed: unknown = result.stdout.trim() === "" ? null : JSON.parse(result.stdout);
  const findings = isRecord(parsed) && Array.isArray(parsed.findings) ? parsed.findings : [];
  const subjects = findings.filter(isRecord).map((finding) => finding.subject);
  return { status: result.status, subjects, stdout: result.stdout };
}

describe("plugin-conformance errors table", () => {
  it("table names match page anchors and constants values", () => {
    const { head, codes } = readTable();
    const names = codes.map((entry) => entry.name);
    expect(head.prefix).toBe("CONFORMANCE");
    expect(head.const).toBe("ConformanceErrorCodes");
    expect(names).toHaveLength(COUNT);
    expect(headingNames(readText(EN_PAGE))).toEqual(names);
    expect(headingNames(readText(FR_PAGE))).toEqual(names);
    expect(codes.filter((entry) => entry.engine === true || entry.kind === "reserved")).toEqual([]);
    expect(readText(TABLE).split("\n").length).toBeLessThanOrEqual(COUNT * 4 + 6);
    for (const name of names) {
      expect(readText(GENERATED)).toContain(`  ${name}: "CONFORMANCE:${name}",`);
    }
  });

  it("constants keep names and values and come from the generated file", async () => {
    const names = readTable().codes.map((entry) => entry.name);
    const { ConformanceErrorCodes } = await import("../src/index.js");

    expect(Object.entries(ConformanceErrorCodes)).toEqual(
      names.map((name) => [name, `CONFORMANCE:${String(name)}`]),
    );
    expect(readText(CODES_FILE)).toContain(
      'export { ConformanceErrorCodes } from "./errors.generated.js";',
    );
    expect(readText(CODES_FILE)).not.toContain("export const ConformanceErrorCodes");
  });

  it("check mode passes on the repo with plugin-conformance enrolled", () => {
    expect(existsSync(path.join(repo, TABLE))).toBe(true);
    const checked = run(repo, "--check");
    expect({ status: checked.status, subjects: checked.subjects }).toEqual({
      status: 0,
      subjects: [],
    });
  });

  it("check mode fails on a changed French text and names the stale file", () => {
    const root = copyRoot();
    const { head, codes } = readTable(root);
    expect(run(root, "--check").status).toBe(0);
    const first = codes[0];
    if (first === undefined || !isRecord(first.fr)) throw new Error("no fr text");
    first.fr.cause = "Texte français changé.";
    writeTable(root, head);
    const before = snapshot(root);

    const one = run(root, "--check");
    const two = run(root, "--check");

    expect(one.status).toBe(1);
    expect(one.subjects).toEqual([FR_PAGE]);
    expect(two).toEqual(one);
    expect(snapshot(root)).toEqual(before);
  });

  it("new code in write mode reaches constants and both pages, no other package changes", () => {
    const root = copyRoot();
    const { head } = readTable(root);
    if (!Array.isArray(head.codes)) throw new Error("no codes");
    head.codes.push({
      name: "NEW_ONE",
      kind: "error",
      en: { cause: "New cause.", fix: "New fix." },
      fr: { cause: "Nouvelle cause.", fix: "Nouveau correctif." },
    });
    writeTable(root, head);
    const before = snapshot(root);

    const written = run(root, "--write");

    expect(written.status).toBe(0);
    expect(readText(GENERATED, root)).toContain('  NEW_ONE: "CONFORMANCE:NEW_ONE",');
    for (const page of [EN_PAGE, FR_PAGE]) {
      expect(regionOf(readText(page, root))).toContain("{#conformance-new-one}");
      expect(headingNames(readText(page, root))).toHaveLength(COUNT + 1);
    }
    const after = snapshot(root);
    const changed = [...after.keys()].filter((rel) => after.get(rel) !== before.get(rel));
    expect(changed.sort()).toEqual([EN_PAGE, FR_PAGE, GENERATED].sort());
    for (const rel of OTHER) expect(after.get(rel)).toBe(before.get(rel));
  });

  it("hand edit of the generated file fails check and names it", () => {
    const root = copyRoot();
    const file = path.join(root, GENERATED);
    expect(run(root, "--check").status).toBe(0);
    const edited = `${readFileSync(file, "utf8")}// hand edit\n`;
    writeFileSync(file, edited);

    const checked = run(root, "--check");

    expect(checked.status).toBe(1);
    expect(checked.subjects).toEqual([GENERATED]);
    expect(readFileSync(file, "utf8")).toBe(edited);
  });
});
