/**
 * Every export that `Physics2DWasmBridge` declares in the physics2d plugin is a `pub fn` of the
 * Rust bindings. The names come from the interface in
 * `packages/physics2d/src/plugin/wasm-exports.generated.ts`, read with the TypeScript parser; the Rust side is
 * every `.rs` file under `crates/gwen-core/src` (it has no `js_name`, so a name match is exact).
 * Only the `#[wasm_bindgen]` `impl Engine {` block counts, up to its column-0 `}`, with `//`
 * comments removed: a `pub fn` of a plain `impl Engine` is not a glue export.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { readRustFiles } from "../src/rust-pin.js";
import { wasmBindgenEngineExports } from "../src/rust-exports.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const BRIDGE_TS = "packages/physics2d/src/plugin/wasm-exports.generated.ts";
const CORE_RS = "crates/gwen-core/src";
const INTERFACE = "Physics2DWasmBridge";
const PHYSICS2D_SRC = "packages/physics2d/src";
const NAME_LIST = "packages/physics2d/src/plugin/wasm-export-names.ts";
const NAME_LIST_CONST = "PHYSICS2D_WASM_EXPORTS";

function read(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8");
}

/** The text of the plugin bridge types, or an empty text when the file does not exist. */
function bridgeText(): string {
  return existsSync(path.join(repoRoot, BRIDGE_TS)) ? read(BRIDGE_TS) : "";
}

/** The member names `Physics2DWasmBridge` declares. */
function declaredExports(): string[] {
  const file = ts.createSourceFile(BRIDGE_TS, bridgeText(), ts.ScriptTarget.Latest, true);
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

/** The text of the plugin name list, or an empty text when the file does not exist. */
function nameListText(): string {
  return existsSync(path.join(repoRoot, NAME_LIST)) ? read(NAME_LIST) : "";
}

/** The string literals of the array `PHYSICS2D_WASM_EXPORTS` holds in `text`, in order. */
function listedNames(text: string): string[] {
  const file = ts.createSourceFile(NAME_LIST, text, ts.ScriptTarget.Latest, true);
  const names: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
      if (node.name.text === NAME_LIST_CONST && node.initializer !== undefined) {
        let value: ts.Expression = node.initializer;
        while (ts.isAsExpression(value) || ts.isSatisfiesExpression(value))
          value = value.expression;
        if (ts.isArrayLiteralExpression(value)) {
          for (const element of value.elements) {
            if (ts.isStringLiteral(element)) names.push(element.text);
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return names;
}

/** One member of `Physics2DWasmBridge`: its name, whether it is optional, its return type text. */
function declaredMembers(): { name: string; optional: boolean; returnType: string }[] {
  const file = ts.createSourceFile(BRIDGE_TS, bridgeText(), ts.ScriptTarget.Latest, true);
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
  it("Physics2DWasmBridge members are pub fns", () => {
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

  it("Physics2DWasmBridge has no optional member", () => {
    const members = declaredMembers();
    expect(
      members.map((member) => member.name),
      "the parser read the interface",
    ).toEqual(expect.arrayContaining(["physics_step", "path_find_2d"]));
    expect({
      optionalMembers: members.filter((member) => member.optional).map((member) => member.name),
    }).toEqual({ optionalMembers: [] });
  });

  it("Physics2DWasmBridge members match glue", () => {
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
  it("the physics2d export name list equals the interface members in order", () => {
    const declared = declaredExports();
    expect(declared, "the parser read the interface").toHaveLength(38);
    expect(listedNames(nameListText())).toEqual(declared);
  });

  it("a list with one name removed no longer equals the interface", () => {
    const declared = declaredExports();
    const text = nameListText();
    expect(listedNames(text), "the real list equals the interface").toEqual(declared);
    const dropped = declared[10] ?? "";
    expect(text, "the list holds the name to drop").toContain(`"${dropped}"`);
    const mutated = text.replace(`"${dropped}",`, "");
    const remaining = listedNames(mutated);
    expect(remaining).toHaveLength(declared.length - 1);
    expect(remaining).not.toEqual(declared);
    expect(remaining).not.toContain(dropped);
  });
});
