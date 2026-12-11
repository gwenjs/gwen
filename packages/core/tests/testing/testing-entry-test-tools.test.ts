import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { WasmBridgeImpl } from "../../src/bridge/wasm-bridge.js";
import { invalidateWasmModule } from "../../src/bridge/wasm-module-cache.js";
import { createDisposable } from "../../src/disposable.js";
import { StringPoolManager } from "../../src/utils/string-pool.js";
import * as entry from "../../src/testing.js";

const TOOLS = ["WasmBridgeImpl", "invalidateWasmModule", "createDisposable", "StringPoolManager"];

/** The four tools as their defining modules export them. */
const DEFINED: Record<string, unknown> = {
  WasmBridgeImpl,
  invalidateWasmModule,
  createDisposable,
  StringPoolManager,
};

interface SnapEntry {
  values: string[];
  types: string[];
}

function readSnapshot(): Record<string, SnapEntry> {
  const raw: unknown = JSON.parse(
    readFileSync(new URL("../../public-api.snap.json", import.meta.url), "utf8"),
  );
  if (typeof raw !== "object" || raw === null) throw new Error("snapshot is not an object");
  const out: Record<string, SnapEntry> = {};
  for (const [key, value] of Object.entries(raw)) {
    const values: unknown = Reflect.get(value, "values");
    const types: unknown = Reflect.get(value, "types");
    if (Array.isArray(values) && Array.isArray(types)) {
      out[key] = { values: values.map(String), types: types.map(String) };
    }
  }
  return out;
}

describe("testing entry test tools", () => {
  it("the testing entry exports the four internal test tools as the same objects", () => {
    for (const name of TOOLS) {
      expect(Reflect.get(entry, name), `${name} on ./testing`).toBeDefined();
      expect(Reflect.get(entry, name), `${name} is the defining module object`).toBe(DEFINED[name]);
    }
    expect(typeof entry.createDisposable).toBe("function");
  });

  it("the core snapshot lists the four tools under ./testing and keeps ./internal", () => {
    const snap = readSnapshot();
    const testing = snap["./testing"];
    const internalEntry = snap["./internal"];
    expect(testing?.values).toEqual(expect.arrayContaining(TOOLS));
    expect(internalEntry?.values).toEqual(expect.arrayContaining(TOOLS));
  });
});
