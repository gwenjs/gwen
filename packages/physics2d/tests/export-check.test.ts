import { describe, expect, it } from "vitest";
import { createEntityId } from "@gwenjs/schema";
import { GwenError } from "@gwenjs/schema";

import { PHYSICS2D_DEFAULTS } from "../src/config";
import type { Physics2DWasmBridge } from "../src/plugin/wasm-surface";
import { engineWithTable } from "./support/engine-bridge";
import { fullBridge } from "./support/full-bridge";

const PREFIX = "Missing WASM exports: ";
const SUFFIX = ". Surface physics2d.";
const CORE_CODE = "CORE:WASM_EXPORT_MISSING";

/** The error `run` raised, or `undefined` when it returned. */
function caught(run: () => void): unknown {
  try {
    run();
  } catch (err: unknown) {
    return err;
  }
  return undefined;
}

/** A copy of the full bridge with `absent` removed. */
function tableMissing(absent: readonly string[]): Partial<Physics2DWasmBridge> {
  const record: Partial<Physics2DWasmBridge> = { ...fullBridge };
  for (const name of absent) Reflect.deleteProperty(record, name);
  return record;
}

/** Run setup on a fake engine whose table lacks `absent`. Release the engine after. */
function setupMissing(absent: readonly string[]): unknown {
  const started = engineWithTable(tableMissing(absent));
  try {
    return caught(() => started.setup());
  } finally {
    started.release();
  }
}

/** Names parsed from `Missing WASM exports: a, b, c. Surface physics2d.` */
function listedExports(err: unknown): string[] {
  expect(err).toBeInstanceOf(GwenError);
  if (!(err instanceof GwenError)) return [];
  expect(err.code).toBe(CORE_CODE);
  const start = err.message.indexOf(PREFIX);
  expect(start).toBeGreaterThanOrEqual(0);
  const tail = err.message.slice(start + PREFIX.length);
  const end = tail.indexOf(SUFFIX);
  expect(end).toBeGreaterThanOrEqual(0);
  const body = tail.slice(0, end);
  return body === "" ? [] : body.split(", ");
}

describe("wasm export check", () => {
  it("each of the 38 exports is refused alone with CORE:WASM_EXPORT_MISSING", () => {
    const names = Object.keys(fullBridge);
    expect(names).toHaveLength(38);
    for (const name of names) {
      expect(listedExports(setupMissing([name])), name).toEqual([name]);
    }
  });

  it("setup lists two absent exports in declaration order", () => {
    const err = setupMissing(["physics_set_quality", "physics_step"]);
    expect(listedExports(err)).toEqual(["physics_step", "physics_set_quality"]);
  });

  it("setup does not call physics_init when an export is absent", () => {
    const inits: number[] = [];
    const record = tableMissing(["physics_set_quality"]);
    record.physics_init = (_gx, _gy, maxEntities) => {
      inits.push(maxEntities);
    };
    const started = engineWithTable(record);
    try {
      const err = caught(() => started.setup());
      expect(listedExports(err)).toEqual(["physics_set_quality"]);
      expect(inits).toEqual([]);
    } finally {
      started.release();
    }
  });

  it("setup starts on the full table of 38 exports", () => {
    const inits: number[] = [];
    const started = engineWithTable({
      ...fullBridge,
      physics_init: (_gx, _gy, maxEntities) => {
        inits.push(maxEntities);
      },
    });
    try {
      const err = caught(() => started.setup());
      expect(err).toBeUndefined();
      expect(inits).toEqual([PHYSICS2D_DEFAULTS.maxEntities]);
    } finally {
      started.release();
    }
  });

  it("a second setup after a refused setup starts and creates a body", () => {
    const added: number[] = [];
    const started = engineWithTable(tableMissing(["physics_add_rigid_body"]));
    try {
      expect(listedExports(caught(() => started.setup()))).toEqual(["physics_add_rigid_body"]);
      started.useTable({
        ...fullBridge,
        physics_add_rigid_body: (slot) => {
          added.push(slot);
          return 1;
        },
      });
      const err = caught(() => {
        started.setup().addRigidBody(createEntityId(7, 0), "dynamic", 0, 0);
      });
      expect(err).toBeUndefined();
      expect(added).toEqual([7]);
    } finally {
      started.release();
    }
  });
});
