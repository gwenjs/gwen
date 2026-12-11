/**
 * Every physics3d wasm export carries its doc in Rust (`///` above `pub fn`), and the doc names
 * every wire code that the hand text of `Physics3DWasmBridge` names. The Rust side is the ten
 * `crates/gwen-core/src/bindings/physics3d/*.rs` files; the export names are the `Engine.` lines
 * of `physics3d.lock.json` that `light.lock.json` does not hold.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { wasmBindgenEngineExports } from "../src/rust-exports.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const BINDINGS_DIR = "crates/gwen-core/src/bindings/physics3d";
const BRIDGE_TS = "packages/physics3d/src/plugin/bridge.ts";
const INTERFACE = "Physics3DWasmBridge";
const CODE = /(?:PHYSICS3D|CORE):[A-Z_]+/g;

function read(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8");
}

function bindingTexts(): string[] {
  return readdirSync(path.join(repoRoot, BINDINGS_DIR))
    .filter((name) => name.endsWith(".rs"))
    .sort()
    .map((name) => read(`${BINDINGS_DIR}/${name}`));
}

/**
 * `export name -> text of its `///` block`, `""` when it has none. `undefined` when no text holds
 * a closed `#[wasm_bindgen]` `impl Engine {` block. `#[...]` and `//` lines between the doc and
 * `pub fn` are skipped; a `//` line holds no doc. A blank or other line ends the block.
 */
function rustDocs(texts: readonly string[]): Map<string, string> | undefined {
  const names = wasmBindgenEngineExports(texts);
  if (names === undefined) return undefined;
  const docs = new Map<string, string>();
  for (const text of texts) {
    const lines = text.split(/\r?\n/);
    lines.forEach((line, index) => {
      const name = /^\s*pub fn ([A-Za-z_]\w*)/.exec(line)?.[1];
      if (name === undefined || !names.includes(name) || docs.has(name)) return;
      const block: string[] = [];
      for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
        const above = (lines[cursor] ?? "").trim();
        if (above.startsWith("///")) block.unshift(above.slice(3).trim());
        else if (above.startsWith("#[") || above.startsWith("//")) continue;
        else break;
      }
      docs.set(name, block.join("\n").trim());
    });
  }
  return docs;
}

/** Wire codes that `handDoc` names and `rustDoc` does not. */
function missingCodes(handDoc: string, rustDoc: string): string[] {
  const inRust = new Set(rustDoc.match(CODE) ?? []);
  return [...new Set(handDoc.match(CODE) ?? [])].filter((code) => !inRust.has(code));
}

/** Member name -> text of its JSDoc blocks for `Physics3DWasmBridge`; `//` comments are left out. */
function handDocs(): Map<string, string> {
  const text = read(BRIDGE_TS);
  const file = ts.createSourceFile(BRIDGE_TS, text, ts.ScriptTarget.Latest, true);
  const docs = new Map<string, string>();
  for (const statement of file.statements) {
    if (!ts.isInterfaceDeclaration(statement) || statement.name.text !== INTERFACE) continue;
    for (const member of statement.members) {
      if (member.name === undefined || !ts.isIdentifier(member.name)) continue;
      const blocks = (ts.getLeadingCommentRanges(text, member.getFullStart()) ?? [])
        .map((range) => text.slice(range.pos, range.end))
        .filter((block) => block.startsWith("/**"));
      docs.set(member.name.text, blocks.join("\n"));
    }
  }
  return docs;
}

function lockEngineNames(build: "light" | "physics3d"): string[] {
  const lock: unknown = JSON.parse(read(`scripts/wasm-interface/${build}.lock.json`));
  const dts: unknown =
    typeof lock === "object" && lock !== null ? Reflect.get(lock, "dts") : undefined;
  if (!Array.isArray(dts)) throw new Error(`${build}.lock.json has no "dts" list`);
  const names: string[] = [];
  for (const line of dts) {
    const name = typeof line === "string" ? /^Engine\.(\w+)\(/.exec(line)?.[1] : undefined;
    if (name !== undefined) names.push(name);
  }
  return names;
}

const FIXTURE = [
  "#[wasm_bindgen]",
  "impl Engine {",
  "    // Errors with `PHYSICS3D:IN_A_SLASH_COMMENT`.",
  "    #[allow(clippy::too_many_arguments)]",
  "    pub fn undocumented(&self) {}",
  "",
  "    // note",
  "    /// Documented.",
  "    #[allow(dead_code)]",
  "    pub fn documented(&self) {}",
  "}",
].join("\n");

describe("physics3d wasm export docs", () => {
  it("every physics3d export has a non-empty doc comment", () => {
    // Boundary checks first: the reader is read the way the contract says.
    expect(rustDocs([]), "a text with zero blocks reads as undefined").toBeUndefined();
    expect(rustDocs(["pub fn orphan() {}"]), "no closed block").toBeUndefined();
    const fixture = rustDocs([FIXTURE]);
    expect(fixture?.get("documented"), "`#[...]` and `//` lines are skipped").toBe("Documented.");
    expect(fixture?.get("undocumented"), "a `//` line holds no doc").toBe("");
    expect(
      missingCodes("Throws `PHYSICS3D:IN_A_SLASH_COMMENT`.", fixture?.get("undocumented") ?? "x"),
    ).toEqual(["PHYSICS3D:IN_A_SLASH_COMMENT"]);
    expect(missingCodes("No code here.", ""), "an export with no hand code").toEqual([]);

    const expected = lockEngineNames("physics3d").filter(
      (name) => !lockEngineNames("light").includes(name),
    );
    expect(expected, "the locks name 71 physics3d exports").toHaveLength(71);
    const docs = rustDocs(bindingTexts());
    expect(docs, "the bindings hold a closed block").toBeDefined();
    const found = [...(docs?.keys() ?? [])];
    expect(found.length, "the scan reached the exports").toBeGreaterThan(0);
    expect([...found].sort()).toEqual([...expected].sort());

    const undocumented = found.filter((name) => (docs?.get(name) ?? "") === "");
    expect({ undocumented }).toEqual({ undocumented: [] });
  });

  it("every wire code of the Physics3DWasmBridge doc is in the Rust doc of the same export", () => {
    const docs = rustDocs(bindingTexts());
    expect(docs, "the bindings hold a closed block").toBeDefined();
    const hand = handDocs();
    expect(hand.get("physics3d_add_body"), "the hand text names a code").toContain(
      "PHYSICS3D:BODY_ALREADY_EXISTS",
    );
    expect(hand.get("physics3d_overlap_shape"), "a core code is read").toContain(
      "CORE:INVALID_SHARED_BUFFER",
    );
    expect(hand.size, "the interface was read").toBeGreaterThanOrEqual(71);
    const pairs = [...hand.values()].reduce(
      (sum, handDoc) => sum + new Set(handDoc.match(CODE) ?? []).size,
      0,
    );
    expect(pairs, "the hand text holds 50 (export, code) pairs").toBe(50);
    const missing: string[] = [];
    for (const [name, handDoc] of hand) {
      for (const code of missingCodes(handDoc, docs?.get(name) ?? ""))
        missing.push(`${name}: ${code}`);
    }
    expect({ missing }).toEqual({ missing: [] });
  });
});
