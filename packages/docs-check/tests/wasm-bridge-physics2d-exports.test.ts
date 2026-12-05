/**
 * Every export that `WasmEnginePhysics2D` declares in the core bridge types is a `pub fn` of the
 * Rust bindings. The names come from the interface in
 * `packages/core/src/engine/wasm-bridge-types.ts`, read with the TypeScript parser; the Rust side is
 * `crates/gwen-core/src/bindings.rs`, read as text (it has no `js_name`, so a name match is exact).
 * Only the `#[wasm_bindgen]` `impl Engine {` block counts, up to its column-0 `}`, with `//`
 * comments removed: a `pub fn` of a plain `impl Engine` is not a glue export.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const BRIDGE_TS = "packages/core/src/engine/wasm-bridge-types.ts";
const BINDINGS_RS = "crates/gwen-core/src/bindings.rs";
const INTERFACE = "WasmEnginePhysics2D";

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
});
