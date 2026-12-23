/**
 * Every engine wasm export of `query.rs`, `shared_buffer.rs`, `transform2d.rs`
 * and `transform3d.rs` carries its doc in Rust
 * (`///` above `pub fn`), and the doc names every wire code that the hand text of
 * `WasmEngineBase` names. The Rust side is an explicit list of four files; the export names are
 * the `Engine.` lines of the `light`, `physics2d` and `physics3d` locks.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { wasmBindgenEngineExports } from "../src/rust-exports.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const BINDINGS = ["query.rs", "shared_buffer.rs", "transform2d.rs", "transform3d.rs"].map(
  (name) => `crates/gwen-core/src/bindings/${name}`,
);
const SURFACE_TS = "packages/schema/src/wasm-exports.generated.ts";
const INTERFACE = "WasmEngineBase";
const CODE = /CORE:[A-Z_]+/g;

const EXPECTED = [
  "update_entity_archetype",
  "remove_entity_from_query",
  "get_entity_generation",
  "query_entities",
  "query_entities_to_buffer",
  "get_query_result_ptr",
  "get_query_result_capacity",
  "alloc_shared_buffer",
  "free_shared_buffer",
  "sync_transforms_to_buffer",
  "add_entity_transform",
  "set_entity_parent",
  "translate_entity",
  "set_entity_local_position",
  "set_entity_local_rotation",
  "set_entity_local_scale",
  "get_entity_local_x",
  "get_entity_local_y",
  "get_entity_world_x",
  "get_entity_world_y",
  "get_entity_world_rotation",
  "get_entity_world_scale_x",
  "get_entity_world_scale_y",
  "get_entity_local_rotation",
  "has_entity_parent",
  "has_entity_transform",
  "update_transforms",
  "transform_history_commit",
  "transform_history_ptr",
  "transform_history_snap",
  "mark_entity_teleport",
  "transform3d_add",
  "transform3d_set_position",
  "transform3d_set_rotation",
  "transform3d_set_scale",
  "transform3d_set_parent",
  "transform3d_mark_teleport",
  "transform3d_has",
  "transform3d_read_world",
  "transform3d_history_commit",
  "transform3d_history_ptr",
  "transform3d_history_snap",
];

function read(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8");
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

/** Member name -> text of its JSDoc blocks for `WasmEngineBase`; `//` comments are left out. */
function handDocs(): Map<string, string> {
  const text = read(SURFACE_TS);
  const file = ts.createSourceFile(SURFACE_TS, text, ts.ScriptTarget.Latest, true);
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

function lockEngineNames(build: "light" | "physics2d" | "physics3d"): string[] {
  const lock: unknown = JSON.parse(read(`scripts/wasm-interface/${build}.lock.json`));
  const dts: unknown =
    typeof lock === "object" && lock !== null && "dts" in lock ? lock.dts : undefined;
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
  "    // Errors with `CORE:IN_A_SLASH_COMMENT`.",
  "    #[allow(clippy::too_many_arguments)]",
  "    pub fn undocumented(&self) {}",
  "",
  "    // note",
  "    /// Documented.",
  "    #[allow(dead_code)]",
  "    pub fn documented(&self) {}",
  "}",
].join("\n");

describe("engine wasm export docs", () => {
  it("every engine export of query, shared_buffer, transform2d and transform3d has a doc and carries the wire codes of its hand text", () => {
    // Boundary checks first: the reader is read the way the contract says.
    expect(rustDocs([]), "a text with zero blocks reads as undefined").toBeUndefined();
    expect(rustDocs(["pub fn orphan() {}"]), "no closed block").toBeUndefined();
    const fixture = rustDocs([FIXTURE]);
    expect(fixture?.get("documented"), "`#[...]` and `//` lines are skipped").toBe("Documented.");
    expect(fixture?.get("undocumented"), "a `//` line holds no doc").toBe("");
    expect(
      missingCodes("Throws `CORE:IN_A_SLASH_COMMENT`.", fixture?.get("undocumented") ?? "x"),
      "a code only in a `//` comment does not count",
    ).toEqual(["CORE:IN_A_SLASH_COMMENT"]);
    expect(missingCodes("No code here.", ""), "an export with no hand code").toEqual([]);

    for (const build of ["light", "physics2d", "physics3d"] as const) {
      const names = lockEngineNames(build);
      expect(
        EXPECTED.filter((name) => !names.includes(name)),
        `every expected export is an \`Engine.\` line of ${build}.lock.json`,
      ).toEqual([]);
    }

    const docs = rustDocs(BINDINGS.map(read));
    expect(docs, "the bindings hold a closed block").toBeDefined();
    const found = [...(docs?.keys() ?? [])];
    expect(found.length, "the scan reached the exports").toBeGreaterThan(0);
    expect([...found].sort()).toEqual([...EXPECTED].sort());

    const hand = handDocs();
    expect(hand.get("transform3d_set_parent"), "the hand text names a code").toContain(
      "CORE:INVALID_PARENT",
    );
    expect(hand.size, "the interface was read").toBeGreaterThanOrEqual(EXPECTED.length);

    const undocumented = found.filter((name) => (docs?.get(name) ?? "") === "");
    const missing: string[] = [];
    for (const name of EXPECTED) {
      for (const code of missingCodes(hand.get(name) ?? "", docs?.get(name) ?? ""))
        missing.push(`${name}: ${code}`);
    }
    expect({ undocumented, missing }).toEqual({ undocumented: [], missing: [] });
  });
});
