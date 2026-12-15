import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

import { wasmArtifactPath } from "@gwenjs/core/testing";
import { Physics2DErrorCodes } from "@gwenjs/physics2d";
import { describe, expect, it } from "vitest";
import { lockFallible } from "../support/lock";

const THROWS = "throw takeObject(";
const GLUE_RUNTIME = new Set(["Engine", "JsEntityId", "default", "initSync"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function throws(fn: Function): boolean {
  return Function.prototype.toString.call(fn).includes(THROWS);
}

/** The constructor text of a class source, or "" when the class has none. */
function constructorSource(source: string): string {
  const head = /(?<![\w.])constructor\s*\([^)]*\)\s*\{/.exec(source);
  if (head === null) return "";
  let depth = 0;
  for (let index = head.index + head[0].length - 1; index < source.length; index += 1) {
    if (source[index] === "{") depth += 1;
    else if (source[index] === "}") depth -= 1;
    if (depth === 0) return source.slice(head.index, index + 1);
  }
  return "";
}

/** Members of a glue class whose body holds `throw takeObject(`, named as the dts names them. */
function throwingMembers(cls: Function, owner: string): string[] {
  const out: string[] = [];
  if (constructorSource(Function.prototype.toString.call(cls)).includes(THROWS)) {
    out.push(`${owner}.constructor`);
  }
  const proto: unknown = cls.prototype;
  if (!isRecord(proto)) return out;
  for (const name of Object.getOwnPropertyNames(proto)) {
    if (name === "constructor") continue;
    const desc = Object.getOwnPropertyDescriptor(proto, name);
    const fn: unknown = desc?.get ?? desc?.value;
    if (typeof fn === "function" && throws(fn)) out.push(`${owner}.${name}`);
  }
  return out;
}

/** Every `Class.member` and module function of the glue whose body holds `throw takeObject(`. */
function glueThrowingNames(glue: Physics2dGlue): string[] {
  const Engine: unknown = glue.Engine;
  const JsEntityId: unknown = "JsEntityId" in glue ? glue.JsEntityId : undefined;
  if (typeof Engine !== "function") throw new TypeError("the glue has no Engine");
  return [
    ...throwingMembers(Engine, "Engine"),
    ...(typeof JsEntityId === "function" ? throwingMembers(JsEntityId, "JsEntityId") : []),
    ...Object.entries(glue)
      .filter(
        ([name, member]) =>
          !GLUE_RUNTIME.has(name) && typeof member === "function" && throws(member),
      )
      .map(([name]) => name),
  ].sort();
}

type WasmCtor = new (...args: never[]) => unknown;

type Physics2dGlue = {
  Engine: WasmCtor;
  initSync: (input: { module: Uint8Array }) => unknown;
};

type Physics2dEngine = {
  free: () => void;
  physics_init: (gravX: number, gravY: number, maxEntities: number) => void;
  physics_point_query: (x: number, y: number, membership: number, filter: number) => Uint32Array;
  physics_query_radius: (
    x: number,
    y: number,
    radius: number,
    membership: number,
    filter: number,
  ) => Uint32Array;
  physics_query_rect: (
    x: number,
    y: number,
    hw: number,
    hh: number,
    membership: number,
    filter: number,
  ) => Uint32Array;
  physics_step: (delta: number) => void;
};

async function loadPhysics2dGlue(): Promise<Physics2dGlue> {
  const jsPath = wasmArtifactPath("physics2d", "gwen_core.js");
  const loaded: unknown = await import(pathToFileURL(jsPath).href);
  if (!isPhysics2dGlue(loaded)) {
    throw new Error("physics2d glue is missing Engine");
  }
  return loaded;
}

function isPhysics2dGlue(value: unknown): value is Physics2dGlue {
  if (typeof value !== "object" || value === null) return false;
  return (
    "Engine" in value &&
    typeof value.Engine === "function" &&
    "initSync" in value &&
    typeof value.initSync === "function"
  );
}

function physics2dWasmBytes(): Uint8Array<ArrayBuffer> {
  const wasmPath = wasmArtifactPath("physics2d", "gwen_core_bg.wasm");
  const file = readFileSync(wasmPath);
  const bytes = new Uint8Array(file.byteLength);
  bytes.set(file);
  return bytes;
}

function openPhysics2dEngine(glue: Physics2dGlue, maxEntities: number): Physics2dEngine {
  const ctor: unknown = glue.Engine;
  if (!isPhysics2dEngineCtor(ctor)) {
    throw new Error("physics2d glue Engine cannot build a query engine");
  }
  return new ctor(maxEntities);
}

function isPhysics2dEngineCtor(
  value: unknown,
): value is new (maxEntities: number) => Physics2dEngine {
  if (typeof value !== "function") return false;
  const proto: unknown = value.prototype;
  if (typeof proto !== "object" || proto === null) return false;
  return (
    "free" in proto &&
    typeof proto.free === "function" &&
    "physics_init" in proto &&
    typeof proto.physics_init === "function" &&
    "physics_point_query" in proto &&
    typeof proto.physics_point_query === "function" &&
    "physics_query_radius" in proto &&
    typeof proto.physics_query_radius === "function" &&
    "physics_query_rect" in proto &&
    typeof proto.physics_query_rect === "function" &&
    "physics_step" in proto &&
    typeof proto.physics_step === "function"
  );
}

describe("physics2d export inventory", () => {
  it("the physics2d glue members that throw equal the physics2d lock fallible list", async () => {
    expect(errorCode("INVALID_QUERY")).toBe("PHYSICS2D:INVALID_QUERY");
    expect(errorCode("INVALID_STEP_DELTA")).toBe("PHYSICS2D:INVALID_STEP_DELTA");

    const glue = await loadPhysics2dGlue();
    expect(glueThrowingNames(glue)).toEqual([...lockFallible()].sort());
  });

  it("has no known-panic row", async () => {
    expect(errorCode("INVALID_QUERY")).toBe("PHYSICS2D:INVALID_QUERY");
    expect(errorCode("INVALID_STEP_DELTA")).toBe("PHYSICS2D:INVALID_STEP_DELTA");

    const glue = await loadPhysics2dGlue();
    glue.initSync({ module: physics2dWasmBytes() });
    const engine = openPhysics2dEngine(glue, 32);
    try {
      engine.physics_init(0, -9.81, 32);
      expect(thrownWasmCode(() => engine.physics_point_query(Number.NaN, 0, 0, 0))).toBe(
        "PHYSICS2D:INVALID_QUERY",
      );
      expect(thrownWasmCode(() => engine.physics_query_radius(Number.NaN, 0, 1, 0, 0))).toBe(
        "PHYSICS2D:INVALID_QUERY",
      );
      expect(thrownWasmCode(() => engine.physics_query_rect(Number.NaN, 0, 1, 1, 0, 0))).toBe(
        "PHYSICS2D:INVALID_QUERY",
      );
      expect(thrownWasmCode(() => engine.physics_step(Number.NaN))).toBe(
        "PHYSICS2D:INVALID_STEP_DELTA",
      );
    } finally {
      engine.free();
    }
  });
});

function errorCode(key: string): unknown {
  if (!Object.hasOwn(Physics2DErrorCodes, key)) return undefined;
  return Object.entries(Physics2DErrorCodes).find(([name]) => name === key)?.[1];
}

function thrownWasmCode(run: () => unknown): unknown {
  try {
    run();
  } catch (err: unknown) {
    if (typeof err !== "object" || err === null) return undefined;
    return "code" in err ? err.code : undefined;
  }
  return undefined;
}
