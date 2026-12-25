// gwen:features — the engine feature `actorPlace3d`: on when a game can place an actor with a
// three-number `at`, read on the syntax tree and turned into the define
// `__GWEN_ACTOR_PLACE_3D__`.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { gwen } from "../../src/index.js";
import {
  definesOf,
  planFeatures,
  resolveFeatures,
  type FeaturesOption,
} from "../../src/features/flags.js";
import { featureUsesIn } from "../../src/features/scan.js";
import { build } from "../isolated-server.js";

const FEATURE = "actorPlace3d";
const ID = "/game/src/actors/hero.ts";
const PLACE = `import { placeActor } from "@gwenjs/core/actor";\n`;
const NS = `import * as core from "@gwenjs/core/actor";\n`;

const plan = planFeatures();

/** What the scan says of one module: a sure use, only doubts, or no use. */
type Read = "sure" | "doubt" | "off";

function readOf(code: string, owner?: string): Read {
  const uses = featureUsesIn(code, ID, plan.rules, owner).filter((use) => use.feature === FEATURE);
  if (uses.length === 0) return "off";
  return uses.every((use) => use.doubt) ? "doubt" : "sure";
}

/** The define a game module gets for `__GWEN_ACTOR_PLACE_3D__`. */
function flagOf(code: string): string | undefined {
  const uses = featureUsesIn(code, ID, plan.rules);
  return definesOf(plan, resolveFeatures(plan, uses)).__GWEN_ACTOR_PLACE_3D__;
}

/** Each module text with what the scan says of it and its define. */
const read = (rows: readonly string[]) => rows.map((row) => [row, readOf(row), flagOf(row)]);
const all = (rows: readonly string[], as: Read) =>
  rows.map((row) => [row, as, as === "off" ? "false" : "true"]);

const ON = "place-reads-on";
const OFF = "place-reads-off";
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
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gwen-place-3d-")));
  roots.push(root);
  fs.mkdirSync(path.join(root, "src"));
  fs.writeFileSync(path.join(root, "gwen.config.ts"), "export default {};\n");
  fs.writeFileSync(
    path.join(root, "src", "main.ts"),
    `import { placeActor } from "@gwenjs/core/actor";
declare const __GWEN_ACTOR_PLACE_3D__: boolean | undefined;
const on = typeof __GWEN_ACTOR_PLACE_3D__ !== "undefined" ? __GWEN_ACTOR_PLACE_3D__ : "unset";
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
        external: [/^@gwenjs\//, /^#gwen\//],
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

describe("actorPlace3d build flag", () => {
  it("off with no place", () => {
    const rows = [
      "spawn();",
      "pool.acquire();",
      "useChildren().add(A);",
      'spawn("a");',
      'pool.acquire(props, "a");',
      "pool.spawn(props, 1);",
      "pool.spawn(props, `a${n}`);",
      "pool.spawn(props, [1, 2, 3]);",
      "pool.spawn(props, undefined);",
      "pool.spawn(props, void 0);",
      "pool.spawn(props, () => {});",
      "pool.spawn(props, function () {});",
      "pool.spawn(props, {});",
      "pool.spawn(props, { rotation: r });",
      "pool.spawn(props, { at: [] });",
      "pool.spawn(props, { at: [x] });",
      "pool.spawn(props, { at: [x, y] });",
      'pool.spawn(props, ({ "at": [1, 2] } as T)!);',
      "spawn({ speed: 1 });",
      "pool.acquire({ at: [1, 2] });",
      "pool.spawn({ at: [1, 2, 3] }, {});",
      "pool.spawn(props, { at: [1, 2] }, place);",
      `${PLACE}placeActor(def);`,
      "const { spawn } = useActor(A);\nspawn({ at: [1, 2] });",
      "const { acquire } = pool;\nacquire({ speed: 1 });",
      "level.spawn = point;",
      "export class L { spawn() {} }",
      "export const o = { spawn: 1 };",
      'import { spawn } from "./level";\nspawn({ at: [1, 2] });',
      'import type { spawn as Spawn } from "./level";',
    ];
    expect(read(rows)).toEqual(all(rows, "off"));
  });

  it("sure for three numbers", () => {
    const rows = [
      "pool.spawn(props, { at: [1, 2, 3] });",
      "pool.acquire(props, { at: [x, y, z] });",
      "pool?.acquire(props, { at: [x, y, z] });",
      'pool["spawn"](props, { at: [1, 2, 3] });',
      "(pool.spawn as F)(props, { at: [1, 2, 3] });",
      "spawn(props, { at: [1, 2, 3], scale: 2 });",
      "acquire(undefined, ({ at: [1, 2, 3] } as T)!);",
      "pool.spawn(props, ({ at: [1, 2, 3] as const }) satisfies T);",
      'pool.spawn(props, { "at": [1, , 3] });',
      "useChildren().add(A, { at: [1, 2, 3] });",
      `${PLACE}placeActor(A, { at: [1, 2, 3], props: {} });`,
    ];
    expect(read(rows)).toEqual(all(rows, "sure"));
  });

  it("doubt for an unread place", () => {
    const rows = [
      "pool.spawn(props, { at: pos });",
      "pool.spawn(props, { at });",
      "pool.spawn(props, { at: null });",
      "pool.spawn(props, { at: [1, 2, 3, 4] });",
      "pool.spawn(props, { at: [x, ...rest] });",
      "pool.spawn(props, { get at() { return pos; } });",
      "pool.spawn(props, { ...base });",
      "pool.spawn(props, { [key]: [1, 2] });",
      "pool.spawn(props, place);",
      "const place = { at: [1, 2] };\npool.acquire(props, place);",
      "pool.spawn(props, make());",
      "pool.spawn(props, opts.place);",
      "pool.spawn(props, c ? a : b);",
      "pool.spawn(...args);",
      "pool.spawn(props, ...rest);",
      "spawn(props);",
      "spawn({ at: [1, 2, 3] });",
      "pool.acquire({ at: [1, 2, 3] });",
      "register(spawn);",
      "export default acquire;",
      "export const f = pool.acquire;",
      "export const s = useActor(A).spawn;",
      "const { spawn: make } = useActor(A);",
      'const { "acquire": take } = pool;',
      "export const f = ({ acquire: take }) => take();",
      "const { spawn } = useActor(A);\nexport { spawn as fire };",
      'export { spawn as fire } from "./level";',
      'import { spawn as fire } from "./level";\nfire(p, { at: [1, 2, 3] });',
      'import { acquire as take } from "./level";\ntake(p, { at: pos });',
      `${PLACE}placeActor(A, place);`,
      `${PLACE}placeActor(...args);`,
      `${PLACE}register(placeActor);`,
    ];
    expect(read(rows)).toEqual(all(rows, "doubt"));
  });

  it("doubt if placeActor leaves", () => {
    const rows = [
      'export { placeActor } from "@gwenjs/core/actor";',
      'export * from "@gwenjs/core/actor";',
      'export * from "#gwen";',
      'export const load = () => import("@gwenjs/core/actor");',
      `${PLACE}export { placeActor };`,
      `${PLACE}export const p = placeActor;`,
      `${NS}export const p = core.placeActor;`,
      `${NS}export const c = core;`,
      `${NS}const { placeActor: put } = core;\nput(A, place);`,
      `${NS}export const f = (k) => core[k](A);`,
    ];
    expect(read(rows)).toEqual(all(rows, "doubt"));
  });

  it("add reads argument two", () => {
    const off = [
      "set.add(x);",
      "set.add({ at: [1, 2, 3] });",
      "export const f = set.add;",
      "add(a, b);",
      "grid.add(x, y, z);",
      "grid.add(x, { at: [1, 2, 3] }, z);",
      "useChildren().add(A, { speed: 1 });",
    ];
    const sure = ["useChildren().add(A, { at: [1, 2, 3] });"];
    const doubt = [
      "children.add(A, place);",
      "children.add(A, { at: pos });",
      'children["add"](A, place);',
      "children.add(...args);",
      "const { add } = useChildren();\nadd(A, { at: [1, 2, 3] });",
      "const { add: put } = useChildren();\nput(A);",
      'const { "add": put } = useChildren();',
      "export const f = ({ add }) => add(A);",
    ];
    expect(read([...off, ...sure, ...doubt])).toEqual([
      ...all(off, "off"),
      ...all(sure, "sure"),
      ...all(doubt, "doubt"),
    ]);
  });

  it("follows placeActor", () => {
    const sources = ["@gwenjs/core/actor", "#gwen/actor", "#gwen", "virtual:gwen/auto-imports"];
    const call = "(A, { at: [1, 2, 3] });";
    const sure = [
      ...sources.map((from) => `import { placeActor } from "${from}";\nplaceActor${call}`),
      ...sources.map((from) => `import * as g from "${from}";\ng.placeActor${call}`),
      `placeActor${call}`,
      `import { placeActor as put } from "@gwenjs/core/actor";\nput${call}`,
    ];
    const off = [
      `import { placeActor } from "lib";\nplaceActor${call}`,
      `import * as lib from "lib";\nlib.placeActor${call}`,
      `level.placeActor${call}`,
      `import * as s from "#gwen/system";\nexport const x = s;`,
    ];
    expect(read([...sure, ...off])).toEqual([...all(sure, "sure"), ...all(off, "off")]);
  });

  it("a plugin yes, core no", () => {
    const rows = [
      `import { placeActor } from "#gwen/actor";\nplaceActor(A, { at: [1, 2, 3] });`,
      "pool.spawn(props, { at: [x, y, z] });",
    ];
    expect(rows.map((row) => [readOf(row, "@gwenjs/core"), readOf(row, "my-plugin")])).toEqual([
      ["off", "sure"],
      ["off", "sure"],
    ]);
  });

  it(
    "a build sets the define",
    async () => {
      const forms = {
        placed: "export const f = () => placeActor(A, { at: [1, 2, 3] });",
        spawned: "export const f = (pool) => pool.spawn({}, { at: [1, 2, 3] });",
        flat: "export const f = (pool) => pool.spawn({}, { at: [1, 2] });",
      };
      const flags: Record<string, string> = {};
      for (const [name, body] of Object.entries(forms)) flags[name] = (await buildGame(body)).flag;
      expect(flags).toEqual({ placed: "true", spawned: "true", flat: "false" });
    },
    TIMEOUT * 2,
  );

  it(
    "obeys the config",
    async () => {
      const off = { actorPlace3d: false };
      const kept = await buildGame("export const A = 1;", { actorPlace3d: true });
      expect(kept.flag).toBe("true");

      const sure = "export const f = () => placeActor(A, { at: [1, 2, 3] });";
      const errors = await errorsOf(buildGame(sure, off));
      expect(errors.map(codeOf)).toEqual(["VITE:FEATURE_OFF"]);
      expect(messageOf(errors[0])).toContain("features.actorPlace3d is false in the config");

      const doubted = await buildGame("export const f = (p) => placeActor(A, p);", off);
      expect(doubted.flag).toBe("false");
      expect(doubted.warnings.filter((w) => w.includes(`"${FEATURE}" is false`))).toHaveLength(1);
    },
    TIMEOUT * 2,
  );

  it(
    "physics stays off",
    async () => {
      // The physics packages have their own `add`: a game that places nothing in 3D stays off.
      const sources = [
        "physics-core/src/plugin.ts",
        "physics2d/src/composables/use-dynamic-body.ts",
        "physics3d/src/composables/use-dynamic-body.ts",
      ].map((file) => fileURLToPath(new URL(`../../../${file}`, import.meta.url)));
      const body = sources.map((file, i) => `export * as p${i} from ${JSON.stringify(file)};`);
      expect((await buildGame(body.join("\n"))).flag).toBe("false");
    },
    TIMEOUT,
  );
});
