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
import { isCoreWasmErrorCode } from "../src/core/error-classes/wasm.js";
import { ActorErrorCodes, CoreErrorCodes } from "../src/index.js";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const script = path.join(repo, "scripts/errors-table.mjs");

const TABLE = "packages/core/errors.table.json";
const GENERATED = "packages/core/src/errors.generated.ts";
const EMITTED = "packages/schema/src/core-codes.generated.ts";
const BRIDGE_FILE = "packages/core/src/bridge/index.ts";
const ENGINE_DIR = "crates/gwen-core/src";
const EN_PAGE = "docs/api/errors.md";
const FR_PAGE = "docs/fr/api/errors.md";
const OTHER = ["packages/math/errors.table.json", "packages/math/src/errors.generated.ts"];
const OPEN = "<!-- errors-table:start CORE | node scripts/errors-table.mjs --write -->";
const CLOSE = "<!-- errors-table:end CORE -->";
const ACTOR = ["ACTOR_PLUGIN_NOT_READY", "ACTOR_NO_LIVE_INSTANCE", "ACTOR_CIRCULAR_OWNERSHIP"];
const ACTOR_KEYS = [...ACTOR, "ACTOR_SPAWN_PENDING"];
const NO_CONSTANT = [
  "ACTOR_POOL_NO_COMPONENT",
  "OUTSIDE_ACTOR_CONTEXT",
  "OUTSIDE_LAYOUT_CONTEXT",
  "OUTSIDE_SCENE_CONTEXT",
  "OUTSIDE_SYSTEM_CONTEXT",
  "WASM_EXPORT_MISSING",
];
const HISTORY = "CORE:HISTORY_BUFFERS_UNAVAILABLE";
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

function anchorNames(page: string): string[] {
  const lines = page.split("\n");
  const region = lines.slice(lines.indexOf(OPEN) + 1, lines.indexOf(CLOSE)).join("\n");
  return [...region.matchAll(/^(?:### |- `)CORE:(\w+)`? \{#/gm)].map((match) => match[1] ?? "");
}

function rustFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return rustFiles(full);
    return entry.name.endsWith(".rs") ? [full] : [];
  });
}

function engineLiterals(): string[] {
  const text = rustFiles(path.join(repo, ENGINE_DIR)).map((file) => readFileSync(file, "utf8"));
  const names = text.flatMap((body) => [...body.matchAll(/"(CORE:[A-Z0-9_]+)"/g)]);
  return [...new Set(names.map((match) => match[1] ?? ""))].sort();
}

/** A temp root with the table, its generated file, both pages, the Rust sources and one other package. */
function copyRoot(): string {
  const root = mkdtempSync(path.join(tmpdir(), "core-errors-table-"));
  roots.push(root);
  for (const rel of [TABLE, GENERATED, EMITTED, EN_PAGE, FR_PAGE, ENGINE_DIR, ...OTHER]) {
    if (!existsSync(path.join(repo, rel))) continue;
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    cpSync(path.join(repo, rel), path.join(root, rel), { recursive: true });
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
  const args = [script, mode, "--package", "core", "--root", root];
  const result = spawnSync(process.execPath, args, { cwd: repo, encoding: "utf8" });
  const parsed: unknown = result.stdout.trim() === "" ? null : JSON.parse(result.stdout);
  const findings = isRecord(parsed) && Array.isArray(parsed.findings) ? parsed.findings : [];
  const rows = findings.filter(isRecord);
  return {
    status: result.status,
    subjects: rows.map((finding) => finding.subject),
    rules: rows.map((finding) => finding.rule),
  };
}

/** Run check on a temp copy after `edit` changed its table. */
function checkEdited(
  edit: (head: Record<string, unknown>, codes: Record<string, unknown>[]) => void,
) {
  const root = copyRoot();
  const { head, codes } = readTable(root);
  expect(run(root, "--check").status).toBe(0);
  edit(head, codes);
  writeTable(root, head);
  return run(root, "--check");
}

function sortedPairs(value: object): [string, unknown][] {
  return Object.entries(value).sort(([a], [b]) => a.localeCompare(b));
}

/** The generated file, read as text after an existence check: nothing imports it in this part. */
function generatedText(): string {
  expect(existsSync(path.join(repo, GENERATED))).toBe(true);
  expect(existsSync(path.join(repo, EMITTED))).toBe(true);
  return `${readText(GENERATED)}\n${readText(EMITTED)}`;
}

/**
 * The `key: "CORE:…"` pairs of one generated constants object, or, when the text holds no such
 * object, the pairs of the per-code `export const KEY = "CORE:…";` lines of a shaken group.
 */
function generatedPairs(text: string, name: string): [string, unknown][] {
  const start = text.indexOf(`export const ${name} = {`);
  const body = start === -1 ? "" : text.slice(start, text.indexOf("} as const;", start));
  const pairs =
    start === -1
      ? [...text.matchAll(/^export const (\w+) = "(CORE:[A-Z0-9_]+)";$/gm)]
      : [...body.matchAll(/^ {2}(\w+): "(CORE:[A-Z0-9_]+)",$/gm)];
  return sortedPairs(Object.fromEntries(pairs.map((match) => [match[1] ?? "", match[2]])));
}

describe("core errors table", () => {
  it("table names match the page anchors and the constants values", () => {
    const { head, codes } = readTable();
    const names = codes.map((entry) => String(entry.name));
    expect([head.prefix, head.const]).toEqual(["CORE", "CoreErrorCodes"]);
    expect(anchorNames(readText(EN_PAGE))).toEqual(names);
    expect(anchorNames(readText(FR_PAGE))).toEqual(names);
    const values = [
      ...Object.values(CoreErrorCodes),
      ...Object.values(ActorErrorCodes),
      "CORE:WASM_EXPORT_MISSING",
    ];
    for (const value of values) expect(names).toContain(value.slice("CORE:".length));
    expect(readText(BRIDGE_FILE)).toContain('WASM_EXPORT_MISSING: "CORE:WASM_EXPORT_MISSING"');
  });

  it("generated file holds the sorted pairs of CoreErrorCodes and ActorErrorCodes", () => {
    const text = generatedText();

    expect(generatedPairs(text, "CoreErrorCodes")).toEqual(sortedPairs(CoreErrorCodes));
    expect(generatedPairs(text, "ActorErrorCodes")).toEqual(sortedPairs(ActorErrorCodes));
  });

  it("BridgeErrorCodes stays hand-written and its entry has no constant", () => {
    const { codes } = readTable();
    for (const name of NO_CONSTANT) expect(entryOf(codes, name).constant).toBe(false);
    for (const name of ACTOR_KEYS) expect(entryOf(codes, name).const).toBe("ActorErrorCodes");
    expect(generatedText()).not.toContain("CORE:WASM_EXPORT_MISSING");
    expect(readText(BRIDGE_FILE)).toMatch(
      /const BridgeErrorCodes = \{\s+WASM_EXPORT_MISSING: "CORE:WASM_EXPORT_MISSING"/,
    );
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

  it("engine marks equal the 15 Rust literals and no known difference is left", () => {
    const { head, codes } = readTable();
    const marked = codes
      .filter((entry) => entry.engine === true)
      .map((entry) => `CORE:${String(entry.name)}`);

    expect("knownDifferences" in head).toBe(false);
    expect(marked.sort()).toEqual(engineLiterals());
  });

  it("check fails naming the code when an engine mark is removed", () => {
    const checked = checkEdited((_, codes) => {
      entryOf(codes, "QUERY_INVALID").engine = false;
    });
    expect([checked.status, checked.rules, checked.subjects]).toEqual([
      1,
      ["engine"],
      ["CORE:QUERY_INVALID"],
    ]);
  });

  it("check fails naming the code when an extra engine mark is added", () => {
    const checked = checkEdited((_, codes) => {
      entryOf(codes, "WASM_PANIC").engine = true;
    });
    expect([checked.status, checked.rules, checked.subjects]).toEqual([
      1,
      ["engine"],
      ["CORE:WASM_PANIC"],
    ]);
  });

  it("check fails naming the code when the history entry is removed", () => {
    const checked = checkEdited((head, codes) => {
      head.codes = codes.filter((entry) => entry.name !== "HISTORY_BUFFERS_UNAVAILABLE");
    });
    expect([checked.status, checked.rules, checked.subjects]).toEqual([1, ["engine"], [HISTORY]]);
  });

  it("generated ENGINE_CODES lists the 15 literals isCoreWasmErrorCode accepts", () => {
    const text = generatedText();
    const engineCount = readTable().codes.filter((entry) => entry.engine === true).length;
    const line = text.split("\n").find((row) => row.startsWith("export const ENGINE_CODES = ["));
    const list = (line ?? "").slice((line ?? "").indexOf("[") + 1, (line ?? "").lastIndexOf("]"));
    // An item is `CoreErrorCodes.KEY` (resolved through the generated pairs) or a quoted literal.
    const codes = list.split(", ").map((item): unknown => {
      const ref = /^(\w+)\.(\w+)$/.exec(item);
      if (ref === null) return JSON.parse(item);
      return new Map(generatedPairs(text, ref[1] ?? "")).get(ref[2] ?? "");
    });

    expect(line).toContain("CoreErrorCodes.QUERY_INVALID");
    expect(codes).toHaveLength(engineCount);
    for (const code of codes) expect(isCoreWasmErrorCode(code)).toBe(true);
    expect(isCoreWasmErrorCode(HISTORY)).toBe(true);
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
    expect(readText(EMITTED, root)).toContain('export const NEW_ONE = "CORE:NEW_ONE";');
    for (const page of [EN_PAGE, FR_PAGE]) {
      expect(readText(page, root)).toContain("### CORE:NEW_ONE {#core-new-one}");
      expect(anchorNames(readText(page, root))).toHaveLength(countBefore + 1);
    }
    const after = snapshot(root);
    const changed = [...after.keys()].filter((rel) => after.get(rel) !== before.get(rel));
    expect(changed.sort()).toEqual([EN_PAGE, FR_PAGE, EMITTED].sort());
  });
});
