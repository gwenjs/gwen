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
import { Physics2DErrorCodes } from "../src/errors.js";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const script = path.join(repo, "scripts/errors-table.mjs");

const TABLE = "packages/physics2d/errors.table.json";
const GENERATED = "packages/physics2d/src/errors.generated.ts";
const CODES_FILE = "packages/physics2d/src/errors.ts";
const ENGINE_SOURCE = "crates/gwen-core/src/physics2d/error.rs";
const EN_PAGE = "docs/api/errors.md";
const FR_PAGE = "docs/fr/api/errors.md";
const OTHER = ["packages/math/errors.table.json", "packages/math/src/errors.generated.ts"];
const OPEN = "<!-- errors-table:start PHYSICS2D | node scripts/errors-table.mjs --write -->";
const CLOSE = "<!-- errors-table:end PHYSICS2D -->";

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

function entryOf(codes: Record<string, unknown>[], name: string): Record<string, unknown> {
  const found = codes.find((entry) => entry.name === name);
  if (found === undefined) throw new Error(`no entry ${name}`);
  return found;
}

function regionOf(page: string): string {
  const lines = page.split("\n");
  return lines.slice(lines.indexOf(OPEN) + 1, lines.indexOf(CLOSE)).join("\n");
}

function headingNames(page: string): string[] {
  return [...regionOf(page).matchAll(/^### PHYSICS2D:(\w+) \{#/gm)].map((match) => match[1] ?? "");
}

function engineLiterals(): string[] {
  const names = [...readText(ENGINE_SOURCE).matchAll(/"PHYSICS2D:([A-Z0-9_]+)"/g)];
  return [...new Set(names.map((match) => match[1] ?? ""))].sort();
}

/** A temp root with the table, its generated file, both pages, the engine source and one other package. */
function copyRoot(): string {
  const root = mkdtempSync(path.join(tmpdir(), "physics2d-errors-table-"));
  roots.push(root);
  for (const rel of [TABLE, GENERATED, EN_PAGE, FR_PAGE, ENGINE_SOURCE, ...OTHER]) {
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
  const args = [script, mode, "--package", "physics2d", "--root", root];
  const result = spawnSync(process.execPath, args, { cwd: repo, encoding: "utf8" });
  const parsed: unknown = result.stdout.trim() === "" ? null : JSON.parse(result.stdout);
  const findings = isRecord(parsed) && Array.isArray(parsed.findings) ? parsed.findings : [];
  const rows = findings.filter(isRecord);
  return {
    status: result.status,
    subjects: rows.map((finding) => finding.subject),
    rules: rows.map((finding) => finding.rule),
    stdout: result.stdout,
  };
}

describe("physics2d errors table", () => {
  it("table names match the page anchors and the constants values", () => {
    const { head, codes } = readTable();
    const names = codes.map((entry) => entry.name);
    expect(head.prefix).toBe("PHYSICS2D");
    expect(head.const).toBe("Physics2DErrorCodes");
    expect(headingNames(readText(EN_PAGE))).toEqual(names);
    expect(headingNames(readText(FR_PAGE))).toEqual(names);
    expect(readText(TABLE).split("\n").length).toBeLessThanOrEqual(names.length * 4 + 6);
    const values = Object.values(Physics2DErrorCodes);
    expect(values).toHaveLength(codes.filter((entry) => entry.constant !== false).length);
    for (const value of values) expect(names).toContain(value.slice("PHYSICS2D:".length));
    for (const value of values) expect(readText(GENERATED)).toContain(`: "${value}",`);
  });

  it("constants keep names and values and come from the generated file", () => {
    const names = readTable()
      .codes.filter((entry) => entry.constant !== false)
      .map((entry) => entry.name);

    expect(Object.entries(Physics2DErrorCodes)).toEqual(
      names.map((name) => [name, `PHYSICS2D:${String(name)}`]),
    );
    expect(readText(CODES_FILE)).toContain('from "./errors.generated.js";');
    expect(readText(CODES_FILE)).not.toContain("export const Physics2DErrorCodes");
  });

  it("check passes on the repo with the pages unchanged", () => {
    expect(existsSync(path.join(repo, TABLE))).toBe(true);
    const checked = run(repo, "--check");
    expect({ status: checked.status, subjects: checked.subjects }).toEqual({
      status: 0,
      subjects: [],
    });
  });

  it("check fails and names the stale page when a French text changes", () => {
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

  it("check fails and names the generated file after a hand edit", () => {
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

  it("engine marks equal the 13 literals of the engine source", () => {
    const marked = readTable()
      .codes.filter((entry) => entry.engine === true)
      .map((entry) => String(entry.name))
      .sort();

    expect(marked).toEqual(engineLiterals());
  });

  it("check fails and names the code when an engine mark is removed", () => {
    const root = copyRoot();
    const { head, codes } = readTable(root);
    expect(run(root, "--check").status).toBe(0);
    entryOf(codes, "BODY_NOT_FOUND").engine = false;
    writeTable(root, head);

    const checked = run(root, "--check");

    expect(checked.status).toBe(1);
    expect(checked.rules).toEqual(["engine"]);
    expect(checked.subjects).toEqual(["PHYSICS2D:BODY_NOT_FOUND"]);
  });

  it("check fails and names the code when an extra engine mark is added", () => {
    const root = copyRoot();
    const { head, codes } = readTable(root);
    expect(run(root, "--check").status).toBe(0);
    entryOf(codes, "INVALID_LAYERS").engine = true;
    writeTable(root, head);

    const checked = run(root, "--check");

    expect(checked.status).toBe(1);
    expect(checked.rules).toEqual(["engine"]);
    expect(checked.subjects).toEqual(["PHYSICS2D:INVALID_LAYERS"]);
  });

  it("dev warnings have no constant and STALE_BODY_HANDLE has a fix and no known difference", () => {
    const { head, codes } = readTable();

    for (const entry of codes.filter((candidate) => candidate.constant === false)) {
      expect(readText(GENERATED)).not.toContain(`PHYSICS2D:${String(entry.name)}"`);
    }
    expect("knownDifferences" in head).toBe(false);
    const stale = entryOf(codes, "STALE_BODY_HANDLE");
    for (const lang of ["en", "fr"]) {
      const text: unknown = stale[lang];
      expect(isRecord(text) && typeof text.fix === "string" && text.fix !== "", lang).toBe(true);
    }
  });

  it("write adds a new code to the constants and both pages without touching another package", () => {
    const root = copyRoot();
    const { head } = readTable(root);
    if (!Array.isArray(head.codes)) throw new Error("no codes");
    const countBefore = head.codes.length;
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
    expect(readText(GENERATED, root)).toContain('  NEW_ONE: "PHYSICS2D:NEW_ONE",');
    for (const page of [EN_PAGE, FR_PAGE]) {
      expect(regionOf(readText(page, root))).toContain("{#physics2d-new-one}");
      expect(headingNames(readText(page, root))).toHaveLength(countBefore + 1);
    }
    const after = snapshot(root);
    const changed = [...after.keys()].filter((rel) => after.get(rel) !== before.get(rel));
    expect(changed.sort()).toEqual([EN_PAGE, FR_PAGE, GENERATED].sort());
    for (const rel of OTHER) expect(after.get(rel)).toBe(before.get(rel));
  });
  it("the mismatch text names CORE:WASM_EXPORT_MISSING in EN and FR", () => {
    const entry = entryOf(readTable().codes, "WASM_VARIANT_MISMATCH");
    for (const [lang, page] of [
      ["en", EN_PAGE],
      ["fr", FR_PAGE],
    ] as const) {
      const text = entry[lang];
      if (!isRecord(text)) throw new Error(`no ${lang} text`);
      expect(String(text.cause), `table ${lang}`).toContain("`CORE:WASM_EXPORT_MISSING`");
      const heading = "### PHYSICS2D:WASM_VARIANT_MISMATCH {#physics2d-wasm-variant-mismatch}";
      const region = regionOf(readText(page));
      const start = region.indexOf(heading);
      expect(start, `${page} has the heading`).toBeGreaterThanOrEqual(0);
      const next = region.indexOf("\n### ", start + heading.length);
      const section = region.slice(start, next === -1 ? undefined : next);
      expect(section, page).toContain("`CORE:WASM_EXPORT_MISSING`");
    }
  });

  it("the query cause names joints and the character", () => {
    for (const page of [EN_PAGE, FR_PAGE]) {
      const region = regionOf(readText(page));
      const entry = region.split("### PHYSICS2D:INVALID_QUERY ")[1]?.split("\n### ")[0] ?? "";
      expect(entry, page).toContain("`useJoint`");
      expect(entry, page).toContain("`useCharacterController`");
    }
  });
});
