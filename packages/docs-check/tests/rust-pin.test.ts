import path from "node:path";
import { fileURLToPath } from "node:url";
import { GwenError } from "@gwenjs/schema";
import { describe, expect, it } from "vitest";
import { assertRustPin, findRustPin } from "../src/rust-pin.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../../..");

function fixture(name: string): string {
  return path.join(here, "fixtures", name);
}

function thrown(run: () => void): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  return undefined;
}

describe("findRustPin", () => {
  it("finds a symbol moved to a child directory", () => {
    const dir = fixture("rust-child");
    const found = { files: ["nested/item.rs"], count: 1 };
    expect(findRustPin({ dir, symbol: "moved_symbol" })).toEqual(found);
    expect(assertRustPin({ dir, symbol: "moved_symbol" })).toEqual(found);
  });

  it("counts a symbol in parent and child as two", () => {
    const dir = fixture("rust-both");
    expect(findRustPin({ dir, symbol: "Twice" })).toEqual({
      files: ["kid/child.rs", "parent.rs"],
      count: 2,
    });
  });

  it("throws dir and symbol when no file or only a comment declares it", () => {
    const empty = fixture("rust-missing");
    const comment = fixture("rust-comment");
    expect(() => assertRustPin({ dir: empty, symbol: "gone" })).toThrow(
      `${empty} declares no gone`,
    );
    expect(() => assertRustPin({ dir: comment, symbol: "gone" })).toThrow(
      `${comment} declares no gone`,
    );
    expect(() => assertRustPin({ dir: comment, text: "only in a comment" })).toThrow(
      `${comment} holds no text only in a comment`,
    );
  });

  it("throws a DOCS GwenError for a bad pin, a missing symbol and missing text", () => {
    const empty = fixture("rust-missing");
    const comment = fixture("rust-comment");
    const dir = fixture("rust-child");
    const errors = [
      thrown(() => assertRustPin({ dir: empty, symbol: "gone" })),
      thrown(() => assertRustPin({ dir: comment, text: "only in a comment" })),
      thrown(() => assertRustPin({ dir })),
    ];
    expect(errors.map((error) => error instanceof GwenError)).toEqual([true, true, true]);
    expect(errors.map((error) => (error instanceof GwenError ? error.code : ""))).toEqual([
      "DOCS:RUST_PIN",
      "DOCS:RUST_PIN",
      "DOCS:RUST_PIN",
    ]);
  });

  it("throws when a pin has both or neither of symbol and text", () => {
    const dir = fixture("rust-child");
    expect(() => assertRustPin({ dir, symbol: "moved_symbol", text: "pub fn" })).toThrow(
      "a rust pin needs exactly one of symbol or text",
    );
    expect(() => assertRustPin({ dir })).toThrow("a rust pin needs exactly one of symbol or text");
  });

  it("finds exactly two Physics2DError::StaleBodyHandle sites under physics2d", () => {
    const dir = path.join(repoRoot, "crates/gwen-core/src/physics2d");
    expect(findRustPin({ dir, text: "Physics2DError::StaleBodyHandle" }).count).toBe(2);
  });
});
