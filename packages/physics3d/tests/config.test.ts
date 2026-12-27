/**
 * Tests for Physics3D plugin configuration normalization.
 */
import { describe, it, expect } from "vitest";
import { GwenConfigError } from "#gwen/core";
import { DEFAULT_PHYSICS3D_CONFIG, normalizePhysics3DConfig } from "../src/config";
import { QUALITY_PRESET_CODE } from "../src/types/config";

describe("normalizePhysics3DConfig", () => {
  it("applies full defaults on empty input", () => {
    const cfg = normalizePhysics3DConfig();
    expect(cfg).toEqual(DEFAULT_PHYSICS3D_CONFIG);
  });

  it("stores a full gravity object whole", () => {
    const gravity = { x: 1, y: -3, z: 2 };
    const cfg = normalizePhysics3DConfig({ gravity });
    expect(cfg.gravity).toBe(gravity);
  });

  it("overrides maxEntities", () => {
    const cfg = normalizePhysics3DConfig({ maxEntities: 2048 });
    expect(cfg.maxEntities).toBe(2048);
    expect(cfg.gravity).toEqual(DEFAULT_PHYSICS3D_CONFIG.gravity);
  });

  it("defaults qualityPreset to medium", () => {
    const cfg = normalizePhysics3DConfig();
    expect(cfg.qualityPreset).toBe("medium");
  });

  it("accepts all quality preset values", () => {
    for (const preset of ["low", "medium", "high", "esport"] as const) {
      const cfg = normalizePhysics3DConfig({ qualityPreset: preset });
      expect(cfg.qualityPreset).toBe(preset);
    }
  });

  it("defaults debug to false", () => {
    const cfg = normalizePhysics3DConfig();
    expect(cfg.debug).toBe(false);
  });

  it("enables debug mode", () => {
    const cfg = normalizePhysics3DConfig({ debug: true });
    expect(cfg.debug).toBe(true);
  });

  it("defaults coalesceEvents to true", () => {
    const cfg = normalizePhysics3DConfig();
    expect(cfg.coalesceEvents).toBe(true);
  });

  it("allows disabling coalesceEvents", () => {
    const cfg = normalizePhysics3DConfig({ coalesceEvents: false });
    expect(cfg.coalesceEvents).toBe(false);
  });

  it("rejects a cap that is not finite or not positive", () => {
    for (const value of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
      let caught: unknown;
      try {
        normalizePhysics3DConfig({ maxLinearVelocity: value });
      } catch (err: unknown) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(GwenConfigError);
      if (!(caught instanceof GwenConfigError)) {
        throw new Error("expected GwenConfigError");
      }
      expect(caught.code).toBe("CORE:INVALID_CONFIG");
      expect(caught.field).toBe("maxLinearVelocity");
      expect(caught.hint).toBe(
        __GWEN_DEV__ ? "Must be finite and greater than 0. The default is 400." : undefined,
      );
    }
    expect(normalizePhysics3DConfig({}).maxLinearVelocity).toBe(400);
    expect(normalizePhysics3DConfig({ maxLinearVelocity: 50 }).maxLinearVelocity).toBe(50);
  });
});

describe("QUALITY_PRESET_CODE", () => {
  it("maps preset names to numeric codes", () => {
    expect(QUALITY_PRESET_CODE.low).toBe(0);
    expect(QUALITY_PRESET_CODE.medium).toBe(1);
    expect(QUALITY_PRESET_CODE.high).toBe(2);
    expect(QUALITY_PRESET_CODE.esport).toBe(3);
  });
});
