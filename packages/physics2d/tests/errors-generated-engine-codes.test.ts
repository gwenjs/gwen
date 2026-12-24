import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ENGINE_CODES } from "../src/errors.generated.js";
import { Physics2DErrorCodes } from "../src/errors.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ENGINE_COUNT = 13;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The engine names of the table, in table order. */
function engineNames(): string[] {
  const table: unknown = JSON.parse(readFileSync(path.join(root, "errors.table.json"), "utf8"));
  if (!isRecord(table) || !Array.isArray(table.codes)) throw new Error("table has no codes");
  return table.codes
    .filter(isRecord)
    .filter((entry) => entry.engine === true)
    .map((entry) => String(entry.name));
}

function engineLine(): string {
  const text = readFileSync(path.join(root, "src/errors.generated.ts"), "utf8");
  const line = text
    .split("\n")
    .find((candidate) => candidate.startsWith("export const ENGINE_CODES"));
  if (line === undefined) throw new Error("no ENGINE_CODES line");
  return line;
}

describe("errors.generated ENGINE_CODES", () => {
  it("ENGINE_CODES is written by reference to Physics2DErrorCodes", () => {
    const names = engineNames();
    const line = engineLine();
    const refs = [...line.matchAll(/Physics2DErrorCodes\.([A-Z0-9_]+)/g)].map((match) => match[1]);

    expect(names).toHaveLength(ENGINE_COUNT);
    expect(line.includes('"PHYSICS2D:')).toBe(false);
    expect(refs).toEqual(names);
    expect([...ENGINE_CODES]).toEqual(names.map((name) => `PHYSICS2D:${name}`));
    const byName = new Map(Object.entries(Physics2DErrorCodes));
    expect([...ENGINE_CODES]).toEqual(refs.map((name) => byName.get(name ?? "")));
  });

  it("ENGINE_CODES holds both collider codes", () => {
    const codes: readonly string[] = ENGINE_CODES;
    expect(codes).toContain("PHYSICS2D:COLLIDER_NOT_FOUND");
    expect(codes).toContain("PHYSICS2D:INVALID_COLLIDER");
  });
});
