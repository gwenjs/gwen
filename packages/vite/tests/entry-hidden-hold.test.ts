/**
 * The generated entry calls `holdWhenHidden(engine, document)` behind `__GWEN_HIDDEN_HOLD__`,
 * right after the local plugins, with and without a scenes directory.
 */
import { describe, expect, it } from "vitest";
import { generateEntryModule } from "../src/entry-gen.js";
import { entryResolvedFixture } from "./entry-resolved-fixture.js";

const HOLD_LINE =
  '  if (typeof __GWEN_HIDDEN_HOLD__ === "undefined" || __GWEN_HIDDEN_HOLD__) holdWhenHidden(engine, document);';
const LOCAL_PLUGINS_LINE = "  for (const factory of _localPlugins) await engine.use(factory());";

function entryOf(hasScenesDir: boolean): string {
  return generateEntryModule(hasScenesDir, [], [], entryResolvedFixture);
}

/** The text of the import of `@gwenjs/core/bootstrap`. */
function bootstrapImport(code: string): string {
  return code.split("\n").find((l) => l.endsWith('from "@gwenjs/core/bootstrap";')) ?? "";
}

/** The line after the local-plugins line, and the number of times the hold line appears. */
function holdPlacement(code: string): { next: string; count: number } {
  const lines = code.split("\n");
  const at = lines.indexOf(LOCAL_PLUGINS_LINE);
  return { next: lines[at + 1] ?? "", count: lines.filter((l) => l === HOLD_LINE).length };
}

describe("the entry calls holdWhenHidden", () => {
  it("the entry without scenes imports holdWhenHidden and calls it once behind the flag", () => {
    const code = entryOf(false);
    expect({
      importLine: bootstrapImport(code),
      ...holdPlacement(code),
    }).toEqual({
      importLine: 'import { WasmBridgeImpl, holdWhenHidden } from "@gwenjs/core/bootstrap";',
      next: HOLD_LINE,
      count: 1,
    });
  });

  it("the entry with scenes imports holdWhenHidden and calls it once behind the flag", () => {
    const code = entryOf(true);
    expect({
      importLine: bootstrapImport(code),
      ...holdPlacement(code),
    }).toEqual({
      importLine:
        'import { WasmBridgeImpl, runScenePreload, registerSceneHandles, holdWhenHidden } from "@gwenjs/core/bootstrap";',
      next: HOLD_LINE,
      count: 1,
    });
  });
});
