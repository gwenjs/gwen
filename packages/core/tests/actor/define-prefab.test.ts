import { readFileSync } from "node:fs";
import { GwenError } from "@gwenjs/schema";
import { stubComponent, stubHealth } from "../helpers/stub-component";
import { describe, it, expect } from "vitest";
import { CoreErrorCodes } from "../../src/errors.generated";
import { definePrefab } from "../../src/actor/runtime/define-prefab";
import { definePrefabOf } from "../helpers/js-callers.mjs";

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

  it("a child with no own init keeps the init of its base", () => {
    const init = (): void => {};
    const base = definePrefab([{ def: Position, defaults: {} }], { init });
    const plain = definePrefab([{ def: Position, defaults: {} }]);
    expect(definePrefab([base]).init).toBe(init);
    expect(plain.init).toBeUndefined();
    expect(definePrefab([plain]).init).toBeUndefined();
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

  it("names the prefab with options.name, also with an init", () => {
    const named = definePrefab([Position], { name: "BulletPrefab" });
    const withInit = definePrefab([Position], {
      name: "BulletPrefab",
      init: (_props: void, set) => {
        set(Position, {});
      },
    });
    expect(named.__prefabName__).toBe("BulletPrefab");
    expect(withInit.__prefabName__).toBe("BulletPrefab");
  });

  it("an invalid entry names the prefab when options.name is set", () => {
    const named = catchError(() => {
      // `JSON.parse` returns `any`: the one way to hand the types a bad entry with no cast.
      definePrefab([{ def: Position, defaults: {} }, JSON.parse("null")], { name: "Shot" });
    });
    expect(named).toBeInstanceOf(GwenError);
    if (!(named instanceof GwenError)) throw new Error("missing GwenError");
    expect(named.code).toBe(CoreErrorCodes.INVALID_COMPONENT_TYPE);
    expect(named.message).toContain(
      'definePrefab entry 1 of "Shot" is not a component, a { def, defaults } slot, or a prefab.',
    );
    const unnamed = catchError(() => {
      defineRaw([undefined]);
    });
    if (!(unnamed instanceof GwenError)) throw new Error("missing GwenError");
    expect(unnamed.message).toContain(
      "definePrefab entry 0 is not a component, a { def, defaults } slot, or a prefab.",
    );
  });

  it("documents options.name in the JSDoc and in both API docs", () => {
    const source = readFileSync(
      new URL("../../src/actor/runtime/define-prefab.ts", import.meta.url),
      "utf8",
    );
    const field = source.indexOf("readonly __prefabName__");
    const fieldDoc = source.slice(source.lastIndexOf("/**", field), field);
    expect(fieldDoc).not.toContain("Always");
    const fn = source.indexOf("export function definePrefab");
    const fnDoc = source.slice(source.lastIndexOf("/**", fn), fn);
    const param = fnDoc.split("\n").find((line) => line.includes("@param options")) ?? "";
    expect(param).toContain("`name`");
    for (const doc of ["../../../../docs/api/core.md", "../../../../docs/fr/api/core.md"]) {
      const text = readFileSync(new URL(doc, import.meta.url), "utf8");
      expect(definePrefabSection(text)).toContain("options.name");
    }
  });

  it("the definePrefab pages say usePrefab gives its props to init", () => {
    const stale =
      /spawn\(overrides|every actor spawn|every spawn of th|chaque spawn d('acteur|u prefab|e ce prefab)|un spawn d'acteur sa/;
    for (const doc of ["../../../../docs/api/core.md", "../../../../docs/fr/api/core.md"]) {
      const text = definePrefabSection(readFileSync(new URL(doc, import.meta.url), "utf8"));
      expect(text).toContain("usePrefab(P).spawn(props)");
      expect(text).not.toMatch(stale);
      const guide = new URL(doc.replace("api/core", "essentials/prefabs"), import.meta.url);
      expect(readFileSync(guide, "utf8")).not.toMatch(stale);
    }
  });

  it("the definePrefab pages say placePrefab runs init", () => {
    const wanted: [string, string][] = [
      ["../../../../docs/api/core.md", "`placePrefab` runs `init` with `options.props`"],
      ["../../../../docs/fr/api/core.md", "`placePrefab` exécute `init` avec `options.props`"],
    ];
    const missing = wanted.filter(([doc, sentence]) => {
      const text = readFileSync(new URL(doc, import.meta.url), "utf8");
      return !definePrefabSection(text).includes(sentence);
    });
    expect(missing).toEqual([]);
  });

  it("the public snapshot drops PrefabOverrides", () => {
    const published = [
      "../../public-api.snap.json",
      "../../README.md",
      "../../../plugin-conformance/src/framework-entries.generated.ts",
    ];
    const naming = published.filter((file) =>
      readFileSync(new URL(file, import.meta.url), "utf8").includes("PrefabOverrides"),
    );
    expect(naming).toEqual([]);
  });

  it("documents the init run and its errors on PrefabHandle.spawn", () => {
    const source = readFileSync(
      new URL("../../src/actor/runtime/use-actor.ts", import.meta.url),
      "utf8",
    );
    const at = source.indexOf("spawn(...args: P extends void ? [] : [props: P]): EntityId;");
    const doc = source.slice(source.lastIndexOf("/**", at), at).replace(/\n\s*\* ?/g, " ");
    expect(doc).toContain("CORE:PREFAB_SET_UNKNOWN_COMPONENT");
    expect(doc).toContain("CORE:PREFAB_INIT_ASYNC");
    expect(doc).not.toContain("merged (shallow) with each component's declared defaults");
  });

  it("PrefabHandle.spawn documents props and refusal", () => {
    const source = readFileSync(
      new URL("../../src/actor/runtime/use-actor.ts", import.meta.url),
      "utf8",
    );
    const at = source.indexOf("  spawn(", source.indexOf("export interface PrefabHandle"));
    const doc = source.slice(source.lastIndexOf("/**", at), at).replace(/\n\s*\* ?/g, " ");
    const named = [
      "`init` gets the props",
      "CORE:SCENE_SPAWN_IN_FACTORY",
      "CORE:ACTOR_SPAWN_AFTER_SCOPE_END",
      "CORE:PREFAB_SET_UNKNOWN_COMPONENT",
      "CORE:PREFAB_INIT_ASYNC",
    ];
    expect(named.filter((text) => !doc.includes(text))).toEqual([]);
  });

  it("documents CORE:INVALID_COMPONENT_TYPE on a bad entry", () => {
    const file = new URL("../../src/actor/runtime/define-prefab.ts", import.meta.url);
    const source = readFileSync(file, "utf8");
    const at = source.indexOf("export function definePrefab");
    const doc = source.slice(source.lastIndexOf("/**", at), at);
    expect(doc).toContain("@throws {GwenError} code `CORE:INVALID_COMPONENT_TYPE`");
  });
});

function defineRaw(entries: readonly unknown[]): void {
  definePrefabOf(entries);
}

function catchError(run: () => void): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  return undefined;
}

/** The `definePrefab` section of an API page: its heading up to the next heading. */
function definePrefabSection(text: string): string {
  const start = text.search(/^#{2,4} definePrefab\(/m);
  if (start < 0) return "";
  const rest = text.slice(text.indexOf("\n", start) + 1);
  const next = rest.search(/^#{2,4} /m);
  return next < 0 ? rest : rest.slice(0, next);
}
