/**
 * Every export that `WasmEnginePhysics2D` declares in the core bridge types is a `pub fn` of the
 * Rust bindings. The names come from the interface in
 * `packages/core/src/engine/wasm-bridge-types.ts`, read with the TypeScript parser; the Rust side is
 * every `.rs` file under `crates/gwen-core/src` (it has no `js_name`, so a name match is exact).
 * Only the `#[wasm_bindgen]` `impl Engine {` block counts, up to its column-0 `}`, with `//`
 * comments removed: a `pub fn` of a plain `impl Engine` is not a glue export.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { readRustFiles } from "../src/rust-pin.js";
import { wasmBindgenEngineExports } from "../src/rust-exports.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const BRIDGE_TS = "packages/core/src/engine/wasm-bridge-types.ts";
const CORE_RS = "crates/gwen-core/src";
const INTERFACE = "WasmEnginePhysics2D";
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

/**
 * The `dts` lines of the lock of `build`, `scripts/wasm-interface/<build>.lock.json`.
 */
function readLock(build: "light" | "physics2d"): string[] {
  const lock: unknown = JSON.parse(read(`scripts/wasm-interface/${build}.lock.json`));
  const dts: unknown =
    typeof lock === "object" && lock !== null ? Reflect.get(lock, "dts") : undefined;
  if (!Array.isArray(dts) || !dts.every((line) => typeof line === "string")) {
    throw new Error(`${build}.lock.json has no "dts" list of lines`);
  }
  return dts;
}

/** The `lock.dts` lines of `physics2d` that the `light` lock does not hold: the physics2d build's own exports. */
function physics2dOwnDts(): string[] {
  const light = new Set(readLock("light"));
  return readLock("physics2d").filter((line) => !light.has(line));
}

/** `name -> return type` of every `Engine.<name>(...): <type>;` line of the physics2d own `lock.dts`. */
function glueReturnTypes(): Map<string, string> {
  const types = new Map<string, string>();
  for (const line of physics2dOwnDts()) {
    const match = /^Engine\.(\w+)\(.*\): (.+);$/.exec(line);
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

/** The `pub fn` names of every closed wasm-bindgen `impl Engine` block under the core sources. */
function engineExports(): string[] | undefined {
  return wasmBindgenEngineExports(
    readRustFiles(path.join(repoRoot, CORE_RS)).map((file) => file.text),
  );
}

describe("core bridge types of the physics2d variant", () => {
  it("every export that WasmEnginePhysics2D declares is a pub fn of the core bindings", () => {
    const names = declaredExports();
    expect(names, "the parser read the interface").toEqual(
      expect.arrayContaining(["physics_step", "path_find_2d", "physics_teleport_body"]),
    );
    const block = engineExports();
    expect(
      block,
      `${CORE_RS} has a "#[wasm_bindgen]" "impl Engine {" block closed by a column-0 "}"`,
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
        returnTypeDrift.push(`${name}: no glue declaration in the physics2d own lock.dts`);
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
