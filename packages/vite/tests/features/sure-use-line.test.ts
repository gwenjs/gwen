// gwen:features — real Vite builds. A doubt of a rule and a sure use of the same feature on one
// line: the sure use counts. No `method` rule here.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ModuleFeatureInput } from "../../src/features/names.js";
import { buildGame, project, TIMEOUT, type Outcome, type Project } from "./reach-helpers.js";

const FEATURE = "cameraRealClock";
const VIEWER: ModuleFeatureInput = {
  name: FEATURE,
  module: "@demo/viewer",
  required: false,
  flag: "__GWEN_CAMERA_REAL_CLOCK__",
  uses: [{ service: "viewer" }, { call: "freeze", from: "@demo/viewer", option: "clock" }],
  with: [],
  packages: [],
};
/** A feature that follows `FEATURE`. */
const REPLAY: ModuleFeatureInput = {
  ...VIEWER,
  name: "cameraReplay",
  flag: "__GWEN_CAMERA_REPLAY__",
  uses: [],
  with: [FEATURE],
};
/** Two doubts: a written key of the service, and a key the scan cannot read. */
const WRITTEN = `["viewer"];`;
const UNREAD = "useService(k);";
const SURE = "freeze({ clock: 1 });";

let game: Project;
beforeEach(() => {
  game = project();
  game.pkg("@demo/viewer", { "index.js": "export const freeze = () => 1;\n" });
});
afterEach(() => game.remove());

/** Builds a game whose line 2 is `line`. By default the feature is `false`. */
function buildOf(
  line: string,
  features: Record<string, boolean> = { [FEATURE]: false },
  modules: readonly ModuleFeatureInput[] = [VIEWER],
): Promise<Outcome> {
  game.write(
    "main.js",
    `import { freeze } from "@demo/viewer";\nexport const f = (k) => { ${line} };\n`,
  );
  return buildGame(game, { features, modules });
}

const codes = (built: Outcome): unknown[] => built.errors.map((error) => error.code);

describe("gwen:features — one line, a doubt and a sure use", { timeout: TIMEOUT }, () => {
  it("a doubt first on a line drops no sure use", async () => {
    for (const doubt of [WRITTEN, UNREAD]) {
      const line = `${doubt} ${SURE}`;
      expect([line, codes(await buildOf(line))]).toEqual([line, ["VITE:FEATURE_OFF"]]);
    }
    // The sure use first
    for (const doubt of [WRITTEN, UNREAD]) {
      const line = `${SURE} ${doubt}`;
      expect([line, codes(await buildOf(line))]).toEqual([line, ["VITE:FEATURE_OFF"]]);
    }
    // Two doubts, no sure use: the build passes with one warning
    for (const line of [`${WRITTEN} ${UNREAD}`, `${UNREAD} ${WRITTEN}`]) {
      const built = await buildOf(line);
      expect([line, codes(built), built.flag(FEATURE), built.warnings.length]).toEqual([
        line,
        [],
        false,
        1,
      ]);
    }
  });

  it("a follower set to false sees a sure use behind a doubt", async () => {
    const features = { [REPLAY.name]: false };
    const built = await buildOf(`${WRITTEN} ${SURE}`, features, [VIEWER, REPLAY]);
    expect(codes(built)).toEqual(["VITE:FEATURE_OFF"]);
  });
});
