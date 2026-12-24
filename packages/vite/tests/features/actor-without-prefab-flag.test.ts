// gwen:features — the engine feature `actorWithoutPrefab`: on when a game has, or can have, a
// `defineActor` with no prefab, read on the syntax tree and turned into the define
// `__GWEN_ACTOR_WITHOUT_PREFAB__`.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { gwen } from "../../src/index.js";
import {
  definesOf,
  planFeatures,
  resolveFeatures,
  type FeaturesOption,
} from "../../src/features/flags.js";
import { featureUsesIn } from "../../src/features/scan.js";
import { BUILT_IN_UNITS } from "../../src/pipeline/registry.js";
import { build } from "../isolated-server.js";
import { resolveRelativeId, runPipeline } from "../transform-pipeline/helpers.js";

const FEATURE = "actorWithoutPrefab";
const ID = "/game/src/actors/bullet.ts";
const ACTOR = `import { defineActor } from "@gwenjs/core/actor";\n`;
const BOTH = `import { defineActor, definePrefab } from "@gwenjs/core/actor";\n`;
const NS = `import * as core from "@gwenjs/core/actor";\n`;

const plan = planFeatures();

/** What the scan says of one module: a sure use, only doubts, or no use. */
type Read = "sure" | "doubt" | "off";

function readOf(code: string, owner?: string): Read {
  const uses = featureUsesIn(code, ID, plan.rules, owner).filter((use) => use.feature === FEATURE);
  if (uses.length === 0) return "off";
  return uses.every((use) => use.doubt) ? "doubt" : "sure";
}

/** The define a game module gets for `__GWEN_ACTOR_WITHOUT_PREFAB__`. */
function flagOf(code: string): string | undefined {
  const uses = featureUsesIn(code, ID, plan.rules);
  return definesOf(plan, resolveFeatures(plan, uses)).__GWEN_ACTOR_WITHOUT_PREFAB__;
}

/** Each module text with what the scan says of it and its define. */
const read = (rows: readonly string[]) => rows.map((row) => [row, readOf(row), flagOf(row)]);
const all = (rows: readonly string[], as: Read) =>
  rows.map((row) => [row, as, as === "off" ? "false" : "true"]);

const ON = "actor-reads-on";
const OFF = "actor-reads-off";
/** Each build of a test loads the config and runs every plugin of `gwen()`. */
const TIMEOUT = 60_000;

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

/** A production `vite build` of a game whose module is `body`: the flag it reads and the warnings. */
async function buildGame(
  body: string,
  features: FeaturesOption = {},
): Promise<{ flag: string; warnings: readonly string[] }> {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gwen-no-prefab-")));
  roots.push(root);
  fs.mkdirSync(path.join(root, "src"));
  fs.writeFileSync(path.join(root, "gwen.config.ts"), "export default {};\n");
  fs.writeFileSync(path.join(root, "src", "prefab.ts"), "export const Prefab = {};\n");
  fs.writeFileSync(
    path.join(root, "src", "main.ts"),
    `import { defineActor } from "@gwenjs/core/actor";
import * as core from "@gwenjs/core/actor";
import { Prefab } from "./prefab";
type T = never;
declare const __GWEN_ACTOR_WITHOUT_PREFAB__: boolean | undefined;
const on = typeof __GWEN_ACTOR_WITHOUT_PREFAB__ !== "undefined" ? __GWEN_ACTOR_WITHOUT_PREFAB__ : "unset";
export const flag = on === true ? "${ON}" : on === false ? "${OFF}" : on;
${body}
`,
  );
  const warnings: string[] = [];
  const result = await build({
    root,
    configFile: false,
    logLevel: "silent",
    plugins: gwen({ features }),
    build: {
      write: false,
      minify: true,
      lib: { entry: path.join(root, "src", "main.ts"), formats: ["es"], fileName: "out" },
      rollupOptions: {
        external: ["@gwenjs/core/actor"],
        onLog(_level, log) {
          warnings.push(log.message);
        },
      },
    },
  });
  const code = (Array.isArray(result) ? result : [result])
    .flatMap((group) => ("output" in group ? group.output : []))
    .flatMap((item) => (item.type === "chunk" ? [item.code] : []))
    .join("\n");
  // A flag the build did not set leaves both markers in the bundle.
  const [on, off] = [code.includes(ON), code.includes(OFF)];
  const flag = on === off ? "unset" : on ? "true" : "false";
  return { flag, warnings };
}

/** The errors of a failed build, `[]` when it passed. Vite wraps plugin errors in an aggregate. */
async function errorsOf(attempt: Promise<unknown>): Promise<unknown[]> {
  try {
    await attempt;
    return [];
  } catch (error) {
    if (typeof error === "object" && error !== null && "errors" in error) {
      if (Array.isArray(error.errors)) return error.errors;
    }
    return [error];
  }
}
const codeOf = (error: unknown): unknown => {
  if (typeof error !== "object" || error === null) return undefined;
  if ("pluginCode" in error) return error.pluginCode;
  return "code" in error ? error.code : undefined;
};
const messageOf = (error: unknown): string => (error instanceof Error ? error.message : "");

describe("actorWithoutPrefab build flag", () => {
  it("off with prefabs only", () => {
    const rows = [
      `${BOTH}const P = definePrefab([]);
export const A = defineActor("A", P, () => {});
export const B = defineActor("B", definePrefab([]), () => {});`,
      `${BOTH}export const P = definePrefab([]);`,
    ];
    expect(read(rows)).toEqual(all(rows, "off"));
  });

  it("sure for a function", () => {
    const rows = [
      "defineActor(() => {});",
      "defineActor(function () {});",
      'defineActor("A", () => {});',
      "defineActor(`A${n}`, () => {});",
      "defineActor((() => {}) as F);",
      'defineActor("A", ((() => {}) satisfies F)!);',
      'export default defineActor("A", () => {}, {});',
    ].map((row) => ACTOR + row);
    expect(read(rows)).toEqual(all(rows, "sure"));
  });

  it("off if proven", () => {
    const rows = [
      `${BOTH}defineActor(definePrefab([]), () => {});`,
      `${BOTH}defineActor((definePrefab([]) as T)!, () => {});`,
      `${BOTH}defineActor({ components: [] }, () => {});`,
      `${BOTH}const P = definePrefab([]);\ndefineActor(P, () => {});`,
      `${BOTH}const P = definePrefab([]) satisfies T;\ndefineActor("A", P!, () => {});`,
      `${BOTH}defineActor("A", X, () => {});`,
      `${BOTH}defineActor("A", make(), function () {});`,
      `${BOTH}defineActor(\`A\`, X, (() => {}) as F);`,
      `const P = definePrefab([]);\ndefineActor(P, () => {});`,
      `${NS}core.defineActor(core.definePrefab([]), () => {});`,
      `import { defineActor, definePrefab as dp } from "#gwen";\ndefineActor(dp([]), () => {});`,
    ];
    expect(read(rows)).toEqual(all(rows, "off"));
  });

  it("doubt if unproven", () => {
    const rows = [
      `${BOTH}defineActor(factory);`,
      `${BOTH}defineActor(make());`,
      `${BOTH}defineActor(a, b);`,
      `${BOTH}defineActor(...args);`,
      `${BOTH}defineActor("A", ...args, () => {});`,
      `${BOTH}defineActor();`,
      `${BOTH}defineActor("A");`,
      `${BOTH}defineActor("A", factory);`,
      `${BOTH}defineActor(c ? a : b, () => {});`,
      `${BOTH}export default defineActor(X, () => {});`,
      `${BOTH}export const o = { a: defineActor(X, () => {}) };`,
      `${BOTH}export const l = [defineActor(X, () => {})];`,
      `${BOTH}let P = definePrefab([]);\ndefineActor(P, () => {});`,
      `${BOTH}const P = make();\ndefineActor(P, () => {});`,
      `${BOTH}const P = definePrefab([]);\nexport const f = (P) => defineActor(P, () => {});`,
      `${BOTH}const P = definePrefab([]);\nexport function g({ a: P }) { defineActor(P, () => {}); }`,
      `${ACTOR}import { P } from "./p";\ndefineActor(P, () => {});`,
      `${ACTOR}import { definePrefab } from "lib";\ndefineActor(definePrefab([]), () => {});`,
      `${ACTOR}function definePrefab() {}\ndefineActor(definePrefab(), () => {});`,
    ];
    expect(read(rows)).toEqual(all(rows, "doubt"));
  });

  it("doubt if it leaves", () => {
    const rows = [
      `${ACTOR}export const d = defineActor;`,
      `${ACTOR}register(defineActor);`,
      `${ACTOR}export { defineActor };`,
      'export { defineActor } from "@gwenjs/core/actor";',
      'export * from "@gwenjs/core/actor";',
      'export * from "#gwen";',
      'export const load = () => import("@gwenjs/core/actor");',
      "export const load = () => import(`@gwenjs/core/actor`);",
      `${NS}export const c = core;`,
      `${NS}const { defineActor: d } = core;\nd(factory);`,
      `${NS}export const f = (k) => core[k](() => {});`,
    ];
    expect(read(rows)).toEqual(all(rows, "doubt"));
  });

  it("follows defineActor", () => {
    const sources = ["@gwenjs/core/actor", "#gwen/actor", "#gwen", "virtual:gwen/auto-imports"];
    const sure = [
      ...sources.map((from) => `import { defineActor } from "${from}";\ndefineActor(() => {});`),
      ...sources.map((from) => `import * as g from "${from}";\ng.defineActor(() => {});`),
      "defineActor(() => {});",
      `import { defineActor as da } from "@gwenjs/core/actor";\nda(() => {});`,
    ];
    const off = [
      `import { defineActor } from "lib";\ndefineActor(() => {});`,
      `import * as s from "#gwen/system";\nexport const x = s;`,
    ];
    expect(read([...sure, ...off])).toEqual([...all(sure, "sure"), ...all(off, "off")]);
  });

  it(
    "reads the built text",
    async () => {
      const call = `defineActor(Prefab, () => {})`;
      const forms = {
        as: `export const A = ${call} as T;`,
        parentheses: `export const A = (${call});`,
        nonNull: `export const A = ${call}!;`,
        callee: `export const A = (defineActor)(Prefab, () => {});`,
        computed: `export const A = core["defineActor"](Prefab, () => {});`,
        named: `export const A = ${call};`,
      };
      const flags: Record<string, string> = {};
      for (const [name, body] of Object.entries(forms)) flags[name] = (await buildGame(body)).flag;
      expect(flags).toEqual({
        as: "true",
        parentheses: "true",
        nonNull: "true",
        callee: "true",
        computed: "true",
        named: "false",
      });
    },
    TIMEOUT * 2,
  );

  it("value after naming", async () => {
    const rows = [
      "export const A = defineActor(() => {});",
      "const P = definePrefab([]);\nexport const A = defineActor(P, () => {});",
      "export const A = defineActor(X, () => {});",
      "export const A = defineActor(make());",
      "export const A = defineActor(factory);",
    ];
    const values: [Read, Read][] = [];
    for (const row of rows) {
      const code = BOTH + row;
      const settled = await runPipeline(code, {
        id: ID,
        resolveId: resolveRelativeId,
        units: [...BUILT_IN_UNITS],
      });
      const named = settled?.code ?? code;
      expect(named).toContain('defineActor("A"');
      values.push([readOf(code), readOf(named)]);
    }
    expect(values).toEqual([
      ["sure", "sure"],
      ["off", "off"],
      ["doubt", "off"],
      ["doubt", "doubt"],
      ["doubt", "doubt"],
    ]);
  });

  it("plugin yes, core no", () => {
    const code = `import { defineActor } from "#gwen/actor";
export const A = defineActor("A", () => {});`;
    expect({
      core: readOf(code, "@gwenjs/core"),
      plugin: readOf(code, "my-plugin"),
    }).toEqual({ core: "off", plugin: "sure" });
  });

  it(
    "obeys the config",
    async () => {
      const off = { actorWithoutPrefab: false };
      const kept = await buildGame("export const A = 1;", { actorWithoutPrefab: true });
      expect(kept.flag).toBe("true");

      const errors = await errorsOf(buildGame("export const A = defineActor(() => {});", off));
      expect(errors.map(codeOf)).toEqual(["VITE:FEATURE_OFF"]);
      expect(messageOf(errors[0])).toContain("features.actorWithoutPrefab is false in the config");

      const doubted = await buildGame("export default defineActor(Prefab, () => {});", off);
      expect(doubted.flag).toBe("false");
      expect(doubted.warnings.filter((w) => w.includes(`"${FEATURE}" is false`))).toHaveLength(1);
    },
    TIMEOUT * 2,
  );
});
