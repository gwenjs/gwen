/**
 * `callPhysics3DExport` and `mapPhysics3DError` map what a physics3d export throws.
 * A `PHYSICS3D:` code and the core codes become `GwenWasmError`, a trap becomes
 * `GwenWasmPanicError`, anything else is returned as it was.
 */
import { describe, expect, it } from "vitest";
import { GwenWasmError, GwenWasmPanicError } from "#gwen/core";

import { buildLayerRegistry, normalizePhysics3DConfig } from "../src/config";
import { createPluginContext, type PluginContext } from "../src/plugin/plugin-context";
import { fakeEngine } from "./support/fake-engine";
import { partialBridge } from "./support/partial-bridge";
import { surfaceOf, wasmBridgeService } from "./support/wasm-bridge";
import { callPhysics3DExport, mapPhysics3DError } from "../src/plugin/wasm-errors";

/** An `Error` with the `code` property a wasm-bindgen `Result` throw carries. */
function codedError(code: string, message: string): Error {
  return Object.assign(new Error(message), { code });
}

function makeContext(): PluginContext {
  const cfg = normalizePhysics3DConfig({});
  const ctx = createPluginContext(cfg, buildLayerRegistry(cfg.layers), fakeEngine({}));
  ctx.bridgeRuntime = surfaceOf(wasmBridgeService(partialBridge({})));
  return ctx;
}

function caught(run: () => unknown): unknown {
  try {
    run();
  } catch (err: unknown) {
    return err;
  }
  return undefined;
}

function requireWasmError(err: unknown, code: string, exportName: string): GwenWasmError {
  expect(err).toBeInstanceOf(GwenWasmError);
  if (!(err instanceof GwenWasmError)) throw new Error("expected GwenWasmError");
  expect(err.code).toBe(code);
  expect(err.exportName).toBe(exportName);
  return err;
}

describe("callPhysics3DExport and mapPhysics3DError", () => {
  const ctx = makeContext();

  it("maps a PHYSICS3D code to GwenWasmError with the export name and the original as cause", () => {
    const original = codedError("PHYSICS3D:BODY_NOT_FOUND", "no body registered for slot 5");
    const err = caught(() =>
      callPhysics3DExport(ctx, "physics3d_remove_body", () => {
        throw original;
      }),
    );
    const wasmError = requireWasmError(err, "PHYSICS3D:BODY_NOT_FOUND", "physics3d_remove_body");
    expect(wasmError.cause).toBe(original);
    expect(wasmError.message.split("\n")[0]).toBe("[GWEN] no body registered for slot 5.");
  });

  it("a Rust text ending in ? or ! gets no second period", () => {
    const line = (message: string): string => {
      const mapped = mapPhysics3DError(
        ctx,
        codedError("PHYSICS3D:BODY_NOT_FOUND", message),
        "physics3d_remove_body",
      );
      expect(mapped).toBeInstanceOf(GwenWasmError);
      if (!(mapped instanceof GwenWasmError)) return "";
      return mapped.message.split("\n")[0] ?? "";
    };
    expect(line("really?")).toBe("[GWEN] really?");
    expect(line("stop!")).toBe("[GWEN] stop!");
    expect(line("no body registered for slot 5")).toBe("[GWEN] no body registered for slot 5.");
  });

  it("returns an already mapped GwenWasmError unchanged", () => {
    const original = codedError("PHYSICS3D:BODY_NOT_FOUND", "no body registered for slot 5");
    const once = mapPhysics3DError(ctx, original, "physics3d_remove_body");
    expect(once).toBeInstanceOf(GwenWasmError);
    expect(mapPhysics3DError(ctx, once, "physics3d_remove_body")).toBe(once);
  });

  it("maps CORE:INVALID_SHARED_BUFFER from the overlap export", () => {
    const err = caught(() =>
      callPhysics3DExport(ctx, "physics3d_overlap_shape", () => {
        throw codedError("CORE:INVALID_SHARED_BUFFER", "invalid shared buffer: ptr 0, len 0");
      }),
    );
    requireWasmError(err, "CORE:INVALID_SHARED_BUFFER", "physics3d_overlap_shape");
  });

  it("keeps the class of the error the surface mapped, not the core class", () => {
    /** Answers to the name `GwenWasmError` but is not core's class: a mock the surface chose. */
    class SurfaceError extends Error {
      readonly code: string;
      readonly exportName: string;
      constructor(code: string, message: string, exportName: string, cause: unknown) {
        super(message, { cause });
        this.name = "GwenWasmError";
        this.code = code;
        this.exportName = exportName;
      }
    }
    const surface = surfaceOf(wasmBridgeService(partialBridge({})));
    const own: PluginContext = { ...makeContext(), bridgeRuntime: surface };
    surface.mapError = (err, exportName) =>
      new SurfaceError("PHYSICS3D:BODY_NOT_FOUND", "mapped", exportName, err);
    const original = codedError("PHYSICS3D:BODY_NOT_FOUND", "no body registered for slot 5");
    const mapped = mapPhysics3DError(own, original, "physics3d_remove_body");
    expect(mapped).not.toBeInstanceOf(GwenWasmError);
    expect(mapped).toBeInstanceOf(SurfaceError);
    if (!(mapped instanceof SurfaceError)) throw new Error("expected the surface's class");
    expect(mapped.constructor).toBe(SurfaceError);
    expect(mapped.code).toBe("PHYSICS3D:BODY_NOT_FOUND");
    expect(mapped.exportName).toBe("physics3d_remove_body");
    expect(mapped.cause).toBe(original);
    expect(mapped.message).toBe("no body registered for slot 5.");
  });

  it("maps a trap to GwenWasmPanicError", () => {
    const err = caught(() =>
      callPhysics3DExport(ctx, "physics3d_cast_ray", () => {
        throw new WebAssembly.RuntimeError("unreachable");
      }),
    );
    expect(err).toBeInstanceOf(GwenWasmPanicError);
    if (!(err instanceof GwenWasmPanicError)) throw new Error("expected GwenWasmPanicError");
    expect(err.exportName).toBe("physics3d_cast_ray");
  });

  it("returns an error without a known code unchanged", () => {
    const foreign = codedError("PHYSICS2D:BODY_NOT_FOUND", "not a physics3d code");
    expect(mapPhysics3DError(ctx, foreign, "physics3d_remove_body")).toBe(foreign);
    const plain = new TypeError("not a function");
    expect(mapPhysics3DError(ctx, plain, "physics3d_remove_body")).toBe(plain);
  });
});
