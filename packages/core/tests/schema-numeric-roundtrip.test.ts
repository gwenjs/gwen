import { NUMERIC_ACCESSORS } from "@gwenjs/schema";
import { describe, expect, it } from "vitest";

import { Types, computeSchemaLayout } from "../src/schema";
import { StringPoolManager } from "../src/utils/string-pool";

/** Bytes of the buffer past the field: they must stay untouched by a write. */
const SENTINEL = 0xaa;

interface Edge {
  /** What the caller writes. */
  input: number | bigint;
  /** The little-endian bytes the field must hold, read through a second view. */
  bytes: readonly number[];
  /** What the layout reads back. */
  read: number | bigint;
}

interface Case {
  name: string;
  type: (typeof Types)[keyof typeof Types];
  byteLength: number;
  edges: readonly Edge[];
}

const FF = 0xff;
const CASES: readonly Case[] = [
  {
    name: "i32",
    type: Types.i32,
    byteLength: 4,
    edges: [
      { input: 0, bytes: [0, 0, 0, 0], read: 0 },
      { input: -2147483648, bytes: [0x00, 0x00, 0x00, 0x80], read: -2147483648 },
      { input: 2147483647, bytes: [FF, FF, FF, 0x7f], read: 2147483647 },
      { input: 2147483648, bytes: [0x00, 0x00, 0x00, 0x80], read: -2147483648 },
      { input: 0x12345678, bytes: [0x78, 0x56, 0x34, 0x12], read: 0x12345678 },
    ],
  },
  {
    name: "u32",
    type: Types.u32,
    byteLength: 4,
    edges: [
      { input: 0, bytes: [0, 0, 0, 0], read: 0 },
      { input: 4294967295, bytes: [FF, FF, FF, FF], read: 4294967295 },
      { input: 4294967296, bytes: [0, 0, 0, 0], read: 0 },
      { input: 0x12345678, bytes: [0x78, 0x56, 0x34, 0x12], read: 0x12345678 },
    ],
  },
  {
    name: "f32",
    type: Types.f32,
    byteLength: 4,
    edges: [
      { input: 0, bytes: [0, 0, 0, 0], read: 0 },
      { input: 1, bytes: [0x00, 0x00, 0x80, 0x3f], read: 1 },
      // 0.1 is not a float32: the field keeps the nearest one, 0x3dcccccd.
      { input: 0.1, bytes: [0xcd, 0xcc, 0xcc, 0x3d], read: Math.fround(0.1) },
    ],
  },
  {
    name: "f64",
    type: Types.f64,
    byteLength: 8,
    edges: [
      { input: 0, bytes: [0, 0, 0, 0, 0, 0, 0, 0], read: 0 },
      { input: 1, bytes: [0, 0, 0, 0, 0, 0, 0xf0, 0x3f], read: 1 },
      // 0.1 is stored exactly as the float64 0x3fb999999999999a.
      { input: 0.1, bytes: [0x9a, 0x99, 0x99, 0x99, 0x99, 0x99, 0xb9, 0x3f], read: 0.1 },
    ],
  },
  {
    name: "i64",
    type: Types.i64,
    byteLength: 8,
    edges: [
      { input: 1, bytes: [1, 0, 0, 0, 0, 0, 0, 0], read: 1n },
      { input: -1, bytes: [FF, FF, FF, FF, FF, FF, FF, FF], read: -1n },
      { input: 2n ** 63n - 1n, bytes: [FF, FF, FF, FF, FF, FF, FF, 0x7f], read: 2n ** 63n - 1n },
      { input: -(2n ** 63n), bytes: [0, 0, 0, 0, 0, 0, 0, 0x80], read: -(2n ** 63n) },
      { input: 2n ** 63n, bytes: [0, 0, 0, 0, 0, 0, 0, 0x80], read: -(2n ** 63n) },
    ],
  },
  {
    name: "u64",
    type: Types.u64,
    byteLength: 8,
    edges: [
      { input: 255, bytes: [FF, 0, 0, 0, 0, 0, 0, 0], read: 255n },
      { input: 2n ** 64n - 1n, bytes: [FF, FF, FF, FF, FF, FF, FF, FF], read: 2n ** 64n - 1n },
      { input: 2n ** 64n, bytes: [0, 0, 0, 0, 0, 0, 0, 0], read: 0n },
    ],
  },
];

function hex(bytes: ArrayLike<number>): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(" ");
}

describe("numeric types in computeSchemaLayout", () => {
  it("numeric types write and read exact LE bytes", () => {
    // The readers a numeric descriptor may name: the four number types of `Types`.
    expect(NUMERIC_ACCESSORS).toEqual([
      Types.i32.read,
      Types.u32.read,
      Types.f32.read,
      Types.f64.read,
    ]);
    expect(Object.isFrozen(NUMERIC_ACCESSORS)).toBe(true);
    const pools = new StringPoolManager();
    for (const entry of CASES) {
      const layout = computeSchemaLayout({ v: entry.type });
      expect(layout.byteLength, entry.name).toBe(entry.byteLength);
      for (const edge of entry.edges) {
        const label = `${entry.name} ${String(edge.input)}`;
        const buffer = new ArrayBuffer(entry.byteLength + 2);
        new Uint8Array(buffer).fill(SENTINEL);
        const written = layout.serialize({ v: edge.input }, new DataView(buffer), pools);
        expect(written, label).toBe(entry.byteLength);
        // Raw bytes, read by a second view: not through `deserialize`.
        const raw = new Uint8Array(buffer);
        expect(hex(raw.subarray(0, entry.byteLength)), label).toBe(hex(edge.bytes));
        expect(hex(raw.subarray(entry.byteLength)), `${label} overrun`).toBe(
          hex([SENTINEL, SENTINEL]),
        );
        expect(layout.deserialize(new DataView(buffer), pools).v, label).toBe(edge.read);
      }
    }
  });
});
