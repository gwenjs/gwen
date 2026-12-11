import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { GwenKit, PluginDeclaration } from "@gwenjs/schema";
import { ScreenResizeObserverError } from "../../src/screen-errors.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (relative: string): string => readFileSync(path.resolve(here, relative), "utf8");

function isKit(value: object): value is GwenKit {
  return "options" in value;
}

function recordingKit(declared: PluginDeclaration[]): GwenKit {
  const target = {
    options: {},
    addPlugin(declaration: PluginDeclaration): void {
      declared.push(declaration);
    },
  };
  const proxy = new Proxy(target, {
    get(self, key) {
      if (typeof key !== "string") return undefined;
      if (key in self) return Reflect.get(self, key);
      return () => undefined;
    },
  });
  if (!isKit(proxy)) throw new Error("recording kit is missing options");
  return proxy;
}

/** `codes[name == code][lang].fix` of the error table, `undefined` when a step is missing. */
function fixOf(table: unknown, code: string, lang: "en" | "fr"): string | undefined {
  const codes: unknown = Reflect.get(Object(table), "codes");
  if (!Array.isArray(codes)) return undefined;
  const entry: unknown = codes.find((item: unknown) => Reflect.get(Object(item), "name") === code);
  const fix: unknown = Reflect.get(Object(Reflect.get(Object(entry), lang)), "fix");
  return typeof fix === "string" ? fix : undefined;
}

/** The config key `screen.sizeProvider`, written as a path or as an object literal. */
const OLD_KEY = /screen\.sizeProvider|screen:\s*\{\s*sizeProvider/;

describe("the screen size is no longer a config key", () => {
  it("gwen:screen has no optionsFrom", async () => {
    const loaded = await import("@gwenjs/renderer-core/module");
    const declared: PluginDeclaration[] = [];
    await loaded.default.setup({}, recordingKit(declared));
    const screen = declared.find((entry) => entry.name === "gwen:screen");
    expect(screen).toBeDefined();
    expect(screen !== undefined && "optionsFrom" in screen).toBe(false);
  });

  it("fix text names screenSizeProvider only", () => {
    const table: unknown = JSON.parse(read("../../errors.table.json"));
    const code = "SCREEN_RESIZE_OBSERVER_NOT_AVAILABLE";
    for (const lang of ["en", "fr"] as const) {
      expect(fixOf(table, code, lang)).toContain("screenSizeProvider");
      expect(fixOf(table, code, lang)).not.toMatch(OLD_KEY);
    }

    for (const file of [
      "../../src/screen-plugin.ts",
      "../../src/screen-errors.ts",
      "../../src/screen-size-providers.ts",
      "../../src/errors.generated.ts",
    ]) {
      expect(read(file), file).not.toMatch(OLD_KEY);
    }
    if (__GWEN_DEV__) {
      const error = new ScreenResizeObserverError();
      expect(`${error.message} ${error.hint ?? ""}`).not.toMatch(OLD_KEY);
    }
  });
});
