/**
 * Every member that the two physics3d bridge types declare is a `pub fn` of the Rust bindings. The
 * core type is `WasmEnginePhysics3D` in `packages/core/src/engine/wasm-bridge-types.ts`, the plugin
 * type is `Physics3DWasmBridge` in `packages/physics3d/src/plugin/bridge.ts`, both read with the
 * TypeScript parser; the Rust side is `crates/gwen-core/src/bindings.rs`, read as text (it has no
 * `js_name`, so a name match is exact). Only the `#[wasm_bindgen]` `impl Engine {` block counts, up
 * to its column-0 `}`, with `//` comments removed: a `pub fn` of a plain `impl Engine` is not a glue
 * export. The helpers are a copy of `wasm-bridge-physics2d-exports.test.ts`. The glue signatures are
 * `PHYSICS3D_DTS_EXTRA` of `packages/core/tests/integration-wasm/wasm-export-signatures.ts`, the
 * `Engine.<name>(<params>): <ret>;` lines of the generated `gwen_core.d.ts`, read with the parser.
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
const GLUE_SIGNATURES_TS = "packages/core/tests/integration-wasm/wasm-export-signatures.ts";

/**
 * Parameter types and return type of one function, as type text with whitespace runs collapsed. A
 * rest parameter has a leading `...`, an optional one a trailing `?`.
 */
type Signature = { params: string[]; ret: string };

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

/** Type text with every whitespace run collapsed to one space: the only normalisation applied. */
function typeText(node: ts.TypeNode | undefined, source: ts.SourceFile): string {
  return node === undefined ? "<none>" : node.getText(source).replace(/\s+/g, " ");
}

function signatureOf(
  parameters: ts.NodeArray<ts.ParameterDeclaration>,
  type: ts.TypeNode | undefined,
  source: ts.SourceFile,
): Signature {
  return {
    params: parameters.map(
      (p) =>
        `${p.dotDotDotToken ? "..." : ""}${typeText(p.type, source)}${p.questionToken ? "?" : ""}`,
    ),
    ret: typeText(type, source),
  };
}

/**
 * The signature of each member declared directly in `name` of `file`: a method signature (core) or
 * a property whose type is a function type (plugin). `unparsed` names every other member.
 */
function memberSignatures(
  file: string,
  name: string,
): { signatures: Map<string, Signature>; unparsed: string[] } {
  const source = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true);
  const signatures = new Map<string, Signature>();
  const unparsed: string[] = [];
  for (const statement of source.statements) {
    if (!ts.isInterfaceDeclaration(statement) || statement.name.text !== name) continue;
    for (const member of statement.members) {
      if (member.name === undefined || !ts.isIdentifier(member.name)) continue;
      if (ts.isMethodSignature(member)) {
        signatures.set(member.name.text, signatureOf(member.parameters, member.type, source));
      } else if (
        ts.isPropertySignature(member) &&
        member.type !== undefined &&
        ts.isFunctionTypeNode(member.type)
      ) {
        signatures.set(
          member.name.text,
          signatureOf(member.type.parameters, member.type.type, source),
        );
      } else {
        unparsed.push(member.name.text);
      }
    }
  }
  return { signatures, unparsed };
}

/** The glue signature of each `Engine.<name>(…): …;` string of the `PHYSICS3D_DTS_EXTRA` array. */
function glueSignatures(): Map<string, Signature> {
  const file = ts.createSourceFile(
    GLUE_SIGNATURES_TS,
    read(GLUE_SIGNATURES_TS),
    ts.ScriptTarget.Latest,
    true,
  );
  const lines: string[] = [];
  for (const statement of file.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name) || declaration.name.text !== "PHYSICS3D_DTS_EXTRA")
        continue;
      const init = declaration.initializer;
      if (init === undefined || !ts.isArrayLiteralExpression(init)) continue;
      for (const element of init.elements) {
        if (ts.isStringLiteral(element)) lines.push(element.text);
      }
    }
  }
  const signatures = new Map<string, Signature>();
  for (const line of lines) {
    // `Engine.f(a: T): R;` parses as `declare function f(a: T): R;`.
    const text = line.replace(/^Engine\./, "declare function ");
    const source = ts.createSourceFile("glue.d.ts", text, ts.ScriptTarget.Latest, true);
    const [statement] = source.statements;
    if (statement === undefined || !ts.isFunctionDeclaration(statement) || !statement.name)
      continue;
    signatures.set(statement.name.text, signatureOf(statement.parameters, statement.type, source));
  }
  return signatures;
}

/**
 * One line per member of `name` whose parameter types or return type differ from the glue.
 * `uncompared` names each member with no parsed signature or absent from the glue.
 */
function signatureDriftOf(
  name: string,
  members: { signatures: Map<string, Signature>; unparsed: string[] },
  glue: Map<string, Signature>,
): { compared: number; drift: string[]; uncompared: string[] } {
  let compared = 0;
  const drift: string[] = [];
  const uncompared = members.unparsed.map((member) => `${name}.${member}: no function signature`);
  for (const [member, own] of members.signatures) {
    const expected = glue.get(member);
    if (expected === undefined) {
      uncompared.push(`${name}.${member}: absent from PHYSICS3D_DTS_EXTRA`);
      continue;
    }
    compared++;
    if (own.params.length !== expected.params.length) {
      drift.push(
        `${name}.${member}: ${own.params.length} parameters != ${expected.params.length} in the glue`,
      );
      continue;
    }
    own.params.forEach((param, i) => {
      if (param !== expected.params[i])
        drift.push(
          `${name}.${member}: parameter ${i} is ${param} != ${expected.params[i]} in the glue`,
        );
    });
    if (own.ret !== expected.ret)
      drift.push(`${name}.${member}: returns ${own.ret} != ${expected.ret} in the glue`);
  }
  return { compared, drift, uncompared };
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

  it("every export of the two bridge types has the parameters and the return type that the glue declares", () => {
    const glue = glueSignatures();
    expect(glue.size, "the parser read PHYSICS3D_DTS_EXTRA").toBeGreaterThanOrEqual(70);
    const core = signatureDriftOf(
      "WasmEnginePhysics3D",
      memberSignatures(CORE_BRIDGE_TS, "WasmEnginePhysics3D"),
      glue,
    );
    const plugin = signatureDriftOf(
      "Physics3DWasmBridge",
      memberSignatures(PLUGIN_BRIDGE_TS, "Physics3DWasmBridge"),
      glue,
    );
    expect(core.compared, "core members compared with the glue").toBeGreaterThanOrEqual(70);
    expect(plugin.compared, "plugin members compared with the glue").toBeGreaterThanOrEqual(70);
    expect({
      signatureDrift: [...core.drift, ...plugin.drift],
      uncompared: [...core.uncompared, ...plugin.uncompared],
    }).toEqual({ signatureDrift: [], uncompared: [] });
  });

  it("every physics3d export of the Engine impl block is declared by WasmEnginePhysics3D", () => {
    const declared = declaredMembers(CORE_BRIDGE_TS, "WasmEnginePhysics3D");
    expect(declared, "the parser read WasmEnginePhysics3D").toEqual(
      expect.arrayContaining(["physics3d_step", "physics3d_find_path_3d"]),
    );
    const block = wasmBindgenEngineExports(read(BINDINGS_RS));
    expect(
      block,
      `${BINDINGS_RS} has a "#[wasm_bindgen]" "impl Engine {" block closed by a column-0 "}"`,
    ).toBeDefined();
    const rustExports = block ?? [];
    const physics3d = rustExports.filter((name) => name.startsWith("physics3d_"));
    expect(physics3d, "the block scan reached the physics3d exports").toEqual(
      expect.arrayContaining(["physics3d_step", "physics3d_find_path_3d"]),
    );
    const removed = [
      "physics3d_bulk_sync_from_rapier",
      "physics3d_bulk_sync_to_rapier",
      "physics3d_bulk_apply_impulse",
    ];
    expect({
      stillExported: removed.filter((name) => rustExports.includes(name)),
      undeclared: physics3d.filter((name) => !declared.includes(name)),
    }).toEqual({ stillExported: [], undeclared: [] });
  });
});
