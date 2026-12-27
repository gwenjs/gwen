/**
 * Layer masks. Names become bits, numbers stay raw, arrays are OR-ed.
 */

import { describe, expect, it } from "vitest";
import * as api from "../src/index.js";

class LayerFailure extends Error {
  readonly code: string;

  constructor(code: string, what: string) {
    super(what);
    this.name = "LayerFailure";
    this.code = code;
  }
}

function failLayer(code: string, what: string): never {
  throw new LayerFailure(code, what);
}

function thrown(body: () => void): LayerFailure {
  try {
    body();
  } catch (error) {
    expect(error).toBeInstanceOf(LayerFailure);
    if (error instanceof LayerFailure) return error;
  }
  throw new Error("expected LayerFailure");
}

function namedLayers(count: number): Record<string, number> {
  const layers: Record<string, number> = {};
  for (let bit = 0; bit < count; bit += 1) {
    layers[`l${bit}`] = bit;
  }
  return layers;
}

describe("LayerRegistry", () => {
  it("throws past 32 layers", () => {
    expect(typeof api.LayerRegistry).toBe("function");
    const full = new api.LayerRegistry(namedLayers(32), failLayer);
    expect(full.select("l0", "membership", 0)).toBe(1);
    const error = thrown(() => new api.LayerRegistry(namedLayers(33), failLayer));
    expect(error.code).toBe(api.LAYER_ERROR_CODES.LAYER_LIMIT);
    expect(error.message).toBe("A layer registry accepts at most 32 layers, received 33.");
  });

  it("unknown name throws through onError", () => {
    expect(typeof api.LayerRegistry).toBe("function");
    const registry = new api.LayerRegistry({ ground: 0 }, failLayer);
    const error = thrown(() => registry.select("missing", "membership", 0));
    expect(error.code).toBe(api.LAYER_ERROR_CODES.LAYER_UNKNOWN);
    expect(error.message).toBe('Unknown layer "missing" in membership. Declared layers: [ground].');
    // With no `onError`, a `GwenError`. An inherited key is not a layer either.
    let caught: unknown;
    try {
      new api.LayerRegistry().select("toString", "groups", 0);
    } catch (bare) {
      caught = bare;
    }
    expect(caught).toMatchObject({
      code: "PHYSICS:INVALID_COLLISION_GROUPS",
      message: expect.stringContaining('Unknown layer "toString" in groups.'),
    });
  });

  it("bit index out of range throws", () => {
    expect(typeof api.LayerRegistry).toBe("function");
    const high = thrown(() => new api.LayerRegistry({ high: 32 }, failLayer));
    expect(high.code).toBe(api.LAYER_ERROR_CODES.LAYER_BIT_RANGE);
    expect(high.message).toBe('Layer "high" bit 32 is outside 0..31.');
    const low = thrown(() => new api.LayerRegistry({ low: -1 }, failLayer));
    expect(low.code).toBe(api.LAYER_ERROR_CODES.LAYER_BIT_RANGE);
    expect(low.message).toBe('Layer "low" bit -1 is outside 0..31.');
    const top = new api.LayerRegistry({ top: 31 }, failLayer);
    expect(top.select("top", "membership", 0)).toBe(2147483648);
  });

  it("resolves a name, a number and a mixed array", () => {
    expect(typeof api.LayerRegistry).toBe("function");
    const empty = new api.LayerRegistry({}, failLayer);
    expect(empty.select(3, "mask", 0)).toBe(3);
    expect(empty.select([], "mask", 0)).toBe(0);
    const one = new api.LayerRegistry({ only: 0 }, failLayer);
    expect(one.select("only", "membership", 0)).toBe(1);
    const registry = new api.LayerRegistry({ ground: 0, shelf: 3 }, failLayer);
    expect(registry.select("shelf", "membership", 0)).toBe(8);
    expect(registry.select(7, "mask", 0)).toBe(7);
    expect(registry.select(["ground", 4], "membership", 0)).toBe(5);
    const full = new api.LayerRegistry(namedLayers(32), failLayer);
    expect(full.select("l31", "membership", 0)).toBe(2147483648);
    // Only a whole selector may be unset: an unset item of a list throws.
    const hole: string[] = [];
    hole.length = 1;
    const names = ["ground"];
    names.length = 2;
    const groups = [api.defineCollisions({ enemy: [] }).enemy];
    groups.length = 2;
    for (const list of [hole, names, groups]) {
      expect(() => registry.select(list, "mask", 0)).toThrow(TypeError);
    }
  });
});
