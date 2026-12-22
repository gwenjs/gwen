// gwen:features — the engine feature `prefabInit`: on when game code gives `definePrefab` an
// `init` option, read on the syntax tree and turned into the define `__GWEN_PREFAB_INIT__`.
import { describe, expect, it } from "vitest";
import { definesOf, planFeatures, resolveFeatures } from "../../src/features/flags.js";
import { featureUsesIn } from "../../src/features/scan.js";
import { BUILT_IN_UNITS } from "../../src/pipeline/registry.js";
import { resolveRelativeId, runPipeline } from "../transform-pipeline/helpers.js";

const plan = planFeatures();

/** The define a game module gets for `__GWEN_PREFAB_INIT__`. */
function flagFor(code: string): string | undefined {
  const uses = featureUsesIn(code, "/game/src/actors/bullet.ts", plan.rules);
  return definesOf(plan, resolveFeatures(plan, uses)).__GWEN_PREFAB_INIT__;
}

describe("prefabInit build flag", () => {
  it("is on when a prefab of the game has init", () => {
    const code = `import { definePrefab } from "@gwenjs/core/actor";
export const P = definePrefab([Pos], { init: (p, set) => {} });`;
    expect(flagFor(code)).toBe("true");
  });

  it("is on for an auto-imported definePrefab with init", () => {
    expect(flagFor(`export const P = definePrefab([Pos], { init(p, set) {} });`)).toBe("true");
  });

  it("is off when no prefab has init", () => {
    const code = `import { definePrefab } from "@gwenjs/core/actor";
export const P = definePrefab([Pos]);`;
    expect(flagFor(code)).toBe("false");
  });

  it("is off for init on another function", () => {
    expect(flagFor(`import { other } from "lib"; other([], { init() {} });`)).toBe("false");
  });

  it("core's own package never turns prefabInit on while a game does", () => {
    const code = `export const P = definePrefab([Pos], { init() {} });`;
    expect({
      core: featureUsesIn(code, "/core/x.ts", plan.rules, "@gwenjs/core"),
      game: featureUsesIn(code, "/game/x.ts", plan.rules).map((use) => use.feature),
    }).toEqual({ core: [], game: ["prefabInit"] });
  });

  it("is on for a #gwen/actor definePrefab with init", () => {
    const code = `import { definePrefab } from "#gwen/actor";
export const P = definePrefab([Pos], { init(p, set) {} });`;
    expect(flagFor(code)).toBe("true");
  });

  it("is off for a #gwen/actor definePrefab without init", () => {
    const code = `import { definePrefab } from "#gwen/actor";
export const P = definePrefab([Pos]);`;
    expect(flagFor(code)).toBe("false");
  });

  it("is on when the options are a variable", () => {
    const code = `import { definePrefab } from "@gwenjs/core/actor";
const o = { init() {} };
export const P = definePrefab([Pos], o);`;
    expect(flagFor(code)).toBe("true");
  });

  it("is on when the options are a spread", () => {
    const code = `import { definePrefab } from "@gwenjs/core/actor";
const o = { init() {} };
export const P = definePrefab([Pos], { ...o });`;
    expect(flagFor(code)).toBe("true");
  });

  it("stays on when the name unit names a prefab that has init", async () => {
    const code = `import { definePrefab } from "@gwenjs/core/actor";
export const P = definePrefab([Pos], { init() {} });`;
    const id = "/game/src/actors/bullet.ts";
    const settled = await runPipeline(code, {
      id,
      resolveId: resolveRelativeId,
      units: [...BUILT_IN_UNITS],
    });
    const named = settled?.code ?? code;
    expect(named).toContain('definePrefab([Pos], { name: "P", init() {} })');
    const uses = featureUsesIn(named, id, plan.rules);
    expect(definesOf(plan, resolveFeatures(plan, uses)).__GWEN_PREFAB_INIT__).toBe("true");
  });
});
