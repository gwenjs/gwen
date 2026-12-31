// A feature the config sets to false and the project still needs fails with VITE:FEATURE_OFF.
import { GwenError } from "@gwenjs/schema";
import { describe, expect, it } from "vitest";
import { planFeatures, resolveFeatures } from "../../src/features/flags.js";
import type { FeatureUse } from "../../src/features/names.js";

const CODE = "VITE:FEATURE_OFF";

function use(feature: string, file = "src/game.ts", line = 3): FeatureUse {
  return { feature, what: `a use of ${feature}`, file, line, doubt: false };
}

/** The place of a use whose line is the one of the source. */
const written = ({ file, line }: FeatureUse): string => `${file}:${line}`;

/** The code and message of the error `run` throws. `no throw` when it does not throw. */
function failureOf(run: () => unknown): { readonly code: string; readonly message: string } {
  try {
    run();
  } catch (error) {
    if (error instanceof GwenError) return { code: error.code, message: error.message };
    throw error;
  }
  return { code: "no throw", message: "" };
}

describe("FEATURE_OFF — plan and resolve", () => {
  it("resolveFeatures throws on a use of a false feature", () => {
    const plan = planFeatures({ sceneHistory: false });
    const failure = failureOf(() =>
      resolveFeatures(plan, [use("sceneHistory", "src/a.ts", 3)], written),
    );
    expect(failure.code).toBe(CODE);
    expect(failure.message).toContain("src/a.ts:3");
    expect(failure.message).toContain("features.sceneHistory is false in the config");
    // A use the scan only doubts is no proof: the config decides, the value stays false.
    const doubt = resolveFeatures(plan, [{ ...use("sceneHistory"), doubt: true }]);
    expect(doubt.get("sceneHistory")).toBe(false);
    // A use of another scene feature is no use of this one.
    expect(failureOf(() => resolveFeatures(plan, [use("sceneStack")])).code).toBe("no throw");
  });

  it("a use is named by the place writer", () => {
    const place = ({ file }: FeatureUse): string => `${file} at the written place`;
    const direct = planFeatures({ sceneHistory: false });
    const followed = planFeatures({ simulationHold: false, hiddenHold: false });
    const messages = [
      failureOf(() => resolveFeatures(direct, [use("sceneHistory", "src/a.ts")], place)),
      failureOf(() => resolveFeatures(followed, [use("sceneGuards", "src/b.ts")], place)),
      // With no writer: the file alone, never `use.line`, a line of the compiled text.
      failureOf(() => resolveFeatures(direct, [use("sceneHistory", "src/a.ts")])),
      failureOf(() => resolveFeatures(followed, [use("sceneGuards", "src/b.ts")])),
    ].map((failure) => failure.message);
    expect(messages).toEqual([
      expect.stringContaining("src/a.ts at the written place uses a use of sceneHistory"),
      expect.stringContaining("src/b.ts at the written place uses a use of sceneGuards"),
      expect.stringContaining("src/a.ts uses a use of sceneHistory"),
      expect.stringContaining("src/b.ts uses a use of sceneGuards"),
    ]);
  });

  it("simulationHold false throws unless hiddenHold is false", () => {
    const hidden = failureOf(() => planFeatures({ simulationHold: false }));
    expect(hidden.code).toBe(CODE);
    expect(hidden.message).toContain("features.simulationHold is false in the config");
    expect(hidden.message).toContain('"hiddenHold" is on');
    // The scenes source, at plan time: the config says it, or the project has src/scenes.
    const config = failureOf(() =>
      planFeatures({ simulationHold: false, hiddenHold: false, scenes: true }),
    );
    expect(config.code).toBe(CODE);
    expect(config.message).toContain("features.simulationHold is false in the config");
    expect(config.message).toContain('"scenes" is on');
    const fact = failureOf(() =>
      planFeatures({ simulationHold: false, hiddenHold: false }, { scenes: true }),
    );
    expect(fact.code).toBe(CODE);
    expect(fact.message).toContain('"scenes" is on');
    // Neither source is on: it plans, and the hold is off.
    const plan = planFeatures({ hiddenHold: false, simulationHold: false });
    expect(resolveFeatures(plan, []).get("simulationHold")).toBe(false);
  });

  it("a with source on by a use throws on a false target", () => {
    const hold = planFeatures({ simulationHold: false, hiddenHold: false });
    const failure = failureOf(() =>
      resolveFeatures(hold, [use("sceneGuards", "src/a.ts", 3)], written),
    );
    expect(failure.code).toBe(CODE);
    expect(failure.message).toContain("features.simulationHold is false in the config");
    expect(failure.message).toContain('"scenes" is on');
    expect(failure.message).toContain("src/a.ts:3");
    const scenes = failureOf(() =>
      resolveFeatures(
        planFeatures({ scenes: false }),
        [use("sceneGuards", "src/b.ts", 5)],
        written,
      ),
    );
    expect(scenes.code).toBe(CODE);
    expect(scenes.message).toContain("features.scenes is false in the config");
    expect(scenes.message).toContain('"sceneGuards" is on');
    expect(scenes.message).toContain("src/b.ts:5");
  });

  it("scenes false with the scenes fact throws", () => {
    const failure = failureOf(() => planFeatures({ scenes: false }, { scenes: true }));
    expect(failure.code).toBe(CODE);
    expect(failure.message).toContain('src/scenes needs the feature "scenes"');
    expect(failure.message).toContain("features.scenes is false in the config");
    // No scene directory, or scenes not false: it plans.
    expect(failureOf(() => planFeatures({ scenes: false }, { scenes: false })).code).toBe(
      "no throw",
    );
    expect(failureOf(() => planFeatures({ scenes: true }, { scenes: true })).code).toBe("no throw");
    expect(failureOf(() => planFeatures({}, { scenes: true })).code).toBe("no throw");
  });
});
