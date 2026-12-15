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
      if (key === "options") return self.options;
      if (key === "addPlugin") return self.addPlugin;
      return () => undefined;
    },
  });
  if (!isKit(proxy)) throw new Error("recording kit is missing options");
  return proxy;
}

/** `codes[name == code][lang].fix` of the error table, `undefined` when a step is missing. */
function fixText(entry: unknown): string | undefined {
  if (typeof entry !== "object" || entry === null || !("fix" in entry)) return undefined;
  return typeof entry.fix === "string" ? entry.fix : undefined;
}

function fixOf(table: unknown, code: string, lang: "en" | "fr"): string | undefined {
  if (typeof table !== "object" || table === null || !("codes" in table)) return undefined;
  const codes: unknown = table.codes;
  if (!Array.isArray(codes)) return undefined;
  const row: unknown = codes.find(
    (item: unknown) =>
      typeof item === "object" && item !== null && "name" in item && item.name === code,
  );
  if (typeof row !== "object" || row === null) return undefined;
  if (lang === "en") return "en" in row ? fixText(row.en) : undefined;
  return "fr" in row ? fixText(row.fr) : undefined;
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
