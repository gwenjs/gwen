// packages/camera-core/tests/errors-table.test.ts
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { CameraErrorCodes } from "../src/index.js";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const script = path.join(repo, "scripts/errors-table.mjs");
const TABLE = "packages/camera-core/errors.table.json";
const GENERATED = "packages/camera-core/src/errors.generated.ts";
const PAGES = ["docs/api/errors.md", "docs/fr/api/errors.md"];

/** Codes of the table that live in a log payload only: no constant, so a prod build holds no text of them. */
const IN_PAYLOAD = ["NO_ACTIVE_CAMERA", "BOUNDS_NO_VIEW_SIZE"];

const RESERVED = ["VIEWPORT_NOT_FOUND", "PERSPECTIVE_FALLBACK", "PRIORITY_CONFLICT"];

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

function lines(text: string): string[] {
  return text.split("\n");
}

/** The lines of one marked region of a page. */
function region(text: string, prefix: string): string[] {
  const all = lines(text);
  const open = all.findIndex((line) => line.startsWith(`<!-- errors-table:start ${prefix} |`));
  const close = all.indexOf(`<!-- errors-table:end ${prefix} -->`);
  expect(open, `start marker ${prefix}`).toBeGreaterThanOrEqual(0);
  expect(close, `end marker ${prefix}`).toBeGreaterThan(open);
  return all.slice(open + 1, close);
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
  const root = mkdtempSync(path.join(tmpdir(), "camera-errors-table-"));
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

describe("camera-core errors table", () => {
  it("table names match page anchors and constants values", () => {
    const table = readTable(repo);
    const names = entriesOf(table).map((entry) => entry.name);

    expect(table.prefix).toBe("CAMERA");
    for (const rel of PAGES) {
      const found = headings(readFileSync(path.join(repo, rel), "utf8"), "CAMERA");
      expect(
        found.map((item) => item.name),
        rel,
      ).toEqual(names);
      expect(
        found.map((item) => anchorName(item.anchor, "camera")),
        rel,
      ).toEqual(names);
    }
    const values = Object.values(CameraErrorCodes).map((code) => code.slice("CAMERA:".length));
    expect([...values].sort()).toEqual(
      names.filter((name) => !IN_PAYLOAD.includes(String(name))).sort(),
    );
  });

  it("constants keep names and values and come from the generated file", () => {
    const names = entriesOf(readTable(repo))
      .map((entry) => String(entry.name))
      .filter((name) => !IN_PAYLOAD.includes(name));
    const expected = Object.fromEntries(names.map((name) => [name, `CAMERA:${name}`]));

    expect(Object.entries(CameraErrorCodes).sort()).toEqual(Object.entries(expected).sort());
    const source = readFileSync(path.join(repo, "packages/camera-core/src/errors.ts"), "utf8");
    expect(source).toMatch(/export \{ CameraErrorCodes \} from "\.\/errors\.generated\.js";/);
    expect(source).not.toMatch(/export const CameraErrorCodes\b/);
    expect(existsSync(path.join(repo, GENERATED)), `${GENERATED} exists`).toBe(true);
  });

  it("check mode passes on the repo with camera-core enrolled", () => {
    const before = PAGES.map((rel) => bytes(repo, rel));

    const result = run(repo, ["--check", "--package", "camera-core"]);

    expect(result.status).toBe(0);
    expect(result.subjects).toEqual([]);
    expect(PAGES.map((rel) => bytes(repo, rel))).toEqual(before);
  });

  it("check mode fails on a changed French text and names the stale file", () => {
    const root = copyRoot();
    const clean = [GENERATED, ...PAGES].map((rel) => bytes(root, rel));
    expect(run(root, ["--check", "--package", "camera-core"]).status).toBe(0);
    expect(run(root, ["--check", "--package", "camera-core"]).status).toBe(0);
    const file = path.join(root, TABLE);
    const table = readTable(root);
    const codes = entriesOf(table);
    const entry = codes[1];
    const fr = record(entry?.fr);
    expect(fr, "EMPTY_PATH has a French text").toBeDefined();
    if (entry === undefined || fr === undefined) return;
    entry.fr = { ...fr, cause: `${String(fr.cause)} Changed.` };
    writeFileSync(file, `${JSON.stringify({ ...table, codes })}\n`);

    for (let round = 0; round < 2; round += 1) {
      const result = run(root, ["--check", "--package", "camera-core"]);
      expect(result.status).toBe(1);
      expect(result.subjects).toEqual(["docs/fr/api/errors.md"]);
      expect([GENERATED, ...PAGES].map((rel) => bytes(root, rel))).toEqual(clean);
    }
  });

  it("new code in write mode reaches constants and both pages, no other package changes", () => {
    const root = copyRoot();
    seedMath(root);
    const mathFile = "packages/math/src/errors.generated.ts";
    const mathBefore = bytes(root, mathFile);
    const mathRegions = PAGES.map((rel) => region(bytes(root, rel), "MATH"));
    expect(mathBefore).toContain('"MATH:SEED_ONE"');
    const file = path.join(root, TABLE);
    const table = readTable(root);
    const codes = entriesOf(table);
    const countBefore = codes.length;
    codes.push({
      name: "BRAND_NEW",
      kind: "error",
      en: { cause: "A new cause.", fix: "A new fix." },
      fr: { cause: "Une cause.", fix: "Une correction." },
    });
    writeFileSync(file, `${JSON.stringify({ ...table, codes })}\n`);

    const result = run(root, ["--write", "--package", "camera-core"]);

    expect(result.status).toBe(0);
    expect(bytes(root, GENERATED)).toContain('BRAND_NEW: "CAMERA:BRAND_NEW"');
    for (const rel of PAGES) {
      const found = headings(bytes(root, rel), "CAMERA");
      expect(found).toHaveLength(countBefore + 1);
      expect(found.at(-1)).toEqual({ name: "BRAND_NEW", anchor: "camera-brand-new" });
    }
    expect(bytes(root, mathFile)).toBe(mathBefore);
    expect(PAGES.map((rel) => region(bytes(root, rel), "MATH"))).toEqual(mathRegions);
  });

  it("hand edit of the generated file fails check and names it", () => {
    const root = copyRoot();
    const file = path.join(root, GENERATED);
    expect(existsSync(file), `${GENERATED} exists`).toBe(true);
    const edited = bytes(root, GENERATED).replace('"CAMERA:EMPTY_PATH"', '"CAMERA:EMPTY_ROAD"');
    writeFileSync(file, edited);

    const result = run(root, ["--check", "--package", "camera-core"]);

    expect(result.status).toBe(1);
    expect(result.subjects).toEqual([GENERATED]);
    expect(bytes(root, GENERATED)).toBe(edited);
  });

  it("never thrown codes are reserved and typed as the spec says", () => {
    const entries = entriesOf(readTable(repo));
    const byName = new Map(entries.map((entry) => [entry.name, entry]));

    expect(byName.get("VIEWPORT_NOT_FOUND")?.kind).toBe("error");
    expect(byName.get("PERSPECTIVE_FALLBACK")?.kind).toBe("warning");
    expect(byName.get("PRIORITY_CONFLICT")?.kind).toBe("warning");
    expect(entries.filter((entry) => entry.reserved === true).map((entry) => entry.name)).toEqual(
      RESERVED,
    );
    expect(
      entries.filter((entry) => entry.reserved !== undefined && entry.reserved !== true),
    ).toEqual([]);
    expect(entries.map((entry) => entry.engine)).toEqual(entries.map(() => false));
  });
});
