import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { GwenError, NUMERIC_ACCESSORS } from "@gwenjs/schema";
import { describe, expect, it } from "vitest";

import { computeSchemaLayout, defineComponent } from "../src/schema";

/** Runs `run` and returns what it threw, so a test can read the error. */
function thrown(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  return undefined;
}

describe("a descriptor with an unknown accessor", () => {
  // JSON.parse is the typed route for untrusted input: it returns `any`, so no cast is needed.
  const unknownRead = JSON.parse(
    '{ "ok": { "type": "f32", "byteLength": 4, "read": "getFloat32", "write": "setFloat32" },' +
      ' "bad": { "type": "f32", "byteLength": 4, "read": "getFoo", "write": "setFoo" } }',
  );
  const unknownWrite = JSON.parse(
    '{ "bad": { "type": "i32", "byteLength": 4, "read": "getInt32", "write": "setBar" } }',
  );

  it("unknown accessor throws CORE:SCHEMA_DESCRIPTOR_UNKNOWN", () => {
    const error = thrown(() => computeSchemaLayout(unknownRead));
    expect(error).toBeInstanceOf(GwenError);
    if (!(error instanceof GwenError)) return;
    expect(error.code).toBe("CORE:SCHEMA_DESCRIPTOR_UNKNOWN");
    expect(error.message).toContain('field "bad"');
    expect(error.message).toContain('"getFoo"');
    // It is thrown while the layout is computed, before any serialize call can write.
    const writeError = thrown(() => computeSchemaLayout(unknownWrite));
    expect(writeError).toBeInstanceOf(GwenError);
    if (!(writeError instanceof GwenError)) return;
    expect(writeError.code).toBe("CORE:SCHEMA_DESCRIPTOR_UNKNOWN");
    expect(writeError.message).toContain('field "bad"');
    expect(writeError.message).toContain('"setBar"');
    // An unknown `type` is not an accessor problem: defineComponent still refuses it.
    const typeError = thrown(() =>
      defineComponent({
        name: "Bad",
        schema: JSON.parse('{ "a": { "type": "f33", "byteLength": 4 } }'),
      }),
    );
    expect(typeError).toBeInstanceOf(GwenError);
    if (!(typeError instanceof GwenError)) return;
    expect(typeError.code).toBe("CORE:INVALID_COMPONENT_SCHEMA");
  });
});

describe("the documented accessors", () => {
  it("the error table names exactly the numeric accessors and their set twins", () => {
    const table = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "../errors.table.json",
    );
    const entry = JSON.parse(readFileSync(table, "utf8")).codes.find(
      (row: { name: string }) => row.name === "SCHEMA_DESCRIPTOR_UNKNOWN",
    );
    const expected = [
      ...NUMERIC_ACCESSORS,
      ...NUMERIC_ACCESSORS.map((name) => name.replace("get", "set")),
    ];
    for (const lang of ["en", "fr"]) {
      const named = entry[lang].cause.match(/\b[gs]et(?:Int|Uint|Float)\d+\b/g) ?? [];
      expect([...new Set(named)].sort()).toEqual(expected.sort());
    }
  });
});
