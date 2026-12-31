// gwen:features — real Vite builds. A `topLevel` rule reads the option in the argument itself.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { build } from "../isolated-server.js";
import type { ModuleFeatureInput } from "../../src/features/names.js";
import { gwenFeaturesPlugin } from "../../src/plugins/features.js";

/** A build that never ends is a failure: every test here gets this long. */
const TIMEOUT = 30_000;

const FLAG = "__GWEN_VIEW_CLOCK__";
/** A string only the code behind the flag holds. */
const MARKER = "REAL_CLOCK_CODE";
const ON = { CLOCK: true };
const OFF = { CLOCK: false };

/** The rule without `topLevel`: the option is searched at any depth. */
const RULE = { call: "useViewer", from: "@demo/viewer", option: "clock", value: "real" } as const;
const ANY_DEPTH: ModuleFeatureInput = {
  name: "viewClock",
  module: "@demo/viewer",
  required: false,
  flag: FLAG,
  uses: [RULE],
  with: [],
  packages: [],
};
const TOP_LEVEL: ModuleFeatureInput = { ...ANY_DEPTH, uses: [{ ...RULE, topLevel: true }] };

/** The body of the game starts on line 3. */
const MAIN = [
  `export { report } from "./engine/flags.js";`,
  `import { useViewer } from "@demo/viewer";`,
  ``,
].join("\n");

const use = (args: string, params = "bounds"): string =>
  `export const play = (${params}) => useViewer(${args});\n`;
/** Off with `topLevel`, a doubt without: the control of every test where the flag is on. */
const BOUNDS_ONLY = use("{ bounds }");

let root = "";
let run = 0;
const write = (rel: string, code: string): void => {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, code);
};

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gwen-top-level-rule-")));
  write("package.json", `{ "name": "game", "type": "module" }`);
  write(
    "engine/flags.js",
    `export const report = () => ({ CLOCK: typeof ${FLAG} !== "undefined" ? ${FLAG} : true });\n`,
  );
  write("node_modules/@demo/viewer/package.json", `{ "name": "@demo/viewer", "type": "module" }`);
  write(
    "node_modules/@demo/viewer/index.js",
    [
      `export const useViewer = (options) => {`,
      `  if (typeof ${FLAG} !== "undefined" ? ${FLAG} : true) {`,
      `    if (options?.clock === "real") return "${MARKER}";`,
      `  }`,
      `  return "game time";`,
      `};`,
      ``,
    ].join("\n"),
  );
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

interface Built {
  /** What the runtime reads. `undefined` when the build failed. */
  readonly report: unknown;
  /** The `play` export of the imported bundle. */
  readonly play: unknown;
  readonly bundle: string;
  /** The notes and warnings of `gwen:features`. */
  readonly notes: string[];
  /** `[feature, file, line]` of every doubt of the build. */
  readonly doubts: unknown[];
  /** The message of a failed build, `""` when it passed. */
  readonly failure: string;
}

/** Builds `main.js` with `body` and the module entry, then imports the bundle. */
async function buildOf(body: string, entry: ModuleFeatureInput): Promise<Built> {
  write("main.js", `${MAIN}${body}`);
  run += 1;
  const outDir = path.join(root, `dist-${run}`);
  const notes: string[] = [];
  const plugin = gwenFeaturesPlugin(
    () => ({}),
    undefined,
    () => [entry],
  );
  const failure = await build({
    root,
    configFile: false,
    logLevel: "silent",
    plugins: [plugin],
    build: {
      outDir,
      minify: false,
      lib: { entry: path.join(root, "main.js"), formats: ["es"], fileName: "out" },
      rollupOptions: {
        onLog(_level, log) {
          if (log.message.includes("[gwen:features]")) notes.push(log.message);
        },
      },
    },
  }).then(
    () => "",
    (error: unknown) => String(error),
  );
  const doubts = (plugin.api?.doubts() ?? []).map((one) => [one.feature, one.file, one.line]);
  if (failure !== "") {
    return { report: undefined, play: undefined, bundle: "", notes, doubts, failure };
  }
  const file = path.join(outDir, "out.js");
  const loaded: unknown = await import(pathToFileURL(file).href);
  const exported = typeof loaded === "object" && loaded !== null ? loaded : {};
  const report =
    "report" in exported && typeof exported.report === "function" ? exported.report() : undefined;
  const play = "play" in exported ? exported.play : undefined;
  return { report, play, bundle: fs.readFileSync(file, "utf8"), notes, doubts, failure };
}

/** The flag is on and the code behind it is in the bundle. `body` names the failing case. */
async function expectOn(body: string, entry = TOP_LEVEL): Promise<Built> {
  const built = await buildOf(body, entry);
  expect([body, built.failure, built.report]).toEqual([body, "", ON]);
  expect(built.bundle).toContain(MARKER);
  return built;
}

/** The flag is off, the code behind it is gone and nothing is said. */
async function expectOff(body: string, entry = TOP_LEVEL): Promise<Built> {
  const built = await buildOf(body, entry);
  expect([body, built.failure, built.report]).toEqual([body, "", OFF]);
  expect(built.bundle).not.toContain(MARKER);
  expect(built.notes).toEqual([]);
  expect(built.doubts).toEqual([]);
  return built;
}

describe("gwen:features — a topLevel rule in a build", { timeout: TIMEOUT }, () => {
  it("another key held in a variable leaves the code out", async () => {
    await expectOff(BOUNDS_ONLY);
  });

  it("the key of the argument itself keeps the real path", async () => {
    const built = await expectOn(use(`{ bounds, clock: "real" }`));
    expect(typeof built.play === "function" && built.play({})).toBe(MARKER);
    expect(built.notes).toEqual([]);
    await expectOff(BOUNDS_ONLY);
  });

  it("an argument in a variable is a doubt with its file and line", async () => {
    const built = await expectOn(use("options", "options"));
    expect(built.doubts).toEqual([["viewClock", "main.js", 3]]);
    expect(built.notes).toHaveLength(1);
    expect(built.notes[0]).toContain("main.js:3");
    await expectOff(BOUNDS_ONLY);
  });

  it("a call or a condition as argument keeps the flag on", async () => {
    await expectOn(use("make()", "make"));
    await expectOn(use("wide ? { bounds } : { bounds: null }", "wide, bounds"));
    await expectOn(use("shared || { bounds }", "shared, bounds"));
    await expectOff(BOUNDS_ONLY);
  });

  it("a spread keeps the flag on", async () => {
    await expectOn(use("{ ...shared, bounds }", "shared, bounds"));
    await expectOn(use("...list", "...list"));
    await expectOff(BOUNDS_ONLY);
  });

  it("a computed key keeps the flag on", async () => {
    await expectOn(use("{ [name]: bounds }", "name, bounds"));
    await expectOff(BOUNDS_ONLY);
  });

  it("an unread value of the option keeps the flag on", async () => {
    await expectOn(use("{ clock }", "clock"));
    await expectOn(use("{ clock: mode }", "mode"));
    await expectOn(use("{ clock: pick() }", "pick"));
    await expectOff(BOUNDS_ONLY);
  });

  it("a literal proto key is read as an argument", async () => {
    // It gives the keys of its value to the object.
    await expectOn(use(`{ __proto__: { clock: "real" } }`));
    await expectOn(use("{ __proto__: options }", "options"));
    await expectOn(use(`{ "__proto__": options }`, "options"));
    await expectOff(use("{ __proto__: { bounds } }"));
    // A computed or a shorthand one is a key like another.
    await expectOff(use(`{ ["__proto__"]: options }`, "options"));
    await expectOff(use("{ __proto__ }", "__proto__"));
  });

  it("a nested or listed option counts only without topLevel", async () => {
    for (const body of [use(`{ view: { clock: "real" } }`), use(`[{ clock: "real" }]`)]) {
      await expectOff(body);
      await expectOn(body, ANY_DEPTH);
    }
  });
});
