import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

import { wasmArtifactPath } from "@gwenjs/core/testing";
import { Physics3DErrorCodes } from "@gwenjs/physics3d";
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
function glueThrowingNames(glue: object): string[] {
  const Engine: unknown = "Engine" in glue ? glue.Engine : undefined;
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

/**
 * `trimesh_builder` refuses each vertex above `1e9` (`check_collider_coordinate`,
 * `world.rs:529-531`). `decoded_mesh_is_valid` applies that cap on `load_bvh_collider`
 * (`world.rs:614-617`). parry3d-0.31.1 `query/point/point_composite_shape.rs:199-202`
 * returns a point when the projection is missing (`point_projection_on_a_large_mesh_does_not_panic`). Probe cases `mesh pose fixed 1e19 1m`,
 * `mesh pose fixed 1e19 cap`, `mesh pose fixed 1e30 1m`, `mesh pose fixed 1e30 cap`,
 * `mesh pose fixed max 1m`, `mesh pose fixed max cap`, `mesh pose kinematic 1e19 1m`
 * and `mesh pose kinematic 1e19 cap` (`physics3d_float_probe.rs`) use a pose up to
 * `f32::MAX` and do not panic. The query-point cap `MAX_WORLD_EXTENT` is a separate
 * input guard.
 */
describe("physics3d export inventory", () => {
  it("the physics3d glue members that throw equal the physics3d lock fallible list", async () => {
    expect(errorCode("INVALID_QUERY")).toBe("PHYSICS3D:INVALID_QUERY");
    expect(errorCode("INVALID_STEP_DELTA")).toBe("PHYSICS3D:INVALID_STEP_DELTA");

    const glue = await loadPhysics3dGlue();
    expect(glueThrowingNames(glue)).toEqual([...lockFallible()].sort());
  });

  it("has no known-panic row", async () => {
    expect(errorCode("INVALID_QUERY")).toBe("PHYSICS3D:INVALID_QUERY");
    expect(errorCode("INVALID_STEP_DELTA")).toBe("PHYSICS3D:INVALID_STEP_DELTA");

    const glue = await loadPhysics3dGlue();
    glue.initSync({ module: physics3dWasmBytes() });
    const engine = openPhysics3dEngine(glue, 32);
    try {
      engine.physics3d_init(0, -9.81, 0, 32);
      expect(
        thrownWasmCode(() => engine.physics3d_cast_ray(Number.NaN, 0, 0, 0, -1, 0, 10, 0, 0, true)),
      ).toBe("PHYSICS3D:INVALID_QUERY");
      expect(
        thrownWasmCode(() => engine.physics3d_project_point(Number.NaN, 0, 0, 0, 0, true)),
      ).toBe("PHYSICS3D:INVALID_QUERY");
      expect(thrownWasmCode(() => engine.physics3d_step(Number.NaN))).toBe(
        "PHYSICS3D:INVALID_STEP_DELTA",
      );
    } finally {
      engine.free();
    }
  });
});

function errorCode(key: string): unknown {
  if (!Object.hasOwn(Physics3DErrorCodes, key)) return undefined;
  const value: unknown = Object.getOwnPropertyDescriptor(Physics3DErrorCodes, key)?.value;
  return value;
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

interface Physics3dGlue {
  Engine: WasmCtor;
  initSync(opts: { module: Uint8Array }): unknown;
}

interface Physics3dEngine {
  free(): void;
  physics3d_init(gx: number, gy: number, gz: number, maxEntities: number): void;
  physics3d_cast_ray(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    maxDist: number,
    layers: number,
    mask: number,
    solid: boolean,
  ): Float32Array;
  physics3d_project_point(
    px: number,
    py: number,
    pz: number,
    layers: number,
    mask: number,
    solid: boolean,
  ): Float32Array;
  physics3d_step(delta: number): void;
}

async function loadPhysics3dGlue(): Promise<Physics3dGlue> {
  const jsPath = wasmArtifactPath("physics3d", "gwen_core.js");
  const loaded: unknown = await import(pathToFileURL(jsPath).href);
  if (!isPhysics3dGlue(loaded)) {
    throw new Error("physics3d glue is missing Engine");
  }
  return loaded;
}

function isPhysics3dGlue(value: unknown): value is Physics3dGlue {
  if (typeof value !== "object" || value === null) return false;
  return (
    "Engine" in value &&
    typeof value.Engine === "function" &&
    "initSync" in value &&
    typeof value.initSync === "function"
  );
}

function physics3dWasmBytes(): Uint8Array<ArrayBuffer> {
  const wasmPath = wasmArtifactPath("physics3d", "gwen_core_bg.wasm");
  const file = readFileSync(wasmPath);
  const bytes = new Uint8Array(file.byteLength);
  bytes.set(file);
  return bytes;
}

function openPhysics3dEngine(glue: Physics3dGlue, maxEntities: number): Physics3dEngine {
  const ctor: unknown = glue.Engine;
  if (!isPhysics3dEngineCtor(ctor)) {
    throw new Error("physics3d glue Engine cannot build a query engine");
  }
  return new ctor(maxEntities);
}

function isPhysics3dEngineCtor(
  value: unknown,
): value is new (maxEntities: number) => Physics3dEngine {
  if (typeof value !== "function") return false;
  const proto: unknown = value.prototype;
  if (typeof proto !== "object" || proto === null) return false;
  return (
    "free" in proto &&
    typeof proto.free === "function" &&
    "physics3d_init" in proto &&
    typeof proto.physics3d_init === "function" &&
    "physics3d_cast_ray" in proto &&
    typeof proto.physics3d_cast_ray === "function" &&
    "physics3d_project_point" in proto &&
    typeof proto.physics3d_project_point === "function" &&
    "physics3d_step" in proto &&
    typeof proto.physics3d_step === "function"
  );
}
