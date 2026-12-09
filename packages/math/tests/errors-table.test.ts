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

const testDir = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(testDir, "../../..");
const script = path.join(repo, "scripts/errors-table.mjs");

const TABLE = "packages/math/errors.table.json";
const GENERATED = "packages/math/src/errors.generated.ts";
const EN_PAGE = "docs/api/errors.md";
const FR_PAGE = "docs/fr/api/errors.md";
const WRITE = "node scripts/errors-table.mjs --write";

// Pinned base facts.
const ANCHOR = "{#math-invalid-hex-color}";
const VALUE = "MATH:INVALID_HEX_COLOR";
const HEADING = `### ${VALUE} ${ANCHOR}`;
const EN_LINE =
  "Cause. `colorFromHex` received a string that is not `#RGB`, `#RGBA`, `#RRGGBB`, or `#RRGGBBAA`. Fix. Use one of those forms.";
const FR_LINE =
  "Cause. `colorFromHex` a reçu une chaîne qui n'est pas `#RGB`, `#RGBA`, `#RRGGBB` ou `#RRGGBBAA`. Fix. Utilisez l'une de ces formes.";
const OPEN = `<!-- errors-table:start MATH | ${WRITE} -->`;
const CLOSE = "<!-- errors-table:end MATH -->";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readText(rel: string): string {
  return readFileSync(path.join(repo, rel), "utf8");
}

function readJson(file: string): Record<string, unknown> {
  const value: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (!isRecord(value)) throw new Error(`${file} is not an object`);
  return value;
}

function entryNames(table: Record<string, unknown>): string[] {
  const codes = table.codes;
  if (!Array.isArray(codes)) return [];
  const names: string[] = [];
  for (const entry of codes) {
    if (isRecord(entry) && typeof entry.name === "string") names.push(entry.name);
  }
  return names;
}

function regionOf(page: string): string {
  const lines = page.split("\n");
  const start = lines.indexOf(OPEN);
  const end = lines.indexOf(CLOSE);
  return lines.slice(start + 1, end).join("\n");
}

function headingNames(page: string): string[] {
  return [...regionOf(page).matchAll(/^### MATH:(\w+) \{#/gm)].map((match) => match[1] ?? "");
}

function withoutRegion(page: string): string {
  const lines = page.split("\n");
  const start = lines.indexOf(OPEN);
  const end = lines.indexOf(CLOSE);
  return [...lines.slice(0, start + 1), ...lines.slice(end)].join("\n");
}

/** A temp root holding the math table, its generated file and both pages. */
function copyRoot(): string {
  expect(existsSync(path.join(repo, TABLE))).toBe(true);
  expect(existsSync(path.join(repo, GENERATED))).toBe(true);
  const root = mkdtempSync(path.join(tmpdir(), "math-errors-table-"));
  roots.push(root);
  for (const rel of [TABLE, GENERATED, EN_PAGE, FR_PAGE]) {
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
      else files.set(path.relative(root, full), readFileSync(full).toString("base64"));
    }
  };
  walk(root);
  return files;
}

interface Run {
  status: number | null;
  subjects: string[];
  stdout: string;
}

function run(root: string, args: string[]): Run {
  const result = spawnSync(process.execPath, [script, ...args, "--root", root], {
    cwd: repo,
    encoding: "utf8",
  });
  const subjects: string[] = [];
  const parsed: unknown = result.stdout.trim() === "" ? null : JSON.parse(result.stdout);
  if (isRecord(parsed) && Array.isArray(parsed.findings)) {
    for (const finding of parsed.findings) {
      if (isRecord(finding) && typeof finding.subject === "string") subjects.push(finding.subject);
    }
  }
  return { status: result.status, subjects, stdout: result.stdout };
}

function editJson(file: string, edit: (table: Record<string, unknown>) => void): void {
  const table = readJson(file);
  edit(table);
  writeFileSync(file, `${JSON.stringify(table, null, 2)}\n`);
}

function entries(table: Record<string, unknown>): Record<string, unknown>[] {
  const codes = table.codes;
  if (!Array.isArray(codes)) throw new Error("codes is not an array");
  const list: Record<string, unknown>[] = [];
  for (const entry of codes) {
    if (!isRecord(entry)) throw new Error("entry is not an object");
    list.push(entry);
  }
  return list;
}

describe("math errors table", () => {
  it("table names match the page anchors and the constant values", () => {
    expect(existsSync(path.join(repo, TABLE))).toBe(true);
    expect(existsSync(path.join(repo, GENERATED))).toBe(true);
    const table = readJson(path.join(repo, TABLE));
    expect(table.prefix).toBe("MATH");
    expect(table.const).toBe("MathErrorCodes");
    for (const rel of [EN_PAGE, FR_PAGE]) {
      expect(headingNames(readText(rel))).toEqual(entryNames(table));
      expect(readText(rel)).toContain(HEADING);
    }
    expect(readText(GENERATED)).toContain(`INVALID_HEX_COLOR: "${VALUE}",`);
  });

  it("public MathErrorCodes comes from the generated file and keeps its pair", async () => {
    const source = readText("packages/math/src/errors.ts");
    const generated =
      /(?:import|export)\s*\{([^}]*)\}\s*from\s*"\.\/errors\.generated(?:\.js)?"/.exec(source);
    expect(generated).not.toBeNull();
    const names = (generated?.[1] ?? "")
      .split(",")
      .map((name) => name.trim())
      .filter((name) => name !== "");
    expect(names).toEqual(["MathErrorCodes"]);
    expect(source).not.toMatch(/"MATH:/);
    expect(source).not.toMatch(/INVALID_HEX_COLOR\s*:\s*"/);

    const publicApi = await import("../src/index.js");
    expect(Object.entries(publicApi.MathErrorCodes)).toEqual(
      entryNames(readJson(path.join(repo, TABLE))).map((name) => [name, `MATH:${name}`]),
    );
    expect(Object.keys(publicApi)).not.toContain("ENGINE_CODES");
  });

  it("check mode exits 0 on the repo for math", () => {
    expect(existsSync(path.join(repo, TABLE))).toBe(true);
    const checked = run(repo, ["--check", "--package", "math"]);
    expect({ status: checked.status, subjects: checked.subjects }).toEqual({
      status: 0,
      subjects: [],
    });
    expect(regionOf(readText(EN_PAGE))).toContain(HEADING);
    expect(regionOf(readText(EN_PAGE))).toContain(EN_LINE);
    expect(regionOf(readText(FR_PAGE))).toContain(HEADING);
    expect(regionOf(readText(FR_PAGE))).toContain(FR_LINE);
  });

  it("check mode names the stale page when a French text changes", () => {
    const root = copyRoot();
    expect(run(root, ["--check", "--package", "math"]).status).toBe(0);

    editJson(path.join(root, TABLE), (table) => {
      const first = entries(table)[0];
      if (first === undefined || !isRecord(first.fr)) throw new Error("no fr text");
      first.fr.cause = "Texte français changé.";
    });
    const before = snapshot(root);
    const first = run(root, ["--check", "--package", "math"]);
    const second = run(root, ["--check", "--package", "math"]);

    expect(first.status).toBe(1);
    expect(first.subjects).toEqual([FR_PAGE]);
    expect(second.status).toBe(first.status);
    expect(second.stdout).toBe(first.stdout);
    expect(snapshot(root)).toEqual(before);
  });

  it("write mode adds a new code and touches no other package", () => {
    const root = copyRoot();
    const otherDir = path.join(root, "packages/other");
    mkdirSync(path.join(otherDir, "src"), { recursive: true });
    writeFileSync(
      path.join(otherDir, "errors.table.json"),
      `${JSON.stringify({
        prefix: "OTHER",
        const: "OtherErrorCodes",
        codes: [
          {
            name: "ONE",
            kind: "error",
            en: { cause: "One.", fix: "Fix." },
            fr: { cause: "Un.", fix: "Corriger." },
          },
        ],
      })}\n`,
    );
    const stale = "// stale on purpose\n";
    writeFileSync(path.join(otherDir, "src/errors.generated.ts"), stale);
    for (const rel of [EN_PAGE, FR_PAGE]) {
      const file = path.join(root, rel);
      const text = readFileSync(file, "utf8");
      const region = [
        "## @gwenjs/other",
        "",
        `<!-- errors-table:start OTHER | ${WRITE} -->`,
        "stale other body",
        "<!-- errors-table:end OTHER -->",
        "",
      ].join("\n");
      writeFileSync(file, `${text}\n${region}`);
    }
    const namesBefore = entryNames(readJson(path.join(root, TABLE)));
    editJson(path.join(root, TABLE), (table) => {
      const codes = table.codes;
      if (!Array.isArray(codes)) throw new Error("codes is not an array");
      codes.push({
        name: "NEW_ONE",
        kind: "error",
        en: { cause: "New cause.", fix: "New fix." },
        fr: { cause: "Nouvelle cause.", fix: "Nouveau correctif." },
      });
    });
    const pagesBefore = [EN_PAGE, FR_PAGE].map((rel) =>
      withoutRegion(readFileSync(path.join(root, rel), "utf8")),
    );
    expect(entryNames(readJson(path.join(root, TABLE)))).toEqual([...namesBefore, "NEW_ONE"]);

    const written = run(root, ["--write", "--package", "math"]);

    expect(written.status).toBe(0);
    const generated = readFileSync(path.join(root, GENERATED), "utf8");
    expect(generated).toContain('INVALID_HEX_COLOR: "MATH:INVALID_HEX_COLOR",');
    expect(generated).toContain('NEW_ONE: "MATH:NEW_ONE",');
    expect(readFileSync(path.join(otherDir, "src/errors.generated.ts"), "utf8")).toBe(stale);
    const pagesAfter = [EN_PAGE, FR_PAGE].map((rel) => readFileSync(path.join(root, rel), "utf8"));
    for (const page of pagesAfter) expect(regionOf(page)).toContain("{#math-new-one}");
    expect(pagesAfter.map(withoutRegion)).toEqual(pagesBefore);
  });

  it("check mode names a hand-edited generated file", () => {
    const root = copyRoot();
    const file = path.join(root, GENERATED);
    const edited = `${readFileSync(file, "utf8")}// hand edit\n`;
    writeFileSync(file, edited);

    const checked = run(root, ["--check", "--package", "math"]);

    expect(checked.status).toBe(1);
    expect(checked.subjects).toEqual([GENERATED]);
    expect(readFileSync(file, "utf8")).toBe(edited);
  });
});
