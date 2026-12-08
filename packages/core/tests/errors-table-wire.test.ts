import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GwenContextErrorCodes } from "@gwenjs/kit";
import { GWEN_INTROSPECTION_ERROR_CODES } from "@gwenjs/schema";
import { describe, expect, it } from "vitest";
import * as generated from "../src/errors.generated.js";
import { ActorErrorCodes, CoreErrorCodes } from "../src/index.js";

const ENGINE_ERRORS = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../src/engine/engine-errors.ts",
);

// Pinned copy of the pairs before the wire, sorted by key: key order is not compared.
const PINNED_CORE: readonly (readonly [string, string])[] = [
  ["ACTOR_POOL_EXHAUSTED", "CORE:ACTOR_POOL_EXHAUSTED"],
  ["ADVANCE_REENTRANT", "CORE:ADVANCE_REENTRANT"],
  ["ARCHETYPE_LIMIT_REACHED", "CORE:ARCHETYPE_LIMIT_REACHED"],
  ["BUFFER_LENGTH_MISMATCH", "CORE:BUFFER_LENGTH_MISMATCH"],
  ["COMPONENT_LAYOUT_INVALID", "CORE:COMPONENT_LAYOUT_INVALID"],
  ["COMPONENT_LOOKUP_STALE", "CORE:COMPONENT_LOOKUP_STALE"],
  ["COMPONENT_TYPE_IN_USE", "CORE:COMPONENT_TYPE_IN_USE"],
  ["COMPONENT_TYPE_LIMIT_REACHED", "CORE:COMPONENT_TYPE_LIMIT_REACHED"],
  ["COMPONENT_WRITE_REJECTED", "CORE:COMPONENT_WRITE_REJECTED"],
  ["DEFINITION_INCOMPLETE", "CORE:DEFINITION_INCOMPLETE"],
  ["ENGINE_DISPOSED", "CORE:ENGINE_DISPOSED"],
  ["ENGINE_LOCAL_REENTRANT", "CORE:ENGINE_LOCAL_REENTRANT"],
  ["ENTITY_LIMIT_REACHED", "CORE:ENTITY_LIMIT_REACHED"],
  ["ENTITY_NOT_ALIVE", "CORE:ENTITY_NOT_ALIVE"],
  ["ERROR_HANDLER_FAILED", "CORE:ERROR_HANDLER_FAILED"],
  ["FRAME_LOOP_ERROR", "CORE:FRAME_LOOP_ERROR"],
  ["HOOK_NAME_INVALID", "CORE:HOOK_NAME_INVALID"],
  ["INTROSPECTION_PAGE_INVALID", "CORE:INTROSPECTION_PAGE_INVALID"],
  ["INVALID_CHUNK_SIZE", "CORE:INVALID_CHUNK_SIZE"],
  ["INVALID_COMPONENT_SCHEMA", "CORE:INVALID_COMPONENT_SCHEMA"],
  ["INVALID_COMPONENT_TYPE", "CORE:INVALID_COMPONENT_TYPE"],
  ["INVALID_CONFIG", "CORE:INVALID_CONFIG"],
  ["INVALID_ENGINE", "CORE:INVALID_ENGINE"],
  ["INVALID_ENTITY_ID", "CORE:INVALID_ENTITY_ID"],
  ["INVALID_MAX_ENTITIES", "CORE:INVALID_MAX_ENTITIES"],
  ["INVALID_PARENT", "CORE:INVALID_PARENT"],
  ["INVALID_SCENE_ROUTE", "CORE:INVALID_SCENE_ROUTE"],
  ["INVALID_SHARED_BUFFER", "CORE:INVALID_SHARED_BUFFER"],
  ["INVALID_STATE_TRANSITION", "CORE:INVALID_STATE_TRANSITION"],
  ["LAYOUT_DISPOSE_FAILED", "CORE:LAYOUT_DISPOSE_FAILED"],
  ["LAYOUT_HANDLE_NOT_SPAWNED", "CORE:LAYOUT_HANDLE_NOT_SPAWNED"],
  ["LAYOUT_LOAD_FAILED", "CORE:LAYOUT_LOAD_FAILED"],
  ["MEMORY_VIEW_DETACHED", "CORE:MEMORY_VIEW_DETACHED"],
  ["MEMORY_VIEW_INVALID", "CORE:MEMORY_VIEW_INVALID"],
  ["OUTSIDE_CLEANUP_CONTEXT", "CORE:OUTSIDE_CLEANUP_CONTEXT"],
  ["OUTSIDE_ENGINE_CONTEXT", "CORE:OUTSIDE_ENGINE_CONTEXT"],
  ["PLUGIN_DEPENDENCY_MISSING", "CORE:PLUGIN_DEPENDENCY_MISSING"],
  ["PLUGIN_EXTENSION_API_MISMATCH", "CORE:PLUGIN_EXTENSION_API_MISMATCH"],
  ["PLUGIN_INVALID_SHAPE", "CORE:PLUGIN_INVALID_SHAPE"],
  ["PLUGIN_IN_USE", "CORE:PLUGIN_IN_USE"],
  ["PLUGIN_NOT_FOUND", "CORE:PLUGIN_NOT_FOUND"],
  ["PLUGIN_OPTIONS_INVALID", "CORE:PLUGIN_OPTIONS_INVALID"],
  ["PLUGIN_PROVIDE_DUPLICATE", "CORE:PLUGIN_PROVIDE_DUPLICATE"],
  ["PLUGIN_PROVIDE_MISSING", "CORE:PLUGIN_PROVIDE_MISSING"],
  ["PLUGIN_PROVIDE_UNDECLARED", "CORE:PLUGIN_PROVIDE_UNDECLARED"],
  ["PLUGIN_RUNTIME_ERROR", "CORE:PLUGIN_RUNTIME_ERROR"],
  ["PLUGIN_SETUP_ERROR", "CORE:PLUGIN_SETUP_ERROR"],
  ["QUERY_CAPACITY_EXCEEDED", "CORE:QUERY_CAPACITY_EXCEEDED"],
  ["QUERY_INVALID", "CORE:QUERY_INVALID"],
  ["QUERY_PER_ENTITY_PATH", "CORE:QUERY_PER_ENTITY_PATH"],
  ["SCENE_PRELOAD_FAILED", "CORE:SCENE_PRELOAD_FAILED"],
  ["SHARED_BUFFER_ALLOC_FAILED", "CORE:SHARED_BUFFER_ALLOC_FAILED"],
  ["SHARED_MEMORY_EXHAUSTED", "CORE:SHARED_MEMORY_EXHAUSTED"],
  ["SHARED_MEMORY_INVALID_SIZE", "CORE:SHARED_MEMORY_INVALID_SIZE"],
  ["SHARED_MEMORY_SENTINEL_OVERWRITE", "CORE:SHARED_MEMORY_SENTINEL_OVERWRITE"],
  ["STORAGE_INCONSISTENT", "CORE:STORAGE_INCONSISTENT"],
  ["TRANSFORM_REF_INVALID", "CORE:TRANSFORM_REF_INVALID"],
  ["TWEEN_POOL_EXHAUSTED", "CORE:TWEEN_POOL_EXHAUSTED"],
  ["UNCAUGHT_ERROR", "CORE:UNCAUGHT_ERROR"],
  ["UNHANDLED_REJECTION", "CORE:UNHANDLED_REJECTION"],
  ["WASM_ABI_MISMATCH", "CORE:WASM_ABI_MISMATCH"],
  ["WASM_CAPACITY_EXHAUSTED", "CORE:WASM_CAPACITY_EXHAUSTED"],
  ["WASM_CHANNEL_NOT_FOUND", "CORE:WASM_CHANNEL_NOT_FOUND"],
  ["WASM_GLUE_MISMATCH", "CORE:WASM_GLUE_MISMATCH"],
  ["WASM_LOAD_ERROR", "CORE:WASM_LOAD_ERROR"],
  ["WASM_MODULE_ABI_MISMATCH", "CORE:WASM_MODULE_ABI_MISMATCH"],
  ["WASM_MODULE_NOT_FOUND", "CORE:WASM_MODULE_NOT_FOUND"],
  ["WASM_MODULE_NO_MEMORY", "CORE:WASM_MODULE_NO_MEMORY"],
  ["WASM_MODULE_REGION_INVALID", "CORE:WASM_MODULE_REGION_INVALID"],
  ["WASM_MODULE_REGION_TOO_SMALL", "CORE:WASM_MODULE_REGION_TOO_SMALL"],
  ["WASM_NOT_INITIALIZED", "CORE:WASM_NOT_INITIALIZED"],
  ["WASM_PANIC", "CORE:WASM_PANIC"],
  ["WASM_REGION_NOT_FOUND", "CORE:WASM_REGION_NOT_FOUND"],
  ["WASM_TIMEOUT", "CORE:WASM_TIMEOUT"],
  ["WASM_VARIANT_MISMATCH", "CORE:WASM_VARIANT_MISMATCH"],
];

const PINNED_ACTOR: readonly (readonly [string, string])[] = [
  ["CIRCULAR_OWNERSHIP", "CORE:ACTOR_CIRCULAR_OWNERSHIP"],
  ["NO_LIVE_INSTANCE", "CORE:ACTOR_NO_LIVE_INSTANCE"],
  ["PLUGIN_NOT_READY", "CORE:ACTOR_PLUGIN_NOT_READY"],
  ["SPAWN_PENDING", "CORE:ACTOR_SPAWN_PENDING"],
];

function sorted(codes: Readonly<Record<string, string>>): [string, string][] {
  return Object.entries(codes).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

describe("core error codes wired to errors.generated.ts", () => {
  it("public entry exports the generated CoreErrorCodes and ActorErrorCodes", () => {
    expect(CoreErrorCodes).toBe(generated.CoreErrorCodes);
    expect(ActorErrorCodes).toBe(generated.ActorErrorCodes);
  });

  it("CoreErrorCodes and ActorErrorCodes keep the 75 and 4 pinned pairs", () => {
    expect(CoreErrorCodes).toBe(generated.CoreErrorCodes);
    expect(ActorErrorCodes).toBe(generated.ActorErrorCodes);
    expect(PINNED_CORE).toHaveLength(75);
    expect(PINNED_ACTOR).toHaveLength(4);
    expect(sorted(CoreErrorCodes)).toEqual(PINNED_CORE);
    expect(sorted(ActorErrorCodes)).toEqual(PINNED_ACTOR);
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
