import { describe, expect, it } from "vitest";
import { Physics2DPlugin } from "../src/index";
import { GwenConfigError } from "@gwenjs/core";
import * as config from "../src/config";

describe("checkPhysics2DConfig", () => {
  it("checkPhysics2DConfig reports one issue per bad layer", () => {
    expect(typeof config.checkPhysics2DConfig).toBe("function");
    const check = config.checkPhysics2DConfig;
    expect(check({})).toEqual([]);
    expect(check({ layers: { floor: 0 } })).toEqual([]);
    expect(check({ layers: { top: 31 } })).toEqual([]);

    const cases = [
      ["over", 32, "32"],
      ["under", -1, "-1"],
      ["fraction", 1.5, "1.5"],
    ] as const;
    for (const [name, bit, received] of cases) {
      const issues = check({ layers: { [name]: bit } });
      expect(issues).toHaveLength(1);
      expect(issues[0]).toMatchObject({
        path: `layers.${name}`,
        expected: "an integer in [0, 31]",
        received,
      });
    }

    const both = check({ layers: { over: 32, under: -1 } });
    expect(both.map((issue) => issue.path)).toEqual(["layers.over", "layers.under"]);
  });

  it("normalizeConfig keeps invalid layers, and more than 32 layers is path layers", () => {
    expect(config.PHYSICS2D_DEFAULTS).toBeDefined();
    const defaults = config.PHYSICS2D_DEFAULTS;
    let layers: Record<string, number> | undefined;
    try {
      layers = config.normalizeConfig({ layers: { bad: 32 } }).layers;
    } catch {
      layers = undefined;
    }
    expect(layers).toEqual({ bad: 32 });

    const normalized = config.normalizeConfig({});
    expect(normalized.gravity).toEqual({ x: 0, y: -490.5 });
    expect(normalized.pixelsPerMeter).toBe(50);
    expect(normalized.pixelsPerMeter).toBe(defaults.pixelsPerMeter);
    expect(normalized.maxEntities).toBe(10_000);
    expect(normalized.maxEntities).toBe(defaults.maxEntities);
    expect(normalized.qualityPreset).toBe("medium");
    expect(normalized.qualityPreset).toBe(defaults.qualityPreset);
    expect(normalized.eventMode).toBe("pull");
    expect(normalized.eventMode).toBe(defaults.eventMode);
    expect(normalized.debug).toBe(false);
    expect(normalized.debug).toBe(defaults.debug);
    expect(config.normalizeConfig({ layers: { floor: 0, top: 31 } }).layers).toEqual({
      floor: 0,
      top: 31,
    });

    const tooMany: Record<string, number> = {};
    for (let i = 0; i < 33; i += 1) tooMany[`l${i}`] = i % 32;
    expect(config.checkPhysics2DConfig({ layers: tooMany })[0]?.path).toBe("layers");
  });

  it("normalizeConfig keeps NaN and Infinity layer bits", () => {
    const cases = [
      ["nan", Number.NaN, "NaN"],
      ["inf", Number.POSITIVE_INFINITY, "Infinity"],
    ] as const;
    for (const [name, bit, received] of cases) {
      const issues = config.checkPhysics2DConfig({ layers: { [name]: bit } });
      expect(issues).toHaveLength(1);
      expect(issues[0]?.received).toBe(received);
      let layers: Record<string, number> | undefined;
      try {
        layers = config.normalizeConfig({ layers: { [name]: bit } }).layers;
      } catch {
        layers = undefined;
      }
      expect(layers).toEqual({ [name]: bit });
    }
  });

  it("normalizeConfig gravity is a Vec2 and the horizontal key is absent", () => {
    expect(config.normalizeConfig({}).gravity).toEqual({ x: 0, y: -490.5 });
    expect(config.normalizeConfig({ gravity: { y: -1 } }).gravity).toEqual({ x: 0, y: -1 });
    expect("gravityX" in config.normalizeConfig({})).toBe(false);
    expect("gravityX" in config.PHYSICS2D_DEFAULTS).toBe(false);
  });

  it("reports a non-finite gravity.y", () => {
    const issues = Physics2DPlugin({ gravity: { y: Number.NaN } }).validateOptions();
    expect(issues[0]?.path).toBe("gravity.y");
  });

  it("reports Infinity gravity and a non-finite gravity.x", () => {
    expect(
      Physics2DPlugin({ gravity: { y: Number.POSITIVE_INFINITY } }).validateOptions()[0]?.path,
    ).toBe("gravity.y");
    expect(
      Physics2DPlugin({ gravity: { y: Number.NEGATIVE_INFINITY } }).validateOptions()[0]?.path,
    ).toBe("gravity.y");
    expect(Physics2DPlugin({ gravity: { y: 0 } }).validateOptions()).toEqual([]);
    expect(Physics2DPlugin({ gravity: { x: Number.NaN } }).validateOptions()[0]?.path).toBe(
      "gravity.x",
    );
    expect(
      Physics2DPlugin({ gravity: { x: Number.POSITIVE_INFINITY } }).validateOptions()[0]?.path,
    ).toBe("gravity.x");
    expect(
      Physics2DPlugin({ gravity: { x: Number.NEGATIVE_INFINITY } }).validateOptions()[0]?.path,
    ).toBe("gravity.x");
  });

  it("freezes the defaults, which carry pixelsPerMeter 50 and no static gravity", () => {
    expect(Object.isFrozen(config.PHYSICS2D_DEFAULTS)).toBe(true);
    expect(config.PHYSICS2D_DEFAULTS.pixelsPerMeter).toBe(50);
    expect("gravity" in config.PHYSICS2D_DEFAULTS).toBe(false);
  });

  it("reports pixelsPerMeter 0 on the path pixelsPerMeter", () => {
    const issues = config.checkPhysics2DConfig({ pixelsPerMeter: 0 });
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({
      path: "pixelsPerMeter",
      expected: "a finite number greater than 0",
      received: "0",
    });
  });

  it("reports a negative, NaN, Infinity or non-number pixelsPerMeter", () => {
    const bad = [
      [-1, "-1"],
      [Number.NaN, "NaN"],
      [Number.POSITIVE_INFINITY, "Infinity"],
    ] as const;
    for (const [value, received] of bad) {
      const issues = config.checkPhysics2DConfig({ pixelsPerMeter: value });
      expect(issues.map((issue) => issue.path)).toEqual(["pixelsPerMeter"]);
      expect(issues[0]?.received).toBe(received);
    }
    const text = config.checkPhysics2DConfig(JSON.parse('{"pixelsPerMeter":"50"}'));
    expect(text.map((issue) => issue.path)).toEqual(["pixelsPerMeter"]);
    // Guard: 1, 50 and 1e39 pass here; the world refuses the last one (PHYSICS2D:INVALID_LENGTH_UNIT).
    expect(config.checkPhysics2DConfig({ pixelsPerMeter: 1 })).toEqual([]);
    expect(config.checkPhysics2DConfig({ pixelsPerMeter: 50 })).toEqual([]);
    expect(config.checkPhysics2DConfig({ pixelsPerMeter: 1e39 })).toEqual([]);
  });

  it.runIf(__GWEN_DEV__)(
    "reports a non-boolean suspectWarnings on the path suspectWarnings",
    () => {
      for (const json of ['"yes"', "0", "1", "null"]) {
        const issues = config.checkPhysics2DConfig(JSON.parse(`{"suspectWarnings":${json}}`));
        expect(issues).toHaveLength(1);
        expect(issues[0]).toMatchObject({ path: "suspectWarnings", expected: "a boolean" });
      }
      expect(config.checkPhysics2DConfig({ suspectWarnings: true })).toEqual([]);
      expect(config.checkPhysics2DConfig({ suspectWarnings: false })).toEqual([]);
    },
  );
});

describe("normalizeConfig", () => {
  it("pixelsPerMeter defaults to 50", () => {
    expect(config.normalizeConfig({}).pixelsPerMeter).toBe(50);
    expect(config.normalizeConfig({ pixelsPerMeter: 1 }).pixelsPerMeter).toBe(1);
  });

  it("gravity defaults to -9.81 times pixelsPerMeter on y", () => {
    expect(config.normalizeConfig({}).gravity).toEqual({ x: 0, y: -490.5 });
    expect(config.normalizeConfig({ pixelsPerMeter: 100 }).gravity).toEqual({ x: 0, y: -981 });
    expect(config.normalizeConfig({ pixelsPerMeter: 1 }).gravity).toEqual({ x: 0, y: -9.81 });
  });

  it("gravity defaults to positive 9.81 times pixelsPerMeter on y", () => {
    expect(config.normalizeConfig({}).gravity).toEqual({ x: 0, y: 490.5 });
    expect(config.normalizeConfig({ pixelsPerMeter: 1 }).gravity).toEqual({ x: 0, y: 9.81 });
    expect(config.normalizeConfig({ pixelsPerMeter: 100 }).gravity).toEqual({ x: 0, y: 981 });
  });

  it("an explicit gravity of 0 is kept at any pixelsPerMeter", () => {
    for (const pixelsPerMeter of [1, 50, 100]) {
      const normalized = config.normalizeConfig({ pixelsPerMeter, gravity: { x: 0, y: 0 } });
      expect(normalized.gravity).toEqual({ x: 0, y: 0 });
      expect(normalized.pixelsPerMeter).toBe(pixelsPerMeter);
    }
    // Guard: an explicit gravity of another value is kept as given, in world units.
    const given = config.normalizeConfig({ pixelsPerMeter: 100, gravity: { y: -300 } });
    expect(given.gravity).toEqual({ x: 0, y: -300 });
  });

  it("maxLinearVelocity defaults to 400 times pixelsPerMeter", () => {
    expect(config.normalizeConfig({}).maxLinearVelocity).toBe(20000);
    expect(config.normalizeConfig({ pixelsPerMeter: 1 }).maxLinearVelocity).toBe(400);
    expect(config.normalizeConfig({ pixelsPerMeter: 100 }).maxLinearVelocity).toBe(40000);
    expect(config.normalizeConfig({ maxLinearVelocity: 70 }).maxLinearVelocity).toBe(70);
  });

  it("suspectWarnings defaults to true and keeps false", () => {
    expect(config.normalizeConfig({}).suspectWarnings).toBe(true);
    expect(config.normalizeConfig({ suspectWarnings: false }).suspectWarnings).toBe(false);
    expect(config.normalizeConfig({ suspectWarnings: true }).suspectWarnings).toBe(true);
  });

  it("pixelsPerMeter 0, -1, NaN and Infinity throw CORE:INVALID_CONFIG on the field pixelsPerMeter", () => {
    for (const value of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      let caught: unknown;
      try {
        config.normalizeConfig({ pixelsPerMeter: value });
      } catch (error: unknown) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(GwenConfigError);
      if (!(caught instanceof GwenConfigError)) throw new Error("expected GwenConfigError");
      expect(caught.code).toBe("CORE:INVALID_CONFIG");
      expect(caught.field).toBe("pixelsPerMeter");
    }
  });
});
