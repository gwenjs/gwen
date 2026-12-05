/**
 * Every export that `WasmEnginePhysics2D` declares in the core bridge types is a `pub fn` of the
 * Rust bindings. The names come from the interface in
 * `packages/core/src/engine/wasm-bridge-types.ts`, read with the TypeScript parser; the Rust side is
 * `crates/gwen-core/src/bindings.rs`, read as text (it has no `js_name`, so a name match is exact).
 * Limit: the scan covers the whole file, so a `pub fn` outside the `#[wasm_bindgen]` impl also
 * matches a declared name.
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

describe("core bridge types of the physics2d variant", () => {
  it("every export that WasmEnginePhysics2D declares is a pub fn of the core bindings", () => {
    const names = declaredExports();
    expect(names, "the parser read the interface").toEqual(
      expect.arrayContaining(["physics_step", "path_find_2d", "physics_teleport_body"]),
    );
    const rs = read(BINDINGS_RS);
    expect({
      undeclaredInRust: names.filter((name) => !new RegExp(`\\bpub fn ${name}\\b`).test(rs)),
    }).toEqual({ undeclaredInRust: [] });
  });
});
