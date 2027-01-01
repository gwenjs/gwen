// gwen:features — real Vite builds. Under `features.<name>: false`, `x[name](…)` of a `method` rule
// prints no warning: its author can do nothing about it. It hides no other use.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { GwenFeatureRule } from "@gwenjs/schema";
import type { FeaturesOption } from "../../src/features/flags.js";
import type { ModuleFeatureInput } from "../../src/features/names.js";
import { gwenFeaturesPlugin } from "../../src/plugins/features.js";
import { build } from "../isolated-server.js";

const TIMEOUT = 60_000;
const FEATURE = "cameraRealClock";
const FLAG = "__GWEN_CAMERA_REAL_CLOCK__";
const RULE = { method: "shake", option: "clock", value: "real", argument: 1 } as const;
const SERVICE = { service: "viewer" } as const;
const OFF = { [FEATURE]: false };
const UNREAD = "handlers[type](1, o);";
const WRITTEN = `camera.shake(1, { clock: "real" });`;
const KEY = `const keys = ["viewer"];`;

const entry = (module: string, uses: readonly GwenFeatureRule[]): ModuleFeatureInput => ({
  name: FEATURE,
  module,
  required: false,
  uses,
  with: [],
  packages: [],
});
/** The package that owns the flag, with no rule of its own. */
const OWNER: ModuleFeatureInput = { ...entry("@demo/camera", []), flag: FLAG };

const inside = (code: string): string =>
  `export const f = (camera, handlers, type, o, noop) => { ${code} };`;

let root = "";
let run = 0;
const write = (rel: string, code: string): void => {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, code);
};

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gwen-method-silent-")));
  write("package.json", `{ "name": "game", "type": "module" }`);
  write("node_modules/@demo/viewer/package.json", `{ "name": "@demo/viewer", "type": "module" }`);
  write("node_modules/@demo/viewer/index.js", "export const freeze = () => 1;\n");
  write(
    "engine/flags.js",
    `export const report = () => (typeof ${FLAG} !== "undefined" ? ${FLAG} : true);\n`,
  );
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

interface Options {
  readonly rules?: readonly GwenFeatureRule[];
  readonly features?: FeaturesOption;
  readonly debug?: boolean;
}

interface Built {
  /** What the runtime reads. `undefined` when the build failed. */
  readonly on: unknown;
  readonly notes: string[];
  readonly warnings: string[];
  readonly failure: string;
}

/** Builds `main.js` with `body`. */
async function buildOf(body: string, options: Options = {}): Promise<Built> {
  const { rules = [RULE], features = {}, debug = false } = options;
  write("main.js", `export { report } from "./engine/flags.js";\n${body}\n`);
  run += 1;
  const outDir = path.join(root, `dist-${run}`);
  const notes: string[] = [];
  const warnings: string[] = [];
  const failure = await build({
    root,
    configFile: false,
    logLevel: "silent",
    plugins: [
      gwenFeaturesPlugin(
        () => features,
        undefined,
        () => [OWNER, entry("@demo/viewer", rules)],
        undefined,
        undefined,
        () => debug,
      ),
    ],
    build: {
      outDir,
      minify: false,
      lib: { entry: path.join(root, "main.js"), formats: ["es"], fileName: "out" },
      rollupOptions: {
        onLog(level, log) {
          if (!log.message.includes("[gwen:features]")) return;
          (level === "warn" ? warnings : notes).push(log.message);
        },
      },
    },
  }).then(
    () => "",
    (error: unknown) => String(error),
  );
  if (failure !== "") return { on: undefined, notes, warnings, failure };
  const loaded: { report: () => unknown } = await import(
    pathToFileURL(path.join(outDir, "out.js")).href
  );
  return { on: loaded.report(), notes, warnings, failure };
}

/** The value of the flag for each body, one build each. */
async function flagsOf(bodies: readonly string[]): Promise<Record<string, unknown>> {
  const seen: Record<string, unknown> = {};
  for (const body of bodies) {
    const built = await buildOf(body);
    seen[body] = built.failure === "" ? built.on : built.failure;
  }
  return seen;
}
const all = (bodies: readonly string[], value: boolean): Record<string, boolean> =>
  Object.fromEntries(bodies.map((body) => [body, value]));

/** The one warning of a build with the feature `false`: where it points and the use it names. */
async function warned(body: string, rules: readonly GwenFeatureRule[] = [RULE]): Promise<string> {
  const built = await buildOf(body, { features: OFF, rules });
  const [warning, ...more] = built.warnings;
  expect([built.failure, built.on, more]).toEqual(["", false, []]);
  return /At (.*?)\. The code/.exec(warning ?? "")?.[1] ?? "no warning";
}
const SHAKE_CALL = '`clock: "real"` on a `shake()` call';

describe("gwen:features — an unread method name under false", { timeout: TIMEOUT }, () => {
  it("an unread name prints no warning", async () => {
    const built = await buildOf(inside(UNREAD), { features: OFF });
    expect([built.failure, built.on, built.warnings, built.notes]).toEqual(["", false, [], []]);
    // With no `false`, the value of the flag is the one of before
    expect((await buildOf(inside(UNREAD))).on).toBe(true);
  });

  it("engine.debug lists an unread name under false", async () => {
    const body = `${inside(WRITTEN)}\nexport const g = (handlers, type, o) => ${UNREAD}`;
    const built = await buildOf(body, { features: OFF, debug: true });
    expect([built.warnings.length, built.notes.length]).toEqual([1, 1]);
    expect(built.notes[0]).toContain(`"${FEATURE}" is false`);
    expect(built.notes[0]).toContain(`main.js:3 may have ${SHAKE_CALL}`);
    expect(built.notes[0]).toContain("a call of a name the scan cannot read");
  });

  it("a written method still warns", async () => {
    expect(await warned(inside(WRITTEN))).toBe(`main.js:2: ${SHAKE_CALL}`);
    // The unread name alone is quiet
    expect((await buildOf(inside(UNREAD), { features: OFF })).warnings).toEqual([]);
  });

  it("no use of the same line is hidden", async () => {
    expect(await warned(inside(`${UNREAD} ${WRITTEN}`))).toBe(`main.js:2: ${SHAKE_CALL}`);
    // A doubt of another rule of the feature
    expect(await warned(inside(`${UNREAD} ${KEY}`), [RULE, SERVICE])).toContain("main.js:2: ");
    // A sure use after it, and after the doubt of another rule, still fails
    const sure = { call: "freeze", from: "@demo/viewer", option: "clock", argument: 0 } as const;
    const body = [
      `import { freeze } from "@demo/viewer";`,
      inside(`${UNREAD} ${KEY} freeze({ clock: 1 });`),
    ].join("\n");
    const built = await buildOf(body, { features: OFF, rules: [RULE, SERVICE, sure] });
    expect(built.failure).toContain("VITE:FEATURE_OFF");
  });

  it("a written and an unread method of one line both show", async () => {
    const written = "camera.shake(1, o);";
    for (const line of [`${written} ${UNREAD}`, `${UNREAD} ${written}`]) {
      const listed = await buildOf(inside(line), { features: OFF, debug: true });
      expect([line, listed.failure, listed.on]).toEqual([line, "", false]);
      expect([line, listed.warnings.length, listed.notes.length]).toEqual([line, 1, 1]);
      expect(listed.warnings[0]).toContain(
        `At main.js:2: ${SHAKE_CALL}: options the scan cannot read. The code`,
      );
      expect(listed.notes[0]).toContain(
        `main.js:2 may have ${SHAKE_CALL}: a call of a name the scan cannot read`,
      );
      // With no `engine.debug`: the same warning, and no note
      const plain = await buildOf(inside(line), { features: OFF });
      expect([plain.failure, plain.warnings, plain.notes]).toEqual(["", listed.warnings, []]);
    }
  });

  it("no use of a later module is hidden", async () => {
    write("src/later.js", `export const g = (camera, o) => ${WRITTEN}\n`);
    const body = `export { g } from "./src/later.js";\n${inside(UNREAD)}`;
    expect(await warned(body)).toBe(`src/later.js:1: ${SHAKE_CALL}`);
  });

  it("a read that only tests or computes is off", async () => {
    const off = [
      "if (camera.shake) return 1;",
      "if ((camera?.shake)) return 1;",
      "while (camera.shake) break;",
      "do {} while (camera.shake);",
      "return camera.shake ? 1 : 2;",
      "return camera.shake * 2;",
      "return camera.shake === noop;",
      "return !camera.shake;",
      "return typeof camera.shake;",
      "camera.shake;",
    ].map(inside);
    expect(await flagsOf(off)).toEqual(all(off, false));
    // The value given on still counts
    const on = [
      "return camera && camera.shake;",
      "return camera.shake ?? noop;",
      "return camera.shake && o;",
    ].map(inside);
    expect(await flagsOf(on)).toEqual(all(on, true));
  });
});
