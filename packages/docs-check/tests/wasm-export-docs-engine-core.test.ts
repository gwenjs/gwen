/**
 * Every engine wasm export of `bindings.rs` (`new`, `stats`) carries its doc in Rust
 * (`///` above `pub fn`), and the doc names every wire code that the hand text of
 * `WasmEngineBase` or `REQUIRED` names. The export names are the `Engine.constructor(` and
 * `Engine.stats(` lines of the `light`, `physics2d` and `physics3d` locks. Three comments that
 * name `bindings.rs` as the home of the exports must name the child modules.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { wasmBindgenEngineExports } from "../src/rust-exports.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const BINDINGS = ["crates/gwen-core/src/bindings.rs"];
const SURFACE_TS = "packages/schema/src/wasm-exports.generated.ts";
const INTERFACE = "WasmEngineBase";
const CODE = /CORE:[A-Z_]+/g;

/** Export name -> name of its `Engine.` line in the locks (`new` is `constructor` there). */
const EXPECTED: Record<string, string> = { new: "constructor", stats: "stats" };

/** Wire codes the doc of an export must name; `WasmEngineBase` has no `new` member. */
const REQUIRED: Record<string, string[]> = { new: ["CORE:INVALID_MAX_ENTITIES"] };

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

/** Home files named by comments: `file -> true` when the comment still names `bindings.rs`. */
function staleHome(): string[] {
  const stale: string[] = [];
  const lib = read("crates/gwen-core/src/lib.rs")
    .split(/\r?\n/)
    .filter((line) => line.startsWith("//!") && line.includes("**Bindings**"));
  if (
    lib.length === 0 ||
    lib.some((line) => line.includes("bindings.rs") && !line.includes("bindings/"))
  )
    stale.push("crates/gwen-core/src/lib.rs");
  const tools = read("crates/gwen-core/src/build_tools.rs")
    .split(/\r?\n/)
    .filter((line) => line.startsWith("//!"))
    .join("\n");
  if (tools.includes("bindings.rs") && !tools.includes("bindings/build_tools.rs"))
    stale.push("crates/gwen-core/src/build_tools.rs");
  const provider = read("packages/core/tests/integration-wasm/shared-provider.test.ts");
  if (
    provider.includes("bindings.rs:1592") ||
    !provider.includes("bindings/physics2d/collider.rs:213")
  )
    stale.push("packages/core/tests/integration-wasm/shared-provider.test.ts");
  return stale;
}

describe("engine wasm export docs of bindings.rs", () => {
  it("every engine export of bindings.rs has a doc and carries its wire codes", () => {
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
        Object.values(EXPECTED).filter((name) => !names.includes(name)),
        `every expected export is an \`Engine.\` line of ${build}.lock.json`,
      ).toEqual([]);
    }

    const docs = rustDocs(BINDINGS.map(read));
    expect(docs, "bindings.rs holds a closed block").toBeDefined();
    const found = [...(docs?.keys() ?? [])];
    expect([...found].sort()).toEqual(Object.keys(EXPECTED).sort());

    const hand = handDocs();
    expect(hand.size, "the interface was read").toBeGreaterThan(0);

    const undocumented = found.filter((name) => (docs?.get(name) ?? "") === "");
    const missing: string[] = [];
    for (const name of Object.keys(EXPECTED)) {
      const wanted = `${hand.get(name) ?? ""}\n${(REQUIRED[name] ?? []).join(" ")}`;
      for (const code of missingCodes(wanted, docs?.get(name) ?? ""))
        missing.push(`${name}: ${code}`);
    }
    expect({ undocumented, missing, staleHome: staleHome() }).toEqual({
      undocumented: [],
      missing: [],
      staleHome: [],
    });
  });
});
