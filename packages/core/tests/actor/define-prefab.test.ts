import { readFileSync } from "node:fs";
import { GwenError } from "@gwenjs/schema";
import { stubComponent, stubHealth } from "../helpers/stub-component";
import { describe, it, expect } from "vitest";
import { CoreErrorCodes } from "../../src/engine/engine-errors";
import { definePrefab } from "../../src/actor/runtime/define-prefab";

// Minimal component-like objects for testing (no real ECS needed)
const Position = stubComponent("Position");
const Health = stubHealth("Health");

describe("definePrefab", () => {
  it("returns a PrefabDefinition with the given components", () => {
    const prefab = definePrefab([
      { def: Position, defaults: { x: 0, y: 0 } },
      { def: Health, defaults: { hp: 100 } },
    ]);

    expect(prefab.components).toHaveLength(2);
    const first = prefab.components[0];
    const second = prefab.components[1];
    if (first === undefined || second === undefined) throw new Error("missing prefab slot");
    expect(first.def).toBe(Position);
    expect(first.defaults).toEqual({ x: 0, y: 0 });
    expect(second.def).toBe(Health);
  });

  it('sets __prefabName__ to "anonymous" by default', () => {
    const prefab = definePrefab([]);
    expect(prefab.__prefabName__).toBe("anonymous");
  });

  it("accepts an empty components array", () => {
    const prefab = definePrefab([]);
    expect(prefab.components).toHaveLength(0);
  });

  it("does not mutate the input array", () => {
    const input = [{ def: Position, defaults: {} }];
    definePrefab(input);
    expect(input).toHaveLength(1);
  });

  it("returns a frozen object (immutable)", () => {
    const prefab = definePrefab([]);
    expect(Object.isFrozen(prefab)).toBe(true);
  });

  it("a bare def is a slot with empty defaults", () => {
    const prefab = definePrefab([Position]);
    expect(prefab.components).toEqual([{ def: Position, defaults: {} }]);
  });

  it("a prefab entry brings its slots in order", () => {
    const tag = stubHealth("Tag");
    const inner = definePrefab([
      { def: Position, defaults: { x: 1, y: 2 } },
      { def: Health, defaults: { hp: 3 } },
    ]);
    const outer = definePrefab([{ def: tag, defaults: { hp: 4 } }, inner]);
    expect(outer.components).toEqual([
      { def: tag, defaults: { hp: 4 } },
      { def: Position, defaults: { x: 1, y: 2 } },
      { def: Health, defaults: { hp: 3 } },
    ]);
  });

  it("an empty prefab adds no slot", () => {
    const empty = definePrefab([]);
    const outer = definePrefab([empty, { def: Health, defaults: { hp: 4 } }]);
    expect(outer.components).toEqual([{ def: Health, defaults: { hp: 4 } }]);
  });

  it("a def given twice keeps one slot", () => {
    const prefab = definePrefab([
      { def: Position, defaults: { x: 1, y: 2 } },
      { def: Health, defaults: { hp: 3 } },
      { def: Position, defaults: { x: 9 } },
    ]);
    expect(prefab.components).toEqual([
      { def: Position, defaults: { x: 9, y: 2 } },
      { def: Health, defaults: { hp: 3 } },
    ]);
  });

  it("a def via a prefab keeps its first place", () => {
    const base = definePrefab([
      { def: Position, defaults: { x: 1, y: 2 } },
      { def: Health, defaults: { hp: 3 } },
    ]);
    const composed = definePrefab([base, { def: Position, defaults: { y: 8 } }]);
    expect(composed.components).toEqual([
      { def: Position, defaults: { x: 1, y: 8 } },
      { def: Health, defaults: { hp: 3 } },
    ]);
  });

  it("two def objects of one name, one slot", () => {
    const first = stubComponent("Shared");
    const second = stubComponent("Shared");
    const prefab = definePrefab([
      { def: first, defaults: { x: 1, y: 2 } },
      { def: Health, defaults: { hp: 3 } },
      { def: second, defaults: { x: 9 } },
    ]);
    expect(prefab.components).toEqual([
      { def: second, defaults: { x: 9, y: 2 } },
      { def: Health, defaults: { hp: 3 } },
    ]);
  });

  it("composing leaves the base prefab unchanged", () => {
    const base = definePrefab([{ def: Position, defaults: { x: 1, y: 2 } }]);
    const slot = base.components[0];
    if (slot === undefined) throw new Error("missing slot");
    const composed = definePrefab([base, { def: Position, defaults: { x: 9 } }]);
    expect(base.components[0]?.defaults).toBe(slot.defaults);
    expect(base.components[0]?.defaults).toEqual({ x: 1, y: 2 });
    expect(composed.components[0]?.defaults).toEqual({ x: 9, y: 2 });
    expect(composed.components[0]?.defaults).not.toBe(slot.defaults);
  });

  it("extensions merge by key, last wins", () => {
    const left = definePrefab([{ def: Position, defaults: {} }], {
      extensions: { label: "keep", physics2d: { bodyType: "dynamic", ccdEnabled: true } },
    });
    const right = definePrefab([{ def: Health, defaults: {} }], {
      extensions: { physics2d: { bodyType: "fixed" } },
    });
    const merged = definePrefab([left, right]);
    expect(merged.extensions).toEqual({ label: "keep", physics2d: { bodyType: "fixed" } });
    expect(Object.isFrozen(merged.extensions)).toBe(true);
  });

  it("own extensions win", () => {
    const base = definePrefab([{ def: Position, defaults: {} }], {
      extensions: { label: "base", physics2d: { bodyType: "dynamic", ccdEnabled: true } },
    });
    const composed = definePrefab([base], {
      extensions: { physics2d: { bodyType: "kinematic" } },
    });
    expect(composed.extensions).toEqual({
      label: "base",
      physics2d: { bodyType: "kinematic" },
    });
  });

  it("one extensions source is reused", () => {
    const base = definePrefab([{ def: Position, defaults: {} }], {
      extensions: { label: "only" },
    });
    const composed = definePrefab([definePrefab([]), base]);
    expect(composed.extensions).toBe(base.extensions);
  });

  const badAtIndexOne: readonly (readonly [string, unknown])[] = [
    ["undefined", undefined],
    ["null", null],
    ["42", 42],
    ['"x"', "x"],
    ["{}", {}],
    ["{ def: notAComponent, defaults: {} }", { def: { name: 1 }, defaults: {} }],
    ["{ components: [] }", { components: [] }],
  ];

  it.each(badAtIndexOne)("an entry that is %s throws with its index", (_label, entry) => {
    const error = catchError(() => {
      defineRaw([{ def: Position, defaults: {} }, entry]);
    });
    expect(error).toBeInstanceOf(GwenError);
    if (!(error instanceof GwenError)) throw new Error("missing GwenError");
    expect(error.code).toBe(CoreErrorCodes.INVALID_COMPONENT_TYPE);
    expect(error.message).toContain("definePrefab entry 1");
  });

  it("a bad first entry reports index 0", () => {
    const error = catchError(() => {
      defineRaw([undefined]);
    });
    expect(error).toBeInstanceOf(GwenError);
    if (!(error instanceof GwenError)) throw new Error("missing GwenError");
    expect(error.code).toBe(CoreErrorCodes.INVALID_COMPONENT_TYPE);
    expect(error.message).toContain("definePrefab entry 0 ");
  });

  it("documents CORE:INVALID_COMPONENT_TYPE on a bad entry", () => {
    const source = readFileSync(
      new URL("../../src/actor/runtime/define-prefab.ts", import.meta.url),
      "utf8",
    );
    const at = source.indexOf("export function definePrefab");
    const doc = source.slice(source.lastIndexOf("/**", at), at);
    expect(doc).toContain(
      "@throws {GwenError} code `CORE:INVALID_COMPONENT_TYPE` when an entry is not a component, a `{ def, defaults }` slot, or a prefab.",
    );
  });
});

function defineRaw(entries: readonly unknown[]): void {
  Reflect.apply(definePrefab, undefined, [entries]);
}

function catchError(run: () => void): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  return undefined;
}
