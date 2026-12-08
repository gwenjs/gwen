// packages/schema/tests/errors-table.test.ts
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const script = path.join(repo, "scripts/errors-table.mjs");
const TABLE = "packages/schema/errors.table.json";
const GENERATED = "packages/schema/src/errors.generated.ts";
const PAGES = ["docs/api/errors.md", "docs/fr/api/errors.md"];
const EN_PAGE = "docs/api/errors.md";
const FR_PAGE = "docs/fr/api/errors.md";

/** No code left: the two phantom codes left with #774. */
const NAMES: string[] = [];

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function record(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  return Object.fromEntries(Object.entries(value));
}

/** The table of a root, parsed. A missing file fails an assertion, never an ENOENT. */
function readTable(root: string): Record<string, unknown> {
  const file = path.join(root, TABLE);
  expect(existsSync(file), `${TABLE} exists`).toBe(true);
  const table = record(JSON.parse(existsSync(file) ? readFileSync(file, "utf8") : "{}"));
  expect(table, `${TABLE} is an object`).toBeDefined();
  return table ?? {};
}

function entriesOf(table: Record<string, unknown>): Record<string, unknown>[] {
  const codes = table.codes;
  expect(Array.isArray(codes), "codes is an array").toBe(true);
  if (!Array.isArray(codes)) return [];
  const out: Record<string, unknown>[] = [];
  for (const item of codes) {
    const entry = record(item);
    expect(entry, "each code is an object").toBeDefined();
    if (entry !== undefined) out.push(entry);
  }
  return out;
}

/** The lines of one marked region of a page. */
function region(text: string, prefix: string): string[] {
  const all = text.split("\n");
  const open = all.findIndex((line) => line.startsWith(`<!-- errors-table:start ${prefix} |`));
  const close = all.indexOf(`<!-- errors-table:end ${prefix} -->`);
  expect(open, `start marker ${prefix}`).toBeGreaterThanOrEqual(0);
  expect(close, `end marker ${prefix}`).toBeGreaterThan(open);
  return all.slice(open + 1, close);
}

/** A page with the lines of one region cut out. */
function outside(text: string, prefix: string): string[] {
  const all = text.split("\n");
  const open = all.findIndex((line) => line.startsWith(`<!-- errors-table:start ${prefix} |`));
  const close = all.indexOf(`<!-- errors-table:end ${prefix} -->`);
  return [...all.slice(0, open + 1), ...all.slice(close)];
}

function headings(text: string, prefix: string): { name: string; anchor: string }[] {
  const out: { name: string; anchor: string }[] = [];
  for (const line of region(text, prefix)) {
    const hit = new RegExp(`^### ${prefix}:([A-Z0-9_]+) \\{#([a-z0-9-]+)\\}$`).exec(line);
    if (hit?.[1] !== undefined && hit[2] !== undefined) out.push({ name: hit[1], anchor: hit[2] });
  }
  return out;
}

function anchorName(anchor: string, prefix: string): string {
  return anchor
    .slice(prefix.length + 1)
    .toUpperCase()
    .replaceAll("-", "_");
}

/** A temp root with the table, the generated file and both pages of the repo. */
function copyRoot(): string {
  const root = mkdtempSync(path.join(tmpdir(), "schema-errors-table-"));
  roots.push(root);
  readTable(repo);
  for (const rel of [TABLE, GENERATED, ...PAGES]) {
    const from = path.join(repo, rel);
    if (!existsSync(from)) continue;
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), readFileSync(from));
  }
  return root;
}

function run(root: string, args: string[]) {
  const result = spawnSync(process.execPath, [script, ...args, "--root", root], {
    cwd: repo,
    encoding: "utf8",
  });
  const out = result.stdout.trim();
  const parsed = out === "" ? undefined : record(JSON.parse(out));
  const findings = Array.isArray(parsed?.findings) ? parsed.findings : [];
  const subjects: string[] = [];
  for (const item of findings) {
    const subject = record(item)?.subject;
    if (typeof subject === "string") subjects.push(subject);
  }
  return { status: result.status, subjects };
}

function bytes(root: string, rel: string): string {
  return readFileSync(path.join(root, rel), "utf8");
}

function seedMath(root: string): void {
  const dir = path.join(root, "packages/math");
  mkdirSync(dir, { recursive: true });
  const table = {
    prefix: "MATH",
    const: "MathErrorCodes",
    codes: [
      {
        name: "SEED_ONE",
        kind: "error",
        en: { cause: "Seed cause.", fix: "Seed fix." },
        fr: { cause: "Cause graine.", fix: "Correction graine." },
      },
    ],
  };
  writeFileSync(path.join(dir, "errors.table.json"), `${JSON.stringify(table)}\n`);
  expect(run(root, ["--write", "--package", "math"]).status).toBe(0);
}

/** Every source file under a folder, as a path relative to the repo. */
function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const item of readdirSync(path.join(repo, dir), { withFileTypes: true })) {
    const rel = path.join(dir, item.name);
    if (item.isDirectory()) out.push(...sourceFiles(rel));
    else if (/\.(ts|tsx|mjs|js)$/.test(item.name)) out.push(rel);
  }
  return out;
}

describe("schema errors table", () => {
  it("table names match the page anchors", () => {
    const table = readTable(repo);
    const names = entriesOf(table).map((entry) => entry.name);

    expect(table.prefix).toBe("SCHEMA");
    expect(names).toEqual(NAMES);
    for (const rel of PAGES) {
      const found = headings(readFileSync(path.join(repo, rel), "utf8"), "SCHEMA");
      expect(
        found.map((item) => item.name),
        rel,
      ).toEqual(names);
      expect(
        found.map((item) => item.anchor),
        rel,
      ).toEqual([]);
      expect(
        found.map((item) => anchorName(item.anchor, "schema")),
        rel,
      ).toEqual(names);
    }
  });

  it("the table adds no constant and no public export", async () => {
    const entries = entriesOf(readTable(repo));

    expect(entries).toEqual([]);
    expect(existsSync(path.join(repo, GENERATED)), `${GENERATED} exists`).toBe(true);
    expect(bytes(repo, GENERATED)).toBe(
      "// @generated\nexport const ENGINE_CODES = [] as const;\n",
    );
    const exported = Object.keys(await import("../src/index.js"));
    expect(exported).not.toContain("SchemaErrorCodes");
    expect(exported).not.toContain("ENGINE_CODES");
    const snapshot = bytes(repo, "packages/schema/public-api.snap.json");
    expect(snapshot).not.toContain("SchemaErrorCodes");
    expect(snapshot).not.toContain("ENGINE_CODES");
    const importers = sourceFiles("packages/schema/src").filter(
      (rel) => !rel.endsWith("errors.generated.ts") && /errors\.generated/.test(bytes(repo, rel)),
    );
    expect(importers).toEqual([]);
  });

  it("check mode exits 0 on the repo for schema", () => {
    const before = PAGES.map((rel) => bytes(repo, rel));

    const result = run(repo, ["--check", "--package", "schema"]);

    expect(result.status).toBe(0);
    expect(result.subjects).toEqual([]);
    expect(PAGES.map((rel) => bytes(repo, rel))).toEqual(before);
  });

  it("check mode names the stale page when a French text changes", () => {
    const root = copyRoot();
    const file = path.join(root, TABLE);
    const table = readTable(root);
    const seed = {
      name: "SEEDED",
      kind: "error",
      constant: false,
      reserved: true,
      en: { cause: "A cause.", fix: "A fix." },
      fr: { cause: "Une cause.", fix: "Une correction." },
    };
    writeFileSync(file, `${JSON.stringify({ ...table, codes: [seed] })}\n`);
    expect(run(root, ["--write", "--package", "schema"]).status).toBe(0);
    const clean = [GENERATED, ...PAGES].map((rel) => bytes(root, rel));
    expect(run(root, ["--check", "--package", "schema"]).status).toBe(0);
    const changed = { ...seed, fr: { ...seed.fr, cause: "Une cause. Changed." } };
    writeFileSync(file, `${JSON.stringify({ ...table, codes: [changed] })}\n`);

    for (let round = 0; round < 2; round += 1) {
      const result = run(root, ["--check", "--package", "schema"]);
      expect(result.status).toBe(1);
      expect(result.subjects).toEqual([FR_PAGE]);
      expect([GENERATED, ...PAGES].map((rel) => bytes(root, rel))).toEqual(clean);
    }
  });

  it("write mode adds a new code and touches no other package", () => {
    const root = copyRoot();
    seedMath(root);
    const mathFile = "packages/math/src/errors.generated.ts";
    const mathBefore = bytes(root, mathFile);
    const mathRegions = PAGES.map((rel) => region(bytes(root, rel), "MATH"));
    const outsideBefore = PAGES.map((rel) => outside(bytes(root, rel), "SCHEMA"));
    expect(mathBefore).toContain('"MATH:SEED_ONE"');
    const file = path.join(root, TABLE);
    const table = readTable(root);
    const codes = entriesOf(table);
    codes.push({
      name: "BRAND_NEW",
      kind: "error",
      constant: false,
      reserved: true,
      en: { cause: "A new cause.", fix: "A new fix." },
      fr: { cause: "Une cause.", fix: "Une correction." },
    });
    writeFileSync(file, `${JSON.stringify({ ...table, codes })}\n`);

    const result = run(root, ["--write", "--package", "schema"]);

    expect(result.status).toBe(0);
    for (const rel of PAGES) {
      const found = headings(bytes(root, rel), "SCHEMA");
      expect(found).toHaveLength(1);
      expect(found.at(-1)).toEqual({ name: "BRAND_NEW", anchor: "schema-brand-new" });
    }
    expect(bytes(root, mathFile)).toBe(mathBefore);
    expect(PAGES.map((rel) => region(bytes(root, rel), "MATH"))).toEqual(mathRegions);
    expect(PAGES.map((rel) => outside(bytes(root, rel), "SCHEMA"))).toEqual(outsideBefore);
  });

  it("check mode names a page section edited by hand", () => {
    const root = copyRoot();
    expect(run(root, ["--check", "--package", "schema"]).status).toBe(0);
    const file = path.join(root, EN_PAGE);
    const open = "<!-- errors-table:start SCHEMA | node scripts/errors-table.mjs --write -->\n";
    const edited = bytes(root, EN_PAGE).replace(open, `${open}Hand edited.\n`);
    expect(edited).not.toBe(bytes(root, EN_PAGE));
    writeFileSync(file, edited);

    const result = run(root, ["--check", "--package", "schema"]);

    expect(result.status).toBe(1);
    expect(result.subjects).toEqual([EN_PAGE]);
    expect(bytes(root, EN_PAGE)).toBe(edited);
  });

  it("check mode names a hand-edited generated file", () => {
    const root = copyRoot();
    const file = path.join(root, GENERATED);
    expect(existsSync(file), `${GENERATED} exists`).toBe(true);
    const edited = `${bytes(root, GENERATED)}// hand edit\n`;
    writeFileSync(file, edited);

    const result = run(root, ["--check", "--package", "schema"]);

    expect(result.status).toBe(1);
    expect(result.subjects).toEqual([GENERATED]);
    expect(bytes(root, GENERATED)).toBe(edited);
  });
});
