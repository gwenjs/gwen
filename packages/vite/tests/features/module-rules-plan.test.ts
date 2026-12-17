// planFeatures — the entries of the modules join the plan. A module that needs a feature the
// config turns off, and a feature that follows a feature that is on, fail with VITE:FEATURE_OFF.
import { describe, expect, it } from "vitest";
import { planFeatures } from "../../src/features/flags.js";
import { CAMERA_FEATURE, requiredFeature } from "./module-rules-data.js";

/** The error `run` throws, or undefined. */
function failureOf(run: () => unknown): unknown {
  try {
    run();
    return undefined;
  } catch (error) {
    return error;
  }
}

const MENUS = requiredFeature("sceneStack", "@acme/menus");

describe("planFeatures — module features", () => {
  it("V8 a module that needs a false feature fails", () => {
    const failure = failureOf(() => planFeatures({ sceneStack: false }, {}, [MENUS]));
    expect(failure).toMatchObject({ code: "VITE:FEATURE_OFF" });
    const message = failure instanceof Error ? failure.message : "";
    expect(message).toContain('The module "@acme/menus" needs the feature "sceneStack"');
    // Not false: the module fixes the feature on.
    expect(planFeatures({}, {}, [MENUS]).fixed.get("sceneStack")?.on).toBe(true);
  });

  it("V10 a with source on and a false module target fails", () => {
    const features = { sceneStack: true, cameraRealClock: false };
    const failure = failureOf(() => planFeatures(features, {}, [CAMERA_FEATURE]));
    expect(failure).toMatchObject({ code: "VITE:FEATURE_OFF" });
    const message = failure instanceof Error ? failure.message : "";
    expect(message).toContain('The module "@gwenjs/camera2d"');
    expect(message).toContain('"sceneStack" is on');
    // The source is not on: the same false target is fine.
    expect(failureOf(() => planFeatures({ cameraRealClock: false }, {}, [CAMERA_FEATURE]))).toBe(
      undefined,
    );
  });
});
