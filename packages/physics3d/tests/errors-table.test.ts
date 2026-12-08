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
import { ENGINE_CODES } from "../src/errors.generated";
import { Physics3DErrorCodes } from "../src/index";

const repo = fileURLToPath(new URL("../../..", import.meta.url));
const script = path.join(repo, "scripts/errors-table.mjs");
const TABLE = "packages/physics3d/errors.table.json";
const GENERATED = "packages/physics3d/src/errors.generated.ts";
const EN_PAGE = "docs/api/errors.md";
const FR_PAGE = "docs/fr/api/errors.md";
const RUST = "crates/gwen-core/src/physics3d/error.rs";
const OTHERS = [
  "packages/core/src/errors.ts",
  "packages/renderer-core/errors.table.json",
  "packages/renderer-core/src/errors.generated.ts",
];
const FILES = [TABLE, GENERATED, EN_PAGE, FR_PAGE, RUST, ...OTHERS];
const START = "<!-- errors-table:start PHYSICS3D";
const END = "<!-- errors-table:end PHYSICS3D -->";
const RESERVED = ["BVH_CALLBACK_HANG", "MESH_FALLBACK", "CONVEX_FALLBACK"];

// The 34 names of `Physics3DErrorCodes` on the base, sorted. Each key equals its name.
const BASE_NAMES =
  "BODY_ALREADY_EXISTS BODY_NOT_FOUND BODY_NOT_KINEMATIC BUFFER_LENGTH_MISMATCH BVH_CALLBACK_HANG BVH_LOAD_FAILED BVH_WORKER_TIMEOUT CHARACTER_CONTROLLER_LIMIT_REACHED CHARACTER_CONTROLLER_NOT_FOUND COLLIDER_ALREADY_EXISTS COLLIDER_NOT_FOUND CONVEX_FALLBACK INVALID_BODY_KIND INVALID_COLLIDER INVALID_COMPOUND INVALID_JOINT INVALID_LAYERS INVALID_MESH_BUFFER INVALID_NAVGRID INVALID_PATH_REQUEST INVALID_QUERY INVALID_SHAPE INVALID_STEP_DELTA JOINT_NOT_FOUND MESH_FALLBACK MESH_REBUILD_FAILED NAVGRID_NOT_INITIALIZED NOT_INITIALIZED NO_RIGID_BODY STALE_ENTITY UNKNOWN_LAYER UNKNOWN_MATERIAL VITE_PIPELINE_MISSING WASM_VARIANT_MISMATCH".split(
    " ",
  );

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

function entries(file: string): Record<string, unknown>[] {
  if (!existsSync(file)) return [];
  const table = readJson(file);
  if (!isRecord(table) || !Array.isArray(table.codes)) return [];
  return table.codes.flatMap((entry: unknown) => (isRecord(entry) ? [entry] : []));
}

function tableNames(file: string): string[] {
  return entries(file).flatMap((entry) =>
    typeof entry.name === "string" ? [`PHYSICS3D:${entry.name}`] : [],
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
  return [...region(file).matchAll(/^### (PHYSICS3D:\w+) \{#([\w-]+)\}$/gm)].map((hit) => ({
    code: hit[1] ?? "",
    anchor: hit[2] ?? "",
  }));
}

function copyRepo(): string {
  const base = process.env.TMPDIR ?? path.join(repo, "node_modules/.tmp");
  mkdirSync(base, { recursive: true });
  const dir = mkdtempSync(path.join(base, "errors-table-"));
  dirs.push(dir);
  for (const rel of FILES) {
    if (!existsSync(path.join(repo, rel))) continue;
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    cpSync(path.join(repo, rel), path.join(dir, rel));
  }
  return dir;
}

function run(root: string, mode: "--check" | "--write"): CheckResult {
  const result = spawnSync(
    process.execPath,
    [script, mode, "--package", "physics3d", "--root", root],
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
  for (const rel of FILES) {
    const file = path.join(root, rel);
    files.set(rel, existsSync(file) ? readFileSync(file, "utf8") : "<missing>");
  }
  return files;
}

function editTable(dir: string, change: (codes: Record<string, unknown>[]) => void): void {
  const file = path.join(dir, TABLE);
  const table = readJson(file);
  if (!isRecord(table) || !Array.isArray(table.codes)) throw new Error("table has no codes");
  const codes = table.codes.filter(isRecord);
  change(codes);
  writeFileSync(file, `${JSON.stringify({ ...table, codes }, null, 2)}\n`);
}

function entryNamed(codes: Record<string, unknown>[], name: string): Record<string, unknown> {
  const found = codes.find((entry) => entry.name === name);
  if (found === undefined) throw new Error(`no entry ${name}`);
  return found;
}

function engineCodes(): string[] {
  const text = readFileSync(path.join(repo, RUST), "utf8");
  return [...new Set([...text.matchAll(/"PHYSICS3D:([A-Z0-9_]+)"/g)].map((hit) => hit[1] ?? ""))];
}

describe("physics3d errors table", () => {
  it("table names match the page anchors and the constants values", () => {
    const names = tableNames(path.join(repo, TABLE));
    const page = headings(path.join(repo, EN_PAGE));
    expect(names).toHaveLength(34);
    expect(page.map((item) => item.code)).toEqual(names);
    expect(page.map((item) => item.anchor)).toEqual(
      names.map((name) => name.toLowerCase().replace(/[:_]/g, "-")),
    );
    expect(Object.values(Physics3DErrorCodes).sort()).toEqual([...names].sort());
  });

  it("public entry pairs equal the table pairs and the pinned base pairs", () => {
    const pairs = Object.entries(Physics3DErrorCodes).sort(([a], [b]) => (a < b ? -1 : 1));
    const fromTable = entries(path.join(repo, TABLE))
      .flatMap((entry) => (typeof entry.name === "string" ? [entry.name] : []))
      .sort()
      .map((name) => [name, `PHYSICS3D:${name}`]);
    const pinned = BASE_NAMES.map((name) => [name, `PHYSICS3D:${name}`]);
    expect(pinned).toHaveLength(34);
    expect(pairs).toEqual(pinned);
    expect(fromTable).toEqual(pinned);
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

    editTable(dir, (codes) => {
      const entry = codes[0];
      if (!isRecord(entry) || !isRecord(entry.fr)) throw new Error("entry has no fr text");
      entry.fr.cause = `${String(entry.fr.cause)} Texte changé.`;
    });
    const edited = snapshot(dir);

    const second = run(dir, "--check");
    expect(second.status).toBe(1);
    expect(second.findings).toEqual([{ rule: "stale", subject: FR_PAGE }]);
    expect(snapshot(dir)).toEqual(edited);
    for (const rel of [GENERATED, EN_PAGE, FR_PAGE]) expect(edited.get(rel)).toBe(before.get(rel));
  });

  it("check fails and names the generated file after a hand edit", () => {
    const dir = copyRepo();
    const first = run(dir, "--check");
    expect(first.status).toBe(0);
    expect(first.findings).toEqual([]);

    const file = path.join(dir, GENERATED);
    const edited = readFileSync(file, "utf8").replace(
      '"PHYSICS3D:STALE_ENTITY"',
      '"PHYSICS3D:STALE_ENTITY_EDITED"',
    );
    writeFileSync(file, edited);

    const second = run(dir, "--check");
    expect(second.status).toBe(1);
    expect(second.findings).toEqual([{ rule: "stale", subject: GENERATED }]);
    expect(readFileSync(file, "utf8")).toBe(edited);
  });

  it("check names the code when an engine mark is removed", () => {
    const all = entries(path.join(repo, TABLE));
    const marked = all.filter((entry) => entry.engine === true).map((entry) => entry.name);
    expect(marked).toHaveLength(21);
    expect(all.filter((entry) => entry.engine === false)).toHaveLength(13);
    expect([...engineCodes()].sort()).toEqual([...marked].sort());

    const dir = copyRepo();
    editTable(dir, (codes) => {
      entryNamed(codes, "BODY_NOT_FOUND").engine = false;
    });
    const result = run(dir, "--check");
    expect(result.status).toBe(1);
    expect(result.findings).toEqual([{ rule: "engine", subject: "PHYSICS3D:BODY_NOT_FOUND" }]);
  });

  it("check names the code when an extra engine mark is added", () => {
    const dir = copyRepo();
    expect(existsSync(path.join(dir, TABLE))).toBe(true);
    editTable(dir, (codes) => {
      entryNamed(codes, "STALE_ENTITY").engine = true;
    });
    const result = run(dir, "--check");
    expect(result.status).toBe(1);
    expect(result.findings).toEqual([{ rule: "engine", subject: "PHYSICS3D:STALE_ENTITY" }]);
  });

  it("unemitted codes are reserved and no other entry is", () => {
    const all = entries(path.join(repo, TABLE));
    expect(all).toHaveLength(34);
    const reserved = all.filter((entry) => "reserved" in entry);
    expect(reserved.map((entry) => entry.name)).toEqual(RESERVED);
    for (const entry of reserved) {
      expect(entry.reserved).toBe(true);
      expect(entry.engine).toBe(false);
    }
  });

  it("generated file holds no loose code literal and ENGINE_CODES lists the 21 engine codes", () => {
    const text = readFileSync(path.join(repo, GENERATED), "utf8");
    const afterConstants = text.slice(text.indexOf("} as const;") + 1);
    expect(afterConstants).not.toContain('"PHYSICS3D:');
    expect([...ENGINE_CODES].sort()).toEqual(
      engineCodes()
        .map((name) => `PHYSICS3D:${name}`)
        .sort(),
    );
    expect(ENGINE_CODES).toHaveLength(21);
  });

  it("write adds a new code to the constants and both pages without touching another package", () => {
    const dir = copyRepo();
    expect(existsSync(path.join(dir, TABLE))).toBe(true);
    const before = snapshot(dir);
    editTable(dir, (codes) => {
      codes.push({
        name: "NEW_CODE",
        kind: "error",
        engine: false,
        en: { cause: "A new case.", fix: "Handle it." },
        fr: { cause: "Un nouveau cas.", fix: "Traitez-le." },
      });
    });

    const result = run(dir, "--write");
    expect(result.status).toBe(0);
    const generated = readFileSync(path.join(dir, GENERATED), "utf8");
    expect(generated).toContain('NEW_CODE: "PHYSICS3D:NEW_CODE"');
    for (const page of [EN_PAGE, FR_PAGE]) {
      expect(region(path.join(dir, page))).toContain(
        "### PHYSICS3D:NEW_CODE {#physics3d-new-code}",
      );
      expect(outsideRegion(path.join(dir, page))).toBe(outsideRegion(path.join(repo, page)));
    }
    const after = snapshot(dir);
    for (const rel of [RUST, ...OTHERS]) expect(after.get(rel)).toBe(before.get(rel));
    expect(after.get(GENERATED)).not.toBe(before.get(GENERATED));
  });

  it("the mismatch text names CORE:WASM_EXPORT_MISSING in EN and FR", () => {
    const table = readJson(path.join(repo, TABLE));
    if (!isRecord(table) || !Array.isArray(table.codes)) throw new Error("table has no codes");
    const entry = entryNamed(table.codes.filter(isRecord), "WASM_VARIANT_MISMATCH");
    for (const lang of ["en", "fr"]) {
      const text = entry[lang];
      if (!isRecord(text) || typeof text.cause !== "string") throw new Error(`no ${lang} cause`);
      expect(text.cause, lang).toContain("CORE:WASM_EXPORT_MISSING");
      expect(text.cause, lang).toContain("absent");
      expect(text.cause, lang).toContain("Missing WASM exports:");
    }
    for (const page of [EN_PAGE, FR_PAGE]) {
      const head = "### PHYSICS3D:WASM_VARIANT_MISMATCH {#physics3d-wasm-variant-mismatch}";
      const body = readFileSync(path.join(repo, page), "utf8");
      const section = body.slice(body.indexOf(head)).split("\n### ")[0] ?? "";
      expect(section, page).toContain("CORE:WASM_EXPORT_MISSING");
    }
  });
});
