import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";
import * as core from "../src/index";
import * as bootstrap from "../src/bootstrap";
import * as hmr from "../src/hmr-entry";
import * as bridge from "../src/bridge/wasm-bridge";
import * as context from "../src/engine/context";
import * as actorRuntime from "../src/actor/runtime/define-actor";
import * as stringPool from "../src/utils/string-pool";
import * as stringPoolOwner from "../src/engine/string-pool-for";
import * as transformPair from "../src/engine/transform-pair";
import * as system from "../src/system/index";
import * as scene from "../src/scene/index";
import * as actor from "../src/actor/index";

const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));

describe("API surface (RFC-V2-013)", () => {
  it("exports stable V2 runtime entrypoints", () => {
    expect(typeof core.createEngine).toBe("function");
    expect(typeof core.setupGwen).toBe("function");
    expect(typeof core.emit).toBe("function");
    expect(typeof system.defineSystem).toBe("function");
    expect(typeof scene.defineScene).toBe("function");
    expect(typeof actor.definePrefab).toBe("function");
    expect(typeof core.GwenEngineStateError).toBe("function");
    expect(core.CoreErrorCodes.INVALID_STATE_TRANSITION).toBe("CORE:INVALID_STATE_TRANSITION");
    expect(typeof actor.onEnable).toBe("function");
    expect(typeof actor.onDisable).toBe("function");
  });

  it("keeps internals off the root and the actor entry", () => {
    expect("getWasmBridge" in core).toBe(false);
    expect("WasmBridgeImpl" in core).toBe(false);
    expect("detectCoreVariant" in core).toBe(false);
    expect("detectSharedMemoryRequired" in core).toBe(false);
    expect("engineContext" in core).toBe(false);
    expect("executeAsync" in core).toBe(false);
    expect("emit" in actor).toBe(false);
    expect("_getActorEntityId" in actor).toBe(false);
  });

  it("exposes internals from @gwenjs/core/internal", () => {
    expect(typeof bridge.getWasmBridge).toBe("function");
    expect(typeof bridge.WasmBridgeImpl).toBe("function");
    expect(typeof bootstrap.WasmBridgeImpl).toBe("function");
    expect("detectCoreVariant" in bridge).toBe(false);
    expect("detectCoreVariant" in bootstrap).toBe(false);
    expect("detectCoreVariant" in hmr).toBe(false);
    expect("detectSharedMemoryRequired" in bridge).toBe(false);
    expect("detectSharedMemoryRequired" in bootstrap).toBe(false);
    expect("detectSharedMemoryRequired" in hmr).toBe(false);
    expect(typeof context.engineContext).toBe("object");
    expect(typeof context.executeAsync).toBe("function");
    expect(typeof bootstrap.executeAsync).toBe("function");
    expect(typeof actorRuntime._getActorEntityId).toBe("function");
  });

  it("exposes per-engine state helpers and drops the global string pool (#59)", () => {
    expect(typeof core.createEngineLocal).toBe("function");
    expect(typeof stringPoolOwner.stringPoolFor).toBe("function");
    expect(typeof actorRuntime._getActorContext).toBe("function");
    expect("GlobalStringPoolManager" in stringPool).toBe(false);
    expect("GlobalStringPoolManager" in core).toBe(false);
  });

  it("does not expose legacy V1 engine infrastructure", () => {
    expect("Engine" in core).toBe(false);
    expect("PluginManager" in core).toBe(false);
    expect("ServiceLocator" in core).toBe(false);
    expect("EngineAPIImpl" in core).toBe(false);
    expect("createEngineAPI" in core).toBe(false);
    expect("loadWasmPlugin" in core).toBe(false);
    expect("PluginDataBus" in core).toBe(false);
    expect("isWasmPlugin" in core).toBe(false);
    expect("ConfigBuilder" in core).toBe(false);
    expect("PluginRegistry" in core).toBe(false);
    expect("ScopedHooksTracker" in core).toBe(false);
    expect("ServiceContainer" in core).toBe(false);
    expect("EngineEntities" in core).toBe(false);
    expect("WasmModuleRunner" in core).toBe(false);
    expect("EngineStatsRecorder" in core).toBe(false);
    expect("EngineStateMachine" in core).toBe(false);
    expect("EngineErrorPolicy" in core).toBe(false);
    expect("EngineLoop" in core).toBe(false);
  });

  it("drops GwenEngine.wasmBridge and EngineFramePhaseMs.physics", () => {
    const types = readFileSync(
      path.join(REPO_ROOT, "packages/core/src/engine/engine-types.ts"),
      "utf8",
    );
    expect(types).not.toMatch(/readonly wasmBridge:/);
    expect(types).not.toMatch(/\n  physics: number;/);
  });

  it("drops detectSharedMemoryRequired, requireSAB, wasm.sharedMemory, ContactRingBuffer, and ContactRingBuffer3D from the public surface", () => {
    const forbidden = [
      "detectSharedMemoryRequired",
      "requireSAB",
      "ContactRingBuffer3D",
      "ContactRingBuffer",
      "CONTACT_EVENT_FLOATS",
      "CONTACT_EVENT_BYTES",
      "RING_CAPACITY_3D",
      "RING_CAPACITY",
    ];
    const snaps = [
      "packages/core/public-api.snap.json",
      "packages/physics2d/public-api.snap.json",
      "packages/physics3d/public-api.snap.json",
    ];
    for (const rel of snaps) {
      const text = readFileSync(path.join(REPO_ROOT, rel), "utf8");
      for (const name of forbidden) {
        expect(text, `${rel} ${name}`).not.toContain(`"${name}"`);
      }
    }
    const options = readFileSync(
      path.join(REPO_ROOT, "packages/core/src/bridge/wasm-bridge-types.ts"),
      "utf8",
    );
    expect(options).not.toContain("requireSAB");
  });

  it("exposes GwenScenePreloadError on the root and CORE:SCENE_PRELOAD_FAILED in CoreErrorCodes", () => {
    expect(typeof core.GwenScenePreloadError).toBe("function");
    expect(core.CoreErrorCodes.SCENE_PRELOAD_FAILED).toBe("CORE:SCENE_PRELOAD_FAILED");
  });

  it("exposes GwenTransformRefError on the root and CORE:TRANSFORM_REF_INVALID in CoreErrorCodes", () => {
    expect(typeof Reflect.get(core, "GwenTransformRefError")).toBe("function");
    expect(Reflect.get(core.CoreErrorCodes, "TRANSFORM_REF_INVALID")).toBe(
      "CORE:TRANSFORM_REF_INVALID",
    );
  });

  it("exposes useTransform3D and Transform3DHandle on the actor entry only", () => {
    expect(typeof Reflect.get(actor, "useTransform3D")).toBe("function");
    expect(Reflect.get(core, "useTransform3D")).toBeUndefined();
    expect(Reflect.get(system, "useTransform3D")).toBeUndefined();
    expect(Reflect.get(scene, "useTransform3D")).toBeUndefined();
  });

  it("exposes runScenePreload from @gwenjs/core/internal only", () => {
    expect(typeof bootstrap.runScenePreload).toBe("function");
    expect("runScenePreload" in core).toBe(false);
    expect("runScenePreload" in scene).toBe(false);
    expect("runScenePreload" in system).toBe(false);
    expect("runScenePreload" in actor).toBe(false);
  });

  it("keeps readInterpolatedTransform2D off the root", () => {
    expect(Reflect.get(core, "readInterpolatedTransform2D")).toBeUndefined();
  });

  it("exposes readInterpolatedTransform2D from @gwenjs/core/internal", () => {
    expect(typeof Reflect.get(transformPair, "readInterpolatedTransform2D")).toBe("function");
  });

  it("exposes transformPairOf from @gwenjs/core/internal", () => {
    expect(typeof Reflect.get(transformPair, "transformPairOf")).toBe("function");
  });
});
