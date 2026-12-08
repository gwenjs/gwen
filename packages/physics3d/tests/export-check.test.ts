/**
 * Wasm-mode setup reads the table through the core bridge entry. A table that lacks a
 * declared export fails with `CORE:WASM_EXPORT_MISSING`; the message names the absent
 * ones, in declaration order, and no other name. The fake `wasm:bridge` answers the table
 * from `engine()` only.
 */
import { afterEach, describe, expect, it } from "vitest";
import { createEntityId } from "@gwenjs/core";
import { engineContext } from "@gwenjs/core/internal";
import { GwenError } from "@gwenjs/schema";

import { Physics3DErrorCodes } from "../src/errors/codes";
import type { Physics3DWasmBridge } from "../src/plugin/bridge";
import { engineWithTable } from "./support/engine-bridge";
import { fullBridge } from "./support/full-bridge";
import { partialBridge } from "./support/partial-bridge";

const PREFIX = "Missing WASM exports: ";
const SUFFIX = ". Surface physics3d.";
const CORE_CODE = "CORE:WASM_EXPORT_MISSING";
const SLOT = 7;

afterEach(() => {
  engineContext.unset();
});

/** The error `run` raised, or `undefined` when it returned. */
function caught(run: () => void): unknown {
  try {
    run();
  } catch (err: unknown) {
    return err;
  }
  return undefined;
}

/** True when `name` is an own export of the typed full bridge. */
function isExportName(
  name: string,
  bridge: Physics3DWasmBridge,
): name is keyof Physics3DWasmBridge {
  return Object.prototype.hasOwnProperty.call(bridge, name);
}

/** A copy of the full bridge with `absent` removed. */
function bridgeMissing(absent: readonly (keyof Physics3DWasmBridge)[]): Physics3DWasmBridge {
  const record: Partial<Physics3DWasmBridge> = { ...fullBridge };
  for (const name of absent) delete record[name];
  return partialBridge(record);
}

/** Run setup on a fake engine whose table lacks `absent`. Release the engine after. */
function setupMissing(absent: readonly (keyof Physics3DWasmBridge)[]): unknown {
  const started = engineWithTable(bridgeMissing(absent));
  try {
    return caught(() => started.setup());
  } finally {
    started.release();
  }
}

/** Assert `err` carries `code`, then return the text of its message. */
function messageOf(err: unknown, code: string): string {
  expect(err).toBeInstanceOf(GwenError);
  if (!(err instanceof GwenError)) return "";
  expect(err.code).toBe(code);
  return err.message;
}

/** Names parsed from `Missing WASM exports: a, b, c. Surface physics3d.` */
function listedExports(err: unknown): string[] {
  const message = messageOf(err, CORE_CODE);
  const start = message.indexOf(PREFIX);
  expect(start).toBeGreaterThanOrEqual(0);
  const tail = message.slice(start + PREFIX.length);
  const end = tail.indexOf(SUFFIX);
  expect(end).toBeGreaterThanOrEqual(0);
  const body = tail.slice(0, end);
  return body === "" ? [] : body.split(", ");
}

describe("wasm export check", () => {
  it("each of the 70 exports other than physics3d_add_body is refused alone with CORE:WASM_EXPORT_MISSING", () => {
    const names = Object.keys(fullBridge);
    expect(names).toHaveLength(71);
    const refused: string[] = [];
    for (const name of names) {
      if (name === "physics3d_add_body") continue;
      if (!isExportName(name, fullBridge)) throw new Error(`unknown export ${name}`);
      refused.push(name);
      expect(listedExports(setupMissing([name]))).toEqual([name]);
    }
    expect(refused).toHaveLength(70);
    expect(refused).toContain("physics3d_init");
  });

  it("three absent exports are listed in declaration order with the core code", () => {
    const err = setupMissing(["physics3d_step", "physics3d_set_quality", "physics3d_remove_body"]);
    expect(listedExports(err)).toEqual([
      "physics3d_step",
      "physics3d_set_quality",
      "physics3d_remove_body",
    ]);
  });

  it("a full table starts through engine() only", () => {
    expect(Object.keys(fullBridge)).not.toContain("getPhysicsBridge");
    const added: number[] = [];
    const started = engineWithTable(
      partialBridge({
        ...fullBridge,
        physics3d_add_body: (slot) => {
          added.push(slot);
          return true;
        },
      }),
    );
    try {
      const err = caught(() => started.setup().createBody(createEntityId(SLOT, 0), {}));
      expect(err).toBeUndefined();
      expect(added).toEqual([SLOT]);
    } finally {
      started.release();
    }
  });

  it("no physics3d_add_body starts local mode with no error", () => {
    const wasmCalls: string[] = [];
    const table: Partial<Physics3DWasmBridge> = {
      ...fullBridge,
      physics3d_set_body_state: () => {
        wasmCalls.push("physics3d_set_body_state");
        return true;
      },
      physics3d_get_body_state: () => {
        wasmCalls.push("physics3d_get_body_state");
        return new Float32Array();
      },
    };
    delete table.physics3d_add_body;
    const started = engineWithTable(partialBridge(table));
    try {
      const id = createEntityId(SLOT, 0);
      let position: { x: number; y: number; z: number } | undefined;
      const err = caught(() => {
        const api = started.setup();
        api.createBody(id, { kind: "static", initialPosition: { x: 1, y: 2, z: 3 } });
        position = api.getBodyState(id)?.position;
      });
      expect(err).toBeUndefined();
      expect(position).toEqual({ x: 1, y: 2, z: 3 });
      expect(wasmCalls).toEqual([]);
    } finally {
      started.release();
    }
  });

  it("no add_body and no init keeps the mismatch code and message", () => {
    const err = setupMissing(["physics3d_add_body", "physics3d_init"]);
    expect(messageOf(err, Physics3DErrorCodes.WASM_VARIANT_MISMATCH)).toContain(
      "physics3d_init() is not available in the current WASM exports.",
    );
  });
});
