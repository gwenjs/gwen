/**
 * The generated declarations show the Rust doc text of a physics3d export. Reads the real
 * `gwen_core.d.ts` of each wasm build and compares the `/** *\/` above `physics3d_add_force(` with
 * the `///` text of `physics3d_add_force` in `bindings/physics3d/force.rs`.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const EXPORT = "physics3d_add_force";

function declarations(build: "light" | "physics2d" | "physics3d"): string {
  return readFileSync(path.join(repoRoot, `packages/core/wasm/${build}/gwen_core.d.ts`), "utf8");
}

/** Doc text without its comment marks: no `/**`, `*\/`, leading `*` or `///`, no blank line. */
function normalise(lines: readonly string[]): string {
  return lines
    .map((line) =>
      line
        .trim()
        .replace(/^(?:\/\*\*|\*\/|\*|\/\/\/)\s?/, "")
        .replace(/\*\/$/, "")
        .trim(),
    )
    .filter((line) => line !== "" && line !== "/**" && line !== "*/")
    .join("\n");
}

/** The `/** *\/` block that ends on the line above `<name>(`, normalised; `undefined` when none. */
function declarationDoc(dts: string, name: string): string | undefined {
  const lines = dts.split(/\r?\n/);
  const at = lines.findIndex((line) => line.trimStart().startsWith(`${name}(`));
  if (at < 1 || (lines[at - 1] ?? "").trim() !== "*/") return undefined;
  let start = at - 1;
  while (start >= 0 && !(lines[start] ?? "").trim().startsWith("/**")) start -= 1;
  return start < 0 ? undefined : normalise(lines.slice(start, at));
}

/** The `///` block above `pub fn <name>` in `text`, normalised; `undefined` when none. */
function rustDoc(text: string, name: string): string | undefined {
  const lines = text.split(/\r?\n/);
  const at = lines.findIndex((line) => new RegExp(`^\\s*pub fn ${name}\\b`).test(line));
  if (at < 0) return undefined;
  const block: string[] = [];
  for (let cursor = at - 1; cursor >= 0; cursor -= 1) {
    const above = (lines[cursor] ?? "").trim();
    if (above.startsWith("///")) block.unshift(above);
    else if (above.startsWith("#[")) continue;
    else break;
  }
  return normalise(block);
}

describe("generated wasm declarations carry the Rust export docs", () => {
  it("the physics3d declarations show the Rust doc text of physics3d_add_force, wire code included", () => {
    // The readers read the way the contract says.
    expect(declarationDoc("a(): void;", "a"), "no block above").toBeUndefined();
    expect(declarationDoc("/**\n * Doc.\n */\na(): void;", "a")).toBe("Doc.");
    expect(rustDoc("/// Doc.\n#[x]\npub fn a() {}", "a")).toBe("Doc.");

    const physics3d = declarations("physics3d");
    const dtsDoc = declarationDoc(physics3d, EXPORT);
    const source = readFileSync(
      path.join(repoRoot, "crates/gwen-core/src/bindings/physics3d/force.rs"),
      "utf8",
    );
    expect(dtsDoc, "the declarations hold a doc above the export").toBeDefined();
    expect(dtsDoc).toBe(rustDoc(source, EXPORT));
    expect(dtsDoc).toContain("PHYSICS3D:BODY_NOT_FOUND");

    expect(declarations("light"), "light has no 3D export").not.toContain(`${EXPORT}(`);
    expect(declarations("physics2d"), "physics2d has no 3D export").not.toContain(`${EXPORT}(`);
    for (const build of ["light", "physics2d", "physics3d"] as const) {
      expect(declarations(build), `${build} holds stats(`).toContain("stats(");
    }
  });
});
