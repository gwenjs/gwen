/**
 * `kit.addVitePlugin` takes one Vite plugin: an object with a name. Every other value fails the
 * setup of its module.
 */

import { GwenError, type GwenKit } from "@gwenjs/schema";
import { defineGwenModule } from "@gwenjs/kit/module";
import { describe, expect, it } from "vitest";
import { GwenApp } from "../src/app.js";
import { resolveLoadedConfig as resolveConfig } from "../src/config.js";

/** A JS module may give any value: a method parameter lets this wider signature read the kit. */
interface LooseKit {
  addVitePlugin(value: unknown): void;
}

function add(kit: LooseKit, value: unknown): void {
  kit.addVitePlugin(value);
}

/** Runs one module that gives `value`. Returns what its setup collected and the error. */
async function give(value: unknown): Promise<{ plugins: unknown[]; caught: unknown }> {
  const mod = defineGwenModule({
    meta: { name: "m" },
    setup(_options, kit: GwenKit) {
      add(kit, value);
    },
  });
  const app = new GwenApp();
  const caught = await app.setupModules(resolveConfig({ modules: [mod] })).then(
    () => undefined,
    (error: unknown) => error,
  );
  return { plugins: app.vitePlugins, caught };
}

/** The `KIT:VITE_PLUGIN_INVALID` cause of the failed setup of module `m`. */
function refusalOf(caught: unknown): GwenError {
  expect(caught).toBeInstanceOf(GwenError);
  if (!(caught instanceof GwenError)) throw new Error("expected GwenError");
  expect(caught.code).toBe("APP:MODULE_SETUP_FAILED");
  expect(caught.message).toContain('Module "m"');
  if (!(caught.cause instanceof GwenError)) throw new Error("expected a GwenError cause");
  expect(caught.cause.code).toBe("KIT:VITE_PLUGIN_INVALID");
  return caught.cause;
}

const HINT = expect.stringContaining("kit.extendViteConfig");

describe("kit.addVitePlugin", () => {
  it("a bad name is refused", async () => {
    for (const value of [{ name: "" }, { name: 5 }]) {
      const { plugins, caught } = await give(value);
      const cause = refusalOf(caught);
      expect(cause.message).toContain("It received an object with no name.");
      expect(cause.hint).toEqual(__GWEN_DEV__ ? HINT : undefined);
      expect(plugins).toEqual([]);
    }
    const named = { name: "x" };
    expect(await give(named)).toEqual({ plugins: [named], caught: undefined });
  });

  it("a non-object is refused", async () => {
    const cases: ReadonlyArray<readonly [unknown, string]> = [
      [undefined, "undefined"],
      [null, "null"],
      ["x", "a string"],
      [() => ({ name: "x" }), "a function"],
      [true, "true"],
      [7, "a number"],
    ];
    for (const [value, received] of cases) {
      const { plugins, caught } = await give(value);
      expect(refusalOf(caught).message).toContain(`It received ${received}.`);
      expect(plugins).toEqual([]);
    }
  });
});
