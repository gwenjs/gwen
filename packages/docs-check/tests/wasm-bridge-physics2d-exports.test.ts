/**
 * Every export that `WasmEnginePhysics2D` declares in the core bridge types is a `pub fn` of the
 * Rust bindings. The names come from the interface in
 * `packages/core/src/engine/wasm-bridge-types.ts`, read with the TypeScript parser; the Rust side is
 * `crates/gwen-core/src/bindings.rs`, read as text (it has no `js_name`, so a name match is exact).
 * Only the `#[wasm_bindgen]` `impl Engine {` block counts, up to its column-0 `}`, with `//`
 * comments removed: a `pub fn` of a plain `impl Engine` is not a glue export.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const BRIDGE_TS = "packages/core/src/engine/wasm-bridge-types.ts";
const BINDINGS_RS = "crates/gwen-core/src/bindings.rs";
const INTERFACE = "WasmEnginePhysics2D";
const GLUE_SIGNATURES_TS = "packages/core/tests/integration-wasm/wasm-export-signatures.ts";
const PHYSICS2D_SRC = "packages/physics2d/src";

function read(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8");
}

/** The member names declared directly in `WasmEnginePhysics2D` (not the inherited ones). */
function declaredExports(): string[] {
  const file = ts.createSourceFile(BRIDGE_TS, read(BRIDGE_TS), ts.ScriptTarget.Latest, true);
  const names: string[] = [];
  for (const statement of file.statements) {
    if (!ts.isInterfaceDeclaration(statement) || statement.name.text !== INTERFACE) continue;
    for (const member of statement.members) {
      if (member.name === undefined || !ts.isIdentifier(member.name)) continue;
      if (!names.includes(member.name.text)) names.push(member.name.text);
    }
  }
  return names;
}

/** One member of `WasmEnginePhysics2D`: its name, whether it is optional, its return type text. */
function declaredMembers(): { name: string; optional: boolean; returnType: string }[] {
  const file = ts.createSourceFile(BRIDGE_TS, read(BRIDGE_TS), ts.ScriptTarget.Latest, true);
  const members: { name: string; optional: boolean; returnType: string }[] = [];
  for (const statement of file.statements) {
    if (!ts.isInterfaceDeclaration(statement) || statement.name.text !== INTERFACE) continue;
    for (const member of statement.members) {
      if (member.name === undefined || !ts.isIdentifier(member.name)) continue;
      members.push({
        name: member.name.text,
        optional: member.questionToken !== undefined,
        returnType: ts.isMethodSignature(member) ? (member.type?.getText(file) ?? "") : "",
      });
    }
  }
  return members;
}

/** `name -> return type` of every `Engine.<name>(...): <type>;` line of `PHYSICS2D_DTS_EXTRA`. */
function glueReturnTypes(): Map<string, string> {
  const text = read(GLUE_SIGNATURES_TS);
  const start = text.indexOf("export const PHYSICS2D_DTS_EXTRA = [");
  const end = text.indexOf("];", start);
  const types = new Map<string, string>();
  if (start === -1 || end === -1) return types;
  for (const line of text.slice(start, end).split(/\r?\n/)) {
    const match = /"Engine\.(\w+)\(.*\): ([^"]+);"/.exec(line);
    if (match?.[1] !== undefined && match[2] !== undefined) types.set(match[1], match[2]);
  }
  return types;
}

/** Every `.ts` file under `dir` (repo-relative, `/` separators), `.d.ts` included. */
function tsFilesUnder(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(path.join(repoRoot, dir), { withFileTypes: true })) {
    const child = `${dir}/${entry.name}`;
    if (entry.isDirectory()) files.push(...tsFilesUnder(child));
    else if (entry.name.endsWith(".ts")) files.push(child);
  }
  return files;
}

/**
 * The `pub fn` names of the `#[wasm_bindgen]` `impl Engine {` block of the bindings, `//` comments
 * removed. `undefined` when the block, or its column-0 `}`, is not found.
 */
function wasmBindgenEngineExports(rs: string): string[] | undefined {
  const lines = rs.split(/\r?\n/);
  const start = lines.findIndex(
    (line, i) =>
      line.trimEnd() === "#[wasm_bindgen]" && lines[i + 1]?.trimEnd() === "impl Engine {",
  );
  if (start === -1) return undefined;
  const end = lines.findIndex((line, i) => i > start + 1 && line.startsWith("}"));
  if (end === -1) return undefined;
  const names: string[] = [];
  for (const line of lines.slice(start + 2, end)) {
    const match = /\bpub fn ([A-Za-z_]\w*)/.exec(line.replace(/\/\/.*$/, ""));
    if (match?.[1] !== undefined) names.push(match[1]);
  }
  return names;
}

describe("core bridge types of the physics2d variant", () => {
  it("every export that WasmEnginePhysics2D declares is a pub fn of the core bindings", () => {
    const names = declaredExports();
    expect(names, "the parser read the interface").toEqual(
      expect.arrayContaining(["physics_step", "path_find_2d", "physics_teleport_body"]),
    );
    const block = wasmBindgenEngineExports(read(BINDINGS_RS));
    expect(
      block,
      `${BINDINGS_RS} has a "#[wasm_bindgen]" "impl Engine {" block closed by a column-0 "}"`,
    ).toBeDefined();
    const rustExports = block ?? [];
    expect(rustExports.length, "that block holds at least one pub fn").toBeGreaterThan(0);
    expect(rustExports, "the block scan reached the physics exports").toContain("physics_step");
    expect({
      undeclaredInRust: names.filter((name) => !rustExports.includes(name)),
    }).toEqual({ undeclaredInRust: [] });
  });

  it("WasmEnginePhysics2D declares no optional member", () => {
    const members = declaredMembers();
    expect(
      members.map((member) => member.name),
      "the parser read the interface",
    ).toEqual(expect.arrayContaining(["physics_step", "path_find_2d"]));
    expect({
      optionalMembers: members.filter((member) => member.optional).map((member) => member.name),
    }).toEqual({ optionalMembers: [] });
  });

  it("every WasmEnginePhysics2D export returns the type the glue declaration returns", () => {
    const glue = glueReturnTypes();
    expect(glue.size, "the glue block was read").toBeGreaterThanOrEqual(30);
    let compared = 0;
    const returnTypeDrift: string[] = [];
    for (const { name, returnType } of declaredMembers()) {
      const glueType = glue.get(name);
      if (glueType === undefined) {
        returnTypeDrift.push(`${name}: no glue declaration`);
        continue;
      }
      compared++;
      if (returnType !== glueType) returnTypeDrift.push(`${name}: ${returnType} != ${glueType}`);
    }
    expect(compared, "pairs compared").toBeGreaterThanOrEqual(30);
    expect({ returnTypeDrift }).toEqual({ returnTypeDrift: [] });
  });

  it("no physics2d source declares an optional physics_ export", () => {
    const files = tsFilesUnder(PHYSICS2D_SRC);
    expect(files, "the walk reached the plugin and the types").toEqual(
      expect.arrayContaining([`${PHYSICS2D_SRC}/plugin/index.ts`, `${PHYSICS2D_SRC}/types/api.ts`]),
    );
    const optionalExports: string[] = [];
    for (const file of files) {
      const source = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true);
      const visit = (node: ts.Node): void => {
        if (ts.isInterfaceDeclaration(node) || ts.isTypeLiteralNode(node)) {
          for (const member of node.members) {
            if (member.name === undefined || !ts.isIdentifier(member.name)) continue;
            if (member.questionToken === undefined) continue;
            if (/^(physics(2d)?_|path_)/.test(member.name.text)) {
              optionalExports.push(`${file}:${member.name.text}`);
            }
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
    }
    expect({ optionalExports }).toEqual({ optionalExports: [] });
  });
});
