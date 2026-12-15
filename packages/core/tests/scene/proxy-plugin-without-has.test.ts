/**
 * Duck-typed reads of a plugin or a component definition go through `get`, so a Proxy whose
 * `get` trap serves a key and that has no `has` trap is read like any other object.
 */
import { describe, expect, it } from "vitest";
import type { GwenPlugin } from "@gwenjs/schema";
import { isComponentDefinition } from "../../src/core/component-type-normalizer";
import { HOT_SCENE, sceneRecordOf, type SceneRecord } from "../../src/hmr/scene-installs";
import { factoryOf } from "../../src/scene/runtime/dev-seam";
import { HOT_FACTORY } from "../../src/system/runtime/dev-seam";
import { createSystemHandle } from "../../src/scene/runtime/system-handle";
import { _withSceneContext, useSystem } from "../../src/scene/runtime/scene-context";
import { hasKey } from "../../src/utils/guards";
import { createSystemHandleOf, useSystemOf } from "../helpers/js-callers.mjs";

/** Serves `served` through `get` only: `in` on the result is false for every served key. */
function servedByGet<T extends object>(target: T, served: Record<string, unknown>): T {
  return new Proxy(target, {
    get: (t, key) => {
      if (typeof key === "string" && key in served) return served[key];
      return hasKey(t, key) ? t[key] : undefined;
    },
  });
}

const plain: GwenPlugin = { name: "plain", setup() {} };

describe("duck-typed reads through a proxy that has no has trap", () => {
  it("isComponentDefinition accepts a proxy whose get trap serves a string name", () => {
    expect(isComponentDefinition(servedByGet({}, { name: "Served" }))).toBe(true);
    expect(isComponentDefinition(servedByGet({}, { name: 3 }))).toBe(false);
    expect(isComponentDefinition(null)).toBe(false);
  });

  it("a system handle reads _isIsolated and _pause from the proxy and calls them on it", () => {
    let paused = 0;
    let isolated = true;
    const plugin = servedByGet(plain, {
      _pause: () => {
        paused += 1;
      },
      _isIsolated: () => isolated,
    });
    const { handle } = createSystemHandle(plugin);

    expect(handle.isolated).toBe(true);
    expect(handle.active).toBe(false);
    handle.pause();
    expect(paused).toBe(1);
    isolated = false;
    expect(handle.isolated).toBe(false);
  });

  it("a plain plugin without the hooks is never isolated and pause does not throw", () => {
    const { handle } = createSystemHandle(plain);
    expect(handle.isolated).toBe(false);
    expect(handle.active).toBe(true);
    expect(() => handle.pause()).not.toThrow();
  });

  it("useSystem runs the _discover of a proxy that serves it through get", () => {
    let discovered = 0;
    const plugin = servedByGet(plain, {
      _discover: () => {
        discovered += 1;
      },
    });

    _withSceneContext(() => {
      useSystem(plugin);
    });

    expect(discovered).toBe(1);
  });

  it("a primitive plugin reads undefined for the hooks like a direct property read", () => {
    // The types reject a primitive plugin: the plain JavaScript callers hand one to the public functions.
    for (const primitive of [42, "text", true]) {
      const { handle } = createSystemHandleOf(primitive);
      expect(handle.isolated).toBe(false);
      expect(handle.active).toBe(true);
      expect(() => handle.pause()).not.toThrow();
    }

    const ctx = _withSceneContext(() => {
      useSystemOf(42);
    });
    expect(ctx.handles).toHaveLength(1);
    expect(ctx.systems).toHaveLength(1);
  });

  it("a null or undefined plugin throws a TypeError on the first hook read", () => {
    expect(() => createSystemHandleOf(null).handle.isolated).toThrow(TypeError);
    expect(() => _withSceneContext(() => void useSystemOf(undefined))).toThrow(TypeError);
  });
});

describe("a hot member is a direct read", () => {
  it("serves a get-only proxy over a function and throws the native message for undefined", () => {
    const record: SceneRecord = { engines: new Set() };
    const factory = new Proxy(() => 0, {
      get: (t, key) => (key === HOT_SCENE ? record : hasKey(t, key) ? t[key] : undefined),
    });
    expect(sceneRecordOf(factory)).toBe(record);
    expect(sceneRecordOf(() => 0)).toBeUndefined();

    const built = (): never => {
      throw new Error("not called");
    };
    const plugin = new Proxy(plain, {
      get: (t, key) => (key === HOT_FACTORY ? built : hasKey(t, key) ? t[key] : undefined),
    });
    expect(factoryOf(plugin)).toBe(built);
    expect(factoryOf(plain)).toBeUndefined();

    expect(() => _withSceneContext(() => void useSystemOf(undefined))).toThrow(
      "Cannot read properties of undefined (reading '_discover')",
    );
  });
});
