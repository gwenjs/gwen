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

  it("Types is frozen and rejects a new key", () => {
    expect(Object.isFrozen(schema.Types)).toBe(true);
    expect(() => Object.defineProperty(schema.Types, "extra", { value: 1 })).toThrow(TypeError);
    expect("extra" in schema.Types).toBe(false);
  });

  it("every Types descriptor is frozen", () => {
    const entries = Object.entries(schema.Types);
    expect(entries).toHaveLength(15);
    for (const [key, descriptor] of entries) {
      expect(Object.isFrozen(descriptor), key).toBe(true);
    }
    expect(() => Object.assign(schema.Types.f32, { byteLength: 8 })).toThrow(TypeError);
    expect(schema.Types.f32.byteLength).toBe(4);
  });

  it("every Types fields array is frozen", () => {
    const withFields = [
      schema.Types.vec2,
      schema.Types.vec3,
      schema.Types.vec4,
      schema.Types.quat,
      schema.Types.color,
    ];
    for (const descriptor of withFields) {
      expect(Object.isFrozen(descriptor.fields), descriptor.type).toBe(true);
    }
    expect(() => Array.prototype.push.call(schema.Types.vec3.fields, "w")).toThrow(TypeError);
    expect(schema.Types.vec3.fields).toEqual(["x", "y", "z"]);
  });
});
