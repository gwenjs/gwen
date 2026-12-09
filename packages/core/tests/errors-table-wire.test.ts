import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GwenContextErrorCodes } from "@gwenjs/kit";
import { GWEN_INTROSPECTION_ERROR_CODES } from "@gwenjs/schema";
import { describe, expect, it } from "vitest";
import * as generated from "../src/errors.generated.js";
import { ActorErrorCodes, CoreErrorCodes } from "../src/index.js";

const TABLE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../errors.table.json");
const ENGINE_ERRORS = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../src/engine/engine-errors.ts",
);

function tableCodes(): string[] {
  const raw: unknown = JSON.parse(readFileSync(TABLE, "utf8"));
  const codes: unknown = typeof raw === "object" && raw !== null ? Reflect.get(raw, "codes") : [];
  if (!Array.isArray(codes)) return [];
  return codes.flatMap((item: unknown) => {
    const name = typeof item === "object" && item !== null ? Reflect.get(item, "name") : undefined;
    return typeof name === "string" ? [`CORE:${name}`] : [];
  });
}

describe("core error codes wired to errors.generated.ts", () => {
  it("public entry exports the generated CoreErrorCodes and ActorErrorCodes", () => {
    expect(CoreErrorCodes).toBe(generated.CoreErrorCodes);
    expect(ActorErrorCodes).toBe(generated.ActorErrorCodes);
  });

  it("every value of CoreErrorCodes and ActorErrorCodes is a code of errors.table.json", () => {
    const table = tableCodes();
    expect(table.length).toBeGreaterThan(0);
    for (const value of [...Object.values(CoreErrorCodes), ...Object.values(ActorErrorCodes)]) {
      expect(table).toContain(value);
    }
    for (const [key, value] of Object.entries(CoreErrorCodes)) expect(value).toBe(`CORE:${key}`);
    for (const [key, value] of Object.entries(ActorErrorCodes)) {
      expect(value).toBe(`CORE:ACTOR_${key}`);
    }
  });

  it("GwenContextErrorCodes and GWEN_INTROSPECTION_ERROR_CODES hold codes of errors.table.json", () => {
    const table = tableCodes();
    expect(Object.values(GwenContextErrorCodes).sort()).toEqual(
      table.filter((code) => code.startsWith("CORE:OUTSIDE_")).sort(),
    );
    for (const value of Object.values(GWEN_INTROSPECTION_ERROR_CODES)) {
      expect(table).toContain(value);
    }
  });

  it("the kit and schema values still equal kit and schema constants", () => {
    expect(CoreErrorCodes).toBe(generated.CoreErrorCodes);
    expect(CoreErrorCodes.OUTSIDE_CLEANUP_CONTEXT).toBe(
      GwenContextErrorCodes.OUTSIDE_CLEANUP_CONTEXT,
    );
    expect(CoreErrorCodes.OUTSIDE_ENGINE_CONTEXT).toBe(
      GwenContextErrorCodes.OUTSIDE_ENGINE_CONTEXT,
    );
    expect(CoreErrorCodes.INTROSPECTION_PAGE_INVALID).toBe(
      GWEN_INTROSPECTION_ERROR_CODES.PAGE_INVALID,
    );
  });

  it("engine-errors.ts takes its codes and CoreWasmErrorCode from the generated file", () => {
    const text = readFileSync(ENGINE_ERRORS, "utf8");
    const imports = /import \{([^}]*)\} from "\.\.\/errors\.generated(?:\.js)?";/.exec(text);
    const names = (imports?.[1] ?? "")
      .split(",")
      .map((name) => name.trim())
      .filter((name) => name !== "")
      .sort();

    expect(names).toEqual(["ActorErrorCodes", "CoreErrorCodes", "ENGINE_CODES"]);
    expect(text).toContain("export type CoreWasmErrorCode = (typeof ENGINE_CODES)[number];");
    expect(text).not.toContain('"CORE:');
    expect(text).not.toContain("CORE_WASM_ERROR_CODE_LIST");
  });
});
