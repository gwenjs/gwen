/**
 * Every member that the two physics3d bridge types declare is a `pub fn` of the Rust bindings. The
 * core type is `WasmEnginePhysics3D` in `packages/core/src/engine/wasm-bridge-types.ts`, the plugin
 * type is `Physics3DWasmBridge` in `packages/physics3d/src/plugin/bridge.ts`, both read with the
 * TypeScript parser; the Rust side is `crates/gwen-core/src/bindings.rs`, read as text (it has no
 * `js_name`, so a name match is exact). Only the `#[wasm_bindgen]` `impl Engine {` block counts, up
 * to its column-0 `}`, with `//` comments removed: a `pub fn` of a plain `impl Engine` is not a glue
 * export. The helpers are a copy of `wasm-bridge-physics2d-exports.test.ts`.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const CORE_BRIDGE_TS = "packages/core/src/engine/wasm-bridge-types.ts";
const PLUGIN_BRIDGE_TS = "packages/physics3d/src/plugin/bridge.ts";
const BINDINGS_RS = "crates/gwen-core/src/bindings.rs";

function read(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8");
}

/** The member names declared directly in `name` of `file` (not the inherited ones). */
function declaredMembers(file: string, name: string): string[] {
  const source = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true);
  const names: string[] = [];
  for (const statement of source.statements) {
    if (!ts.isInterfaceDeclaration(statement) || statement.name.text !== name) continue;
    for (const member of statement.members) {
      if (member.name === undefined || !ts.isIdentifier(member.name)) continue;
      if (!names.includes(member.name.text)) names.push(member.name.text);
    }
  }
  return names;
}

/** The names declared with a `?` (optional) directly in `name` of `file`. */
function optionalMembers(file: string, name: string): string[] {
  const source = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true);
  const names: string[] = [];
  for (const statement of source.statements) {
    if (!ts.isInterfaceDeclaration(statement) || statement.name.text !== name) continue;
    for (const member of statement.members) {
      if (member.name === undefined || !ts.isIdentifier(member.name)) continue;
      if (member.questionToken !== undefined) names.push(member.name.text);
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

describe("bridge types of the physics3d variant", () => {
  it("Physics3DWasmBridge declares only members that the physics3d Engine impl block exports", () => {
    const coreMembers = declaredMembers(CORE_BRIDGE_TS, "WasmEnginePhysics3D");
    const pluginMembers = declaredMembers(PLUGIN_BRIDGE_TS, "Physics3DWasmBridge");
    expect(coreMembers, "the parser read the core interface").toEqual(
      expect.arrayContaining(["physics3d_step", "physics3d_find_path_3d"]),
    );
    expect(pluginMembers, "the parser read the plugin interface").toEqual(
      expect.arrayContaining(["physics3d_step", "physics3d_find_path_3d"]),
    );
    const block = wasmBindgenEngineExports(read(BINDINGS_RS));
    expect(
      block,
      `${BINDINGS_RS} has a "#[wasm_bindgen]" "impl Engine {" block closed by a column-0 "}"`,
    ).toBeDefined();
    const rustExports = block ?? [];
    expect(
      rustExports.length,
      "the block scan reached the physics3d exports",
    ).toBeGreaterThanOrEqual(70);
    expect(rustExports, "the block scan reached the physics3d exports").toEqual(
      expect.arrayContaining(["physics3d_step", "physics3d_find_path_3d"]),
    );
    expect({
      coreUndeclared: coreMembers.filter((name) => !rustExports.includes(name)),
      pluginUndeclared: pluginMembers.filter((name) => !rustExports.includes(name)),
    }).toEqual({ coreUndeclared: [], pluginUndeclared: [] });
  });

  it("WasmEnginePhysics3D declares no optional member", () => {
    expect(
      declaredMembers(CORE_BRIDGE_TS, "WasmEnginePhysics3D"),
      "the parser read the core interface",
    ).toEqual(expect.arrayContaining(["physics3d_step", "physics3d_cast_ray"]));
    expect({ optionalMembers: optionalMembers(CORE_BRIDGE_TS, "WasmEnginePhysics3D") }).toEqual({
      optionalMembers: [],
    });
  });

  it("Physics3DWasmBridge declares no optional member and the same exports as WasmEnginePhysics3D", () => {
    const coreMembers = declaredMembers(CORE_BRIDGE_TS, "WasmEnginePhysics3D");
    const pluginMembers = declaredMembers(PLUGIN_BRIDGE_TS, "Physics3DWasmBridge");
    expect(pluginMembers, "the parser read the plugin interface").toEqual(
      expect.arrayContaining(["physics3d_step", "physics3d_cast_ray"]),
    );
    expect({
      optionalMembers: optionalMembers(PLUGIN_BRIDGE_TS, "Physics3DWasmBridge"),
      exportsOnlyInOne: [
        ...coreMembers.filter((name) => !pluginMembers.includes(name)),
        ...pluginMembers.filter((name) => !coreMembers.includes(name)),
      ],
    }).toEqual({ optionalMembers: [], exportsOnlyInOne: [] });
  });
});
