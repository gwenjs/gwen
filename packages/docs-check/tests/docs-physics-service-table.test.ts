/**
 * The service table of the physics2d api page lists every member of `Physics2DAPI`, in English and
 * in French. The member names, the optional marks and the parameter names come from the interface
 * in `packages/physics2d/src/types/api.ts`, read with the TypeScript parser, never typed twice.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const API_TS = "packages/physics2d/src/types/api.ts";
const INTERFACE = "Physics2DAPI";
const API_PAGES = ["docs/api/physics2d.md", "docs/fr/api/physics2d.md"];

interface Member {
  /** The name, with a `?` when the member is optional. */
  name: string;
  /** The parameter names of each overload, an optional one with a `?`. Empty for a property. */
  signatures: string[][];
}

interface Row {
  name: string;
  /** The code spans of the signature cell: a signature starts with `(`, a note such as `x` does not. */
  spans: string[];
  description: string;
}

function read(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8");
}

/** The members of `Physics2DAPI`, one entry per name: an overload adds a signature. */
function sourceMembers(): Member[] {
  const file = ts.createSourceFile(API_TS, read(API_TS), ts.ScriptTarget.Latest, true);
  const members = new Map<string, Member>();
  for (const statement of file.statements) {
    if (!ts.isInterfaceDeclaration(statement) || statement.name.text !== INTERFACE) continue;
    for (const member of statement.members) {
      if (member.name === undefined || !ts.isIdentifier(member.name)) continue;
      const name = member.name.text + (member.questionToken === undefined ? "" : "?");
      const entry = members.get(name) ?? { name, signatures: [] };
      if (ts.isMethodSignature(member)) {
        entry.signatures.push(
          member.parameters.map(
            (parameter) => parameter.name.getText(file) + (parameter.questionToken ? "?" : ""),
          ),
        );
      }
      members.set(name, entry);
    }
  }
  return [...members.values()];
}

/** The rows of the `### Physics2DAPI` table, up to the next heading. */
function serviceRows(page: string): Row[] {
  const lines = page.split("\n");
  const start = lines.findIndex((line) => line === `### ${INTERFACE}`);
  if (start === -1) return [];
  const rows: Row[] = [];
  for (const line of lines.slice(start + 1)) {
    if (/^#{1,6} /.test(line)) break;
    const cells = line.split(/(?<!\\)\|/).map((cell) => cell.trim());
    const name = /^`(\w+\??)`$/.exec(cells[1] ?? "")?.[1];
    if (name === undefined) continue;
    const spans = [...(cells[2] ?? "").matchAll(/`([^`]+)`/g)].map((match) => match[1] ?? "");
    rows.push({ name, spans, description: cells[3] ?? "" });
  }
  return rows;
}

/** The parameter names of a signature span such as `(a: A, b?: B) => R`. */
function parameterNames(span: string): string[] {
  const names: string[] = [];
  let depth = 0;
  let current = "";
  let previous = "";
  for (const char of span.slice(span.indexOf("(") + 1)) {
    const arrow = char === ">" && previous === "=";
    previous = char;
    if ("({[<".includes(char)) depth += 1;
    if (")}]>".includes(char) && !arrow) depth -= 1;
    if (depth < 0) break;
    if (char === "," && depth === 0) {
      names.push(current);
      current = "";
    } else current += char;
  }
  if (current.trim() !== "") names.push(current);
  return names.map((part) => /^\s*(\w+\??)/.exec(part)?.[1] ?? "");
}

describe("physics2d service table", () => {
  it.each(API_PAGES)(
    "api page %s lists every member of Physics2DAPI in its service table, and no other name",
    (rel) => {
      const members = sourceMembers().map((member) => member.name);
      expect(members, "the parser read the interface").toEqual(
        expect.arrayContaining([
          "addRigidBody",
          "teleportBody",
          "findPath",
          "isDebugEnabled",
          "pixelsPerMeter",
        ]),
      );
      const rows = serviceRows(read(rel));
      const named = rows.map((row) => row.name);
      expect({
        missing: members.filter((name) => !named.includes(name)),
        extra: named.filter((name) => !members.includes(name)),
        repeated: named.filter((name, index) => named.indexOf(name) !== index),
        undescribed: rows.filter((row) => row.description.length < 8).map((row) => row.name),
      }).toEqual({ missing: [], extra: [], repeated: [], undescribed: [] });
    },
  );

  it.each(API_PAGES)(
    "api page %s writes findPath and isDebugEnabled in the service table with no question mark",
    (rel) => {
      const required = new Set(["findPath", "isDebugEnabled"]);
      const names = serviceRows(read(rel))
        .map((row) => row.name)
        .filter((name) => required.has(name.replace(/\?$/, "")));
      expect(names).toEqual(["isDebugEnabled", "findPath"]);
    },
  );

  it.each(API_PAGES)(
    "api page %s writes the parameter names of each Physics2DAPI method as the interface does",
    (rel) => {
      const rows = new Map(serviceRows(read(rel)).map((row) => [row.name, row]));
      const documented: Record<string, string[][]> = {};
      const declared: Record<string, string[][]> = {};
      for (const member of sourceMembers()) {
        if (member.signatures.length === 0) continue;
        declared[member.name] = member.signatures;
        documented[member.name] = (rows.get(member.name)?.spans ?? [])
          .filter((span) => span.startsWith("("))
          .map(parameterNames);
      }
      expect(Object.keys(declared).length).toBeGreaterThan(20);
      expect(documented).toEqual(declared);
    },
  );

  it("the English and French service tables hold the same rows, in the same order", () => {
    const [en, fr] = API_PAGES.map((rel) =>
      serviceRows(read(rel)).map((row) => `${row.name} ${row.spans.join(" ; ")}`),
    );
    expect(en?.length).toBeGreaterThan(20);
    expect(fr).toEqual(en);
  });
});
