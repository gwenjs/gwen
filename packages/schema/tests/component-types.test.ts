/**
 * The `Types` constant is declared once, in `@gwenjs/schema`.
 */

import { describe, expect, it } from "vitest";
import * as schema from "../src/index.js";

describe("component types in schema", () => {
  it("schema exports Types with today's descriptors", () => {
    expect(schema.Types).toBeTypeOf("object");
    expect(Object.keys(schema.Types)).toEqual([
      "f32",
      "f64",
      "i32",
      "i64",
      "u32",
      "u64",
      "bool",
      "string",
      "persistentString",
      "vec2",
      "vec3",
      "vec4",
      "quat",
      "color",
      "entity",
    ]);
    expect(schema.Types.f32).toEqual({
      type: "f32",
      byteLength: 4,
      read: "getFloat32",
      write: "setFloat32",
    });
    expect(schema.Types.i64).toEqual({
      type: "i64",
      byteLength: 8,
      read: "getBigInt64",
      write: "setBigInt64",
    });
    expect(schema.Types.bool).toEqual({
      type: "bool",
      byteLength: 1,
      read: "getInt8",
      write: "setInt8",
    });
    expect(schema.Types.persistentString).toEqual({
      type: "string",
      byteLength: 4,
      read: "getString",
      write: "setString",
      isPersistent: true,
    });
    expect(schema.Types.vec3).toEqual({ type: "vec3", byteLength: 12, fields: ["x", "y", "z"] });
    expect(schema.Types.quat).toEqual({
      type: "quat",
      byteLength: 16,
      fields: ["x", "y", "z", "w"],
    });
    expect(schema.Types.color).toEqual({
      type: "color",
      byteLength: 16,
      fields: ["r", "g", "b", "a"],
    });
    expect(schema.Types.entity).toEqual({ type: "entity", byteLength: 8 });
  });
});
