import { afterEach, describe, expect, it } from "vitest";
import type { GwenEngine } from "@gwenjs/core";
import { createEngine } from "@gwenjs/core/node";
import { GwenError } from "@gwenjs/schema";
import { Physics2DErrorCodes } from "../src/errors";
import { Physics2DPlugin } from "../src/index.js";

const engines: GwenEngine[] = [];

afterEach(async () => {
  const pending = engines.splice(0);
  for (const engine of pending) await engine.stop();
});

async function open(variant: "light" | "physics2d" | "physics3d"): Promise<GwenEngine> {
  const engine = await createEngine({ variant, maxEntities: 8 });
  engines.push(engine);
  return engine;
}

async function usePlugin(engine: GwenEngine): Promise<unknown> {
  try {
    await engine.use(Physics2DPlugin());
    return undefined;
  } catch (error) {
    return error;
  }
}

describe("physics2d variant guard", () => {
  it("a physics3d engine refuses the physics2d plugin with PHYSICS2D:WASM_VARIANT_MISMATCH naming physics3d", async () => {
    const engine = await open("physics3d");
    const caught = await usePlugin(engine);
    expect(caught).toBeInstanceOf(GwenError);
    expect(caught).not.toBeInstanceOf(TypeError);
    if (!(caught instanceof GwenError)) return;
    expect(caught.code).toBe(Physics2DErrorCodes.WASM_VARIANT_MISMATCH);
    expect(caught.message).toContain('"physics3d"');
  });

  it("a light engine refuses the physics2d plugin with PHYSICS2D:WASM_VARIANT_MISMATCH naming light", async () => {
    const engine = await open("light");
    const caught = await usePlugin(engine);
    expect(caught).toBeInstanceOf(GwenError);
    expect(caught).not.toBeInstanceOf(TypeError);
    if (!(caught instanceof GwenError)) return;
    expect(caught.code).toBe(Physics2DErrorCodes.WASM_VARIANT_MISMATCH);
    expect(caught.message).toContain('"light"');
  });

  it("a physics3d engine refuses the physics2d plugin before any physics export is read", async () => {
    const engine = await open("physics3d");
    const bridge = engine.inject("wasm:bridge");
    const reads: string[] = [];
    const original = bridge.getPhysicsBridge.bind(bridge);
    Object.defineProperty(bridge, "getPhysicsBridge", {
      configurable: true,
      value: () => {
        reads.push("getPhysicsBridge");
        return original();
      },
    });
    const caught = await usePlugin(engine);
    expect(reads).toEqual([]);
    expect(caught).toBeInstanceOf(GwenError);
    if (!(caught instanceof GwenError)) return;
    expect(caught.code).toBe(Physics2DErrorCodes.WASM_VARIANT_MISMATCH);
  });
});
