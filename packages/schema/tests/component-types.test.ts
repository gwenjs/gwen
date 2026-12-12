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
    expect(schema.Types.f64).toEqual({
      type: "f64",
      byteLength: 8,
      read: "getFloat64",
      write: "setFloat64",
    });
    expect(schema.Types.i32).toEqual({
      type: "i32",
      byteLength: 4,
      read: "getInt32",
      write: "setInt32",
    });
    expect(schema.Types.u32).toEqual({
      type: "u32",
      byteLength: 4,
      read: "getUint32",
      write: "setUint32",
    });
    expect(schema.Types.u64).toEqual({
      type: "u64",
      byteLength: 8,
      read: "getBigUint64",
      write: "setBigUint64",
    });
    expect(schema.Types.string).toEqual({
      type: "string",
      byteLength: 4,
      read: "getString",
      write: "setString",
    });
    expect(schema.Types.vec2).toEqual({ type: "vec2", byteLength: 8, fields: ["x", "y"] });
    expect(schema.Types.vec4).toEqual({
      type: "vec4",
      byteLength: 16,
      fields: ["x", "y", "z", "w"],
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

  it("Types and its descriptors are frozen", () => {
    expect(Object.isFrozen(schema.Types)).toBe(true);
    for (const [name, descriptor] of Object.entries(schema.Types)) {
      expect(Object.isFrozen(descriptor), name).toBe(true);
    }
    expect(() => Object.assign(schema.Types.f32, { byteLength: 1 })).toThrow(TypeError);
    expect(schema.Types.f32.byteLength).toBe(4);
  });
});
