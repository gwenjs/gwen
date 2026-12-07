import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { readRustFiles } from "../src/rust-pin.js";
import { wasmBindgenEngineExports } from "../src/rust-exports.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const CLOSED = "#[wasm_bindgen]\nimpl Engine {\n    pub fn kept() {}\n}\n";
const UNCLOSED = "#[wasm_bindgen]\nimpl Engine {\n    pub fn dropped() {}\n";

/** Every `.rs` path under `dir`, relative, `/`-separated, sorted. The oracle for `readRustFiles`. */
function everyRs(dir: string): string[] {
  const out: string[] = [];
  const walk = (current: string): void => {
    for (const name of readdirSync(current)) {
      const full = path.join(current, name);
      if (statSync(full).isDirectory()) {
        walk(full);
        continue;
      }
      if (name.endsWith(".rs")) out.push(path.relative(dir, full).split(path.sep).join("/"));
    }
  };
  walk(dir);
  return out.sort((a, b) => a.localeCompare(b));
}

describe("wasmBindgenEngineExports", () => {
  it("returns the union of the blocks of two files", () => {
    const alpha = "#[wasm_bindgen]\nimpl Engine {\n    pub fn alpha() {}\n}\n";
    const beta = "#[wasm_bindgen]\nimpl Engine {\n    pub fn beta() {}\n}\n";
    expect(wasmBindgenEngineExports([alpha, beta])).toEqual(["alpha", "beta"]);
    expect(wasmBindgenEngineExports([CLOSED, UNCLOSED])).toEqual(["kept"]);
  });

  it("returns the union of two blocks in one file", () => {
    const text = [
      "#[wasm_bindgen]",
      "impl Engine {",
      "    pub fn one() {}",
      "}",
      "#[wasm_bindgen]",
      "impl Engine {",
      "    pub fn two() {}",
      "}",
      "",
    ].join("\n");
    expect(wasmBindgenEngineExports([text])).toEqual(["one", "two"]);
  });

  it("returns undefined for no text, no block or an unclosed block", () => {
    expect(wasmBindgenEngineExports([])).toBeUndefined();
    expect(wasmBindgenEngineExports(["fn plain() {}"])).toBeUndefined();
    expect(wasmBindgenEngineExports([UNCLOSED])).toBeUndefined();
  });
});

describe("readRustFiles", () => {
  it("reads every .rs file under the core crate sources", () => {
    const dir = path.join(repoRoot, "crates/gwen-core/src");
    const got = readRustFiles(dir);
    expect(got.map((file) => file.path)).toEqual(everyRs(dir));
    const bindings = got.find((file) => file.path === "bindings.rs");
    expect(bindings?.text).toContain("impl Engine {");
  });
});
