/**
 * Wasm-mode setup refuses a bridge that lacks any `Physics3DWasmBridge` export.
 * The message names the absent ones, in interface order, and no other name.
 */
import { afterEach, describe, expect, it } from "vitest";
import { engineContext } from "@gwenjs/core/internal";
import { GwenError } from "@gwenjs/schema";

import type { Physics3DAPI } from "../src/index";
import { Physics3DPlugin } from "../src/index";
import { Physics3DErrorCodes } from "../src/errors/codes";
import type { Physics3DBridgeRuntime, Physics3DWasmBridge } from "../src/plugin/bridge";
import { fakeEngine } from "./support/fake-engine";
import { fullBridge } from "./support/full-bridge";
import { partialBridge } from "./support/partial-bridge";

const PREFIX = "Missing WASM exports: ";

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

/**
 * Names parsed from the sentence `Missing WASM exports: a, b, c.`
 * GwenError renders that sentence after `[GWEN] `.
 */
function listedExports(err: unknown): string[] {
  expect(err).toBeInstanceOf(GwenError);
  if (!(err instanceof GwenError)) return [];
  expect(err.code).toBe(Physics3DErrorCodes.WASM_VARIANT_MISMATCH);
  const start = err.message.indexOf(PREFIX);
  expect(start).toBeGreaterThanOrEqual(0);
  const tail = err.message.slice(start + PREFIX.length);
  const end = tail.indexOf(".");
  expect(end).toBeGreaterThanOrEqual(0);
  const body = tail.slice(0, end);
  return body === "" ? [] : body.split(", ");
}

/** True when `value` is the physics3d service setup provides. */
function isPhysicsApi(value: unknown): value is Physics3DAPI {
  return typeof value === "object" && value !== null && "createBody" in value;
}

/** One plugin on a fake engine whose physics bridge is `bridge`. */
function start(bridge: Physics3DWasmBridge): { setup: () => Physics3DAPI } {
  const memory = new WebAssembly.Memory({ initial: 1 });
  const runtime: Physics3DBridgeRuntime = {
    variant: "physics3d",
    getPhysicsBridge: () => bridge,
    getLinearMemory: () => memory,
    allocSharedBuffer: () => 0,
    freeSharedBuffer: () => {},
    getEntityGeneration: () => 0,
  };
  const services = new Map<string, unknown>();
  const engine = fakeEngine({
    provide(name: string, value: unknown) {
      services.set(name, value);
    },
    tryInject: (name: string) => (name === "wasm:bridge" ? runtime : undefined),
    hooks: {
      hook: () => () => undefined,
      callHook: () => undefined,
    },
    isAlive: () => true,
    disposables: { add() {} },
  });
  engineContext.set(engine, true);
  const plugin = Physics3DPlugin();
  return {
    setup: () => {
      plugin.setup(engine);
      const api = services.get("physics3d");
      if (!isPhysicsApi(api)) throw new Error("physics3d service missing");
      return api;
    },
  };
}

describe("wasm export check", () => {
  it("setup refuses a bridge missing physics3d_add_force and lists only that name", () => {
    const err = caught(() => start(bridgeMissing(["physics3d_add_force"])).setup());
    expect(listedExports(err)).toEqual(["physics3d_add_force"]);
  });

  it("the message lists the three absent exports in declaration order", () => {
    const err = caught(() =>
      start(
        bridgeMissing(["physics3d_step", "physics3d_set_quality", "physics3d_remove_body"]),
      ).setup(),
    );
    expect(listedExports(err)).toEqual([
      "physics3d_step",
      "physics3d_set_quality",
      "physics3d_remove_body",
    ]);
  });

  it("every one of the 70 exports is refused alone, and a full bridge starts", () => {
    const names = Object.keys(fullBridge);
    expect(names).toHaveLength(71);
    const refused: string[] = [];
    for (const name of names) {
      if (name === "physics3d_add_body") continue;
      if (!isExportName(name, fullBridge)) throw new Error(`unknown export ${name}`);
      refused.push(name);
      const err = caught(() => start(bridgeMissing([name])).setup());
      expect(listedExports(err)).toEqual([name]);
    }
    expect(refused).toHaveLength(70);

    const api = start(partialBridge({ ...fullBridge })).setup();
    expect(typeof api.createBody).toBe("function");
  });
});
