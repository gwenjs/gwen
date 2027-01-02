/**
 * A call of a function a package declares (a "definer") is read as a call of GWEN (#2068).
 * The real pipeline, driven as Vite drives it, and the real scanners on files on disk.
 */

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { AutoImport } from "@gwenjs/kit";
import { afterEach, expect, it } from "vitest";
import { BUILT_IN_UNITS, OPTIMIZER_UNITS } from "../src/pipeline/registry.js";
import { createTransformPipeline } from "../src/pipeline/transform-pipeline.js";
import type { GwenDefiner, GwenSourceTransform } from "../src/pipeline/types.js";
import { scanLayoutNames, scanScenes } from "../src/scanners/index.js";
import { fileName } from "../src/transforms/file-name.js";
import { hmrAccept } from "../src/transforms/hmr-accept.js";
import {
  applyTransform,
  preparePipeline,
  resolveRelativeId,
} from "./transform-pipeline/helpers.js";

const FROM = "@acme/kit";
const DEFINERS: readonly GwenDefiner[] = [
  { call: "defineLevel", from: FROM, makes: "scene" },
  { call: "defineEnemy", from: FROM, makes: "actor", takesName: true },
  { call: "defineProp", from: FROM, makes: "actor" },
  { call: "defineMover", from: FROM, makes: "system", takesName: true },
  { call: "defineShot", from: FROM, makes: "prefab", takesName: true },
  { call: "useNear", from: FROM, makes: "query" },
  { call: "defineBoard", from: FROM, makes: "layout" },
];

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** A folder that holds `files`, removed after the test. */
function project(files: Readonly<Record<string, string>> = {}): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "gwen-definer-")));
  roots.push(root);
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  return root;
}

interface Run {
  readonly definers?: readonly GwenDefiner[];
  readonly units?: readonly GwenSourceTransform[];
  readonly root?: string;
  readonly autoImports?: readonly AutoImport[];
  readonly warnings?: string[];
}

/** The module `code` after the pipeline: `code` itself when no unit edits it. */
async function transform(code: string, run: Run = {}): Promise<string> {
  const root = run.root ?? "/game";
  const plugin = createTransformPipeline({
    units: [...(run.units ?? [...BUILT_IN_UNITS, ...OPTIMIZER_UNITS])],
    definers: run.definers ?? DEFINERS,
    autoImports: run.autoImports ?? [],
  });
  await preparePipeline(plugin, resolveRelativeId, root);
  const id = join(root, "src", "main.ts");
  const out = await applyTransform(plugin, code, id, resolveRelativeId, (log) => {
    if (typeof log === "string") run.warnings?.push(log);
    else if ("message" in log) run.warnings?.push(String(log.message));
  });
  return out?.code ?? code;
}

function lines(...parts: readonly string[]): string {
  return `${parts.join("\n")}\n`;
}

/** The value `run` returns, or the code and the message of what it throws. */
function attempt(run: () => unknown): unknown {
  try {
    return run();
  } catch (error) {
    if (!(error instanceof Error) || !("code" in error)) throw error;
    return { code: error.code, message: error.message };
  }
}

it("finds a scene", () => {
  const root = project({
    "src/scenes/a.ts": lines(
      `import { defineLevel } from "${FROM}";`,
      'export const Level = defineLevel("Level", {});',
    ),
    "src/scenes/b.ts": lines(
      `import { defineLevel } from "${FROM}";`,
      'export default defineLevel("Main", {});',
    ),
    "src/scenes/c.ts": lines(
      `import { defineLevel } from "${FROM}";`,
      'const Shop = defineLevel("Shop", {});',
      "export { Shop };",
    ),
  });
  expect(attempt(() => scanScenes(root, { definers: DEFINERS }))).toMatchObject([
    { sceneName: "Level", className: "Level", isDefault: false },
    { sceneName: "Main", className: "__gwenScene_62", isDefault: true },
    { sceneName: "Shop", className: "Shop", isDefault: false },
  ]);
});

it("hints the definer", () => {
  const hintOf = (source: string): unknown => {
    const root = project({ "src/scenes/a.ts": source });
    return attempt(() => scanScenes(root, { definers: DEFINERS }));
  };
  const failure = (written: string) => ({
    code: "VITE:SCENE_NAME_UNRESOLVED",
    message: expect.stringContaining(`Use ${written}('<name>', …)`),
  });
  const alias = lines(
    `import { defineLevel as level } from "${FROM}";`,
    "export const Level = level({});",
  );
  const member = lines(`import * as kit from "${FROM}";`, "export default kit.defineLevel({});");
  expect(hintOf(alias)).toMatchObject(failure("level"));
  expect(hintOf(member)).toMatchObject(failure("kit.defineLevel"));
  expect(hintOf("export const other = 1;\n")).toMatchObject(failure("defineScene"));
});

it("lists a layout", () => {
  const root = project({
    "src/layouts/a.ts": lines(
      `import { defineBoard } from "${FROM}";`,
      "export const Board = defineBoard({});",
    ),
  });
  expect(scanLayoutNames(root, ["src/**"], { definers: DEFINERS })).toEqual([
    { file: join(root, "src/layouts/a.ts"), name: "Board" },
  ]);
});

it("matches name and source", async () => {
  const definers: readonly GwenDefiner[] = [
    ...DEFINERS,
    { call: "defineActor", from: "@gwenjs/core/actor", makes: "system" },
  ];
  const autoImports = [
    { name: "defineEnemy", from: FROM },
    { name: "defineShot", from: FROM },
  ];
  const head = [
    `import { defineEnemy as spawn } from "${FROM}";`,
    `import * as kit from "${FROM}";`,
    'import { defineEnemy as other } from "@other/kit";',
    'import { defineEnemy as virtual } from "#gwen";',
    'import { defineActor } from "@gwenjs/core/actor";',
  ];
  const local = [
    "export function make() {",
    "  function defineShot(x: object) { return x; }",
    "  const Own = defineShot({});",
    "  return Own;",
    "}",
  ];
  const code = lines(
    ...head,
    "export const A = spawn({});",
    "export const B = kit.defineEnemy({});",
    "export const C = virtual({});",
    "export const D = defineShot({});",
    "export const E = other({});",
    "export const F = defineActor(() => {});",
    ...local,
  );
  expect(await transform(code, { definers, autoImports })).toBe(
    lines(
      ...head,
      'export const A = spawn("A", {});',
      'export const B = kit.defineEnemy("B", {});',
      'export const C = virtual("C", {});',
      'export const D = defineShot("D", {});',
      "export const E = other({});",
      'export const F = defineActor("F", () => {});',
      ...local,
    ),
  );
});

it("matches a barrel", async () => {
  const root = project({
    "src/named.ts": `export { defineEnemy } from "${FROM}";\n`,
    "src/star.ts": `export * from "${FROM}";\n`,
  });
  const head = ['import { defineEnemy } from "./named";', 'import { defineMover } from "./star";'];
  const code = lines(
    ...head,
    "export const Bat = defineEnemy({});",
    "export const Drift = defineMover({});",
  );
  expect(await transform(code, { root })).toBe(
    lines(
      ...head,
      'export const Bat = defineEnemy("Bat", {});',
      'export const Drift = defineMover("Drift", {});',
    ),
  );
});

it("writes the name first", async () => {
  const head = `import { defineEnemy, defineMover, defineShot } from "${FROM}";`;
  const code = lines(
    head,
    "export const Bat = defineEnemy({ speed: 1 });",
    "export const Owl = defineEnemy();",
    "export const Drift = defineMover(() => {});",
    "let Fly = defineMover({});",
    "export const Arrow = defineShot([], { fast: true });",
  );
  expect(await transform(code)).toBe(
    lines(
      head,
      'export const Bat = defineEnemy("Bat", { speed: 1 });',
      'export const Owl = defineEnemy("Owl");',
      'export const Drift = defineMover("Drift", () => {});',
      'let Fly = defineMover("Fly", {});',
      'export const Arrow = defineShot("Arrow", [], { fast: true });',
    ),
  );
});

it("leaves a given name", async () => {
  const head = [
    `import { defineEnemy, defineMover, defineProp, defineShot } from "${FROM}";`,
    'import { stats } from "./stats";',
    'const NAME = "Rat";',
    'const TYPED = "Cat" as const;',
    'const CHECKED = ("Dog") satisfies string;',
    "const TEMPLATE = `Elk`;",
    'const args = ["Emu"];',
    "let data = {};",
  ];
  const given = [
    'export const a = defineEnemy("Bat", {});',
    "export const b = defineMover(`Bat`, {});",
    "export const c = defineShot(NAME, []);",
    "export const d = defineEnemy(TYPED, {});",
    "export const e = defineEnemy(CHECKED, {});",
    "export const f = defineEnemy(TEMPLATE, {});",
    'export const g = defineEnemy("Bat" as const, {});',
    'export const h = defineEnemy(("Bat" satisfies string), {});',
    "export const i = defineEnemy(...args);",
    "export const j = defineProp({});",
  ];
  const code = lines(
    ...head,
    ...given,
    "export const k = defineEnemy({});",
    "export const l = defineEnemy(stats);",
    "export const m = defineEnemy(data);",
    "export function make(input: object) {",
    "  const n = defineEnemy(input);",
    "  return n;",
    "}",
  );
  expect(await transform(code)).toBe(
    lines(
      ...head,
      ...given,
      'export const k = defineEnemy("k", {});',
      'export const l = defineEnemy("l", stats);',
      'export const m = defineEnemy("m", data);',
      "export function make(input: object) {",
      '  const n = defineEnemy("n", input);',
      "  return n;",
      "}",
    ),
  );
});

it("names default and wrapped", async () => {
  const root = project({
    "src/shots.ts": lines(
      `import { defineShot } from "${FROM}";`,
      "export const Shot = defineShot([]);",
    ),
  });
  const file = fileName(join(root, "src", "main.ts"), root);
  const head = lines(
    `import { defineEnemy, defineMover, defineShot, defineProp } from "${FROM}";`,
    'import { Shot } from "./shots";',
    "const Own = defineShot([]);",
    "let data = {};",
  );
  const run = async (statement: string): Promise<string> => {
    const out = await transform(`${head}${statement}\n`, { root });
    return out.slice(out.lastIndexOf("export "));
  };
  const cases = [
    ["export default defineEnemy({});", `export default defineEnemy("${file}", {});`],
    ["export default defineMover([]);", `export default defineMover("${file}", []);`],
    ["export default defineShot(3);", `export default defineShot("${file}", 3);`],
    ["export default defineEnemy(() => {});", `export default defineEnemy("${file}", () => {});`],
    ["export default defineEnemy(Own);", `export default defineEnemy("${file}", Own);`],
    ["export default defineMover(Shot);", `export default defineMover("${file}", Shot);`],
    ["export default defineEnemy(data);", "export default defineEnemy(data);"],
    ["export default defineProp({});", "export default defineProp({});"],
    [
      "export const A = defineEnemy({}) satisfies object;",
      'export const A = defineEnemy("A", {}) satisfies object;',
    ],
    [
      "export const B = (defineMover([])) as object;",
      'export const B = (defineMover("B", [])) as object;',
    ],
    [
      "export const C = defineShot(Shot) satisfies object;",
      'export const C = defineShot("C", Shot) satisfies object;',
    ],
    [
      "export const D = defineEnemy(data) satisfies object;",
      "export const D = defineEnemy(data) satisfies object;",
    ],
  ] as const;
  for (const [written, expected] of cases) {
    expect(await run(written), written).toBe(`${expected}\n`);
  }
});

it("hoists a query", async () => {
  const head = [`import { useNear } from "${FROM}";`, 'import { Pos } from "./pos";'];
  const code = lines(...head, "export const near = useNear([Pos]);");
  expect(await transform(code)).toBe(
    lines(...head, "const _gwen_q0 = [Pos];", "export const near = useNear(_gwen_q0);"),
  );
});

it("assigns needs", async () => {
  const head = [
    'import { useActor } from "@gwenjs/core/actor";',
    `import { defineEnemy, defineProp } from "${FROM}";`,
    'import { Player, Door, Key } from "./others";',
    "function setup() { useActor(Player); }",
  ];
  const code = lines(
    ...head,
    "export const Bat = defineEnemy({ setup() { useActor(Player); } });",
    'export const Crate = defineProp("Crate", () => { useActor(Door); });',
    'export const Rat = defineEnemy("Rat", [{ run: () => useActor(Key) }], () => useActor(Door));',
    "export const Owl = defineEnemy({ setup });",
  );
  const needs = (actor: string, ...found: readonly string[]): string => {
    const list = found.map((dep) => `${dep}._plugin`).join(", ");
    return `${actor}._plugin._deps = [...new Set([...(${actor}._plugin._deps ?? []), ${list}])];`;
  };
  const expected = lines(
    ...head,
    'export const Bat = defineEnemy("Bat", { setup() { useActor(Player); } });',
    needs("Bat", "Player"),
    'export const Crate = defineProp("Crate", () => { useActor(Door); });',
    needs("Crate", "Door"),
    'export const Rat = defineEnemy("Rat", [{ run: () => useActor(Key) }], () => useActor(Door));',
    needs("Rat", "Key", "Door"),
    'export const Owl = defineEnemy("Owl", { setup });',
  );
  const out = await transform(code);
  expect(out).toBe(expected);
  expect(await transform(out)).toBe(out);
  const local = lines(
    ...head,
    "export const Fox = defineEnemy({ setup(target: object) { useActor(target); } });",
  );
  await expect(transform(local)).rejects.toMatchObject({ code: "VITE:TRANSFORM_UNSUPPORTED" });
});

it("leaves arguments alone", async () => {
  const warnings: string[] = [];
  const loop = [
    'export const Move = defineSystem("Move", () => {',
    "  const near = useNear([Pos]);",
    "  onUpdate(() => {",
    "    for (const chunk of near) {",
    "      for (let i = 0; i < chunk.count; i++) {",
    "        chunk.get(Pos).x[i] += 1;",
    "      }",
    "    }",
    "  });",
    "});",
  ];
  const level = [
    'export const Level = defineLevel("Level", (self: { onEnter(run: () => void): void }) => {',
    "  self.onEnter(async () => { await load(); });",
    "});",
  ];
  const code = lines(
    'import { defineSystem, onUpdate } from "@gwenjs/core/system";',
    `import { defineLevel, defineEnemy, useNear } from "${FROM}";`,
    'import { Pos, load } from "./pos";',
    ...level,
    ...loop,
    "export const Bat = defineEnemy({});",
  );
  const out = await transform(code, { warnings });
  expect(out).toContain("const near = useNear(_gwen_q0);");
  expect(out).toContain('export const Bat = defineEnemy("Bat", {});');
  expect(out).toContain(level.join("\n"));
  expect(out).toContain("        chunk.get(Pos).x[i] += 1;");
  expect(out).not.toContain("_gwen_c0");
  expect(warnings).toEqual([]);
});

it("warns as written", async () => {
  const warnings: string[] = [];
  const code = lines(
    'import { defineSystem, onUpdate } from "@gwenjs/core/system";',
    `import { useNear as near } from "${FROM}";`,
    `import * as kit from "${FROM}";`,
    'import { Pos } from "./pos";',
    'export const Move = defineSystem("Move", () => {',
    "  onUpdate(() => {",
    "    near([Pos]);",
    "    kit.useNear([Pos]);",
    "  });",
    "});",
  );
  await transform(code, { warnings });
  expect(warnings).toEqual([
    expect.stringContaining("[near()] Called inside onUpdate()"),
    expect.stringContaining("[kit.useNear()] Called inside onUpdate()"),
  ]);
});

it("accepts a save", async () => {
  const root = "/game";
  const units = [...BUILT_IN_UNITS, hmrAccept({ root })];
  const code = lines(
    `import { defineLevel, defineEnemy, defineProp, defineMover, defineBoard } from "${FROM}";`,
    'const NAME = "Mouse";',
    'export const Level = defineLevel("Level", {});',
    "export const Bat = defineEnemy({});",
    "export const Rat = defineEnemy(NAME, {});",
    'export const Owl = defineEnemy("Owl" as const, {});',
    "export const Elk = defineEnemy(`Elk`, {});",
    'export const Crate = defineProp("Crate", {});',
    "export const Move = defineMover({});",
    "export const Board = defineBoard({});",
  );
  const out = await transform(code, { root, units });
  for (const row of [
    'Level: ["scene", Level]',
    'Bat: ["actor", Bat]',
    'Crate: ["actor", Crate]',
    'Move: ["system", Move]',
    'Board: ["layout", Board]',
  ]) {
    expect(out).toContain(row);
  }
  expect(out).toContain(
    '__gwenRan(import.meta.hot, __gwenRun, "src/main.ts", ["Bat","Mouse","Owl"]);',
  );
});

it("swaps the list", async () => {
  const enemy: GwenDefiner = { call: "defineEnemy", from: FROM, makes: "actor", takesName: true };
  const shot: GwenDefiner = { call: "defineShot", from: FROM, makes: "prefab", takesName: true };
  const code = lines(
    `import { defineEnemy, defineShot } from "${FROM}";`,
    "export const Bat = defineEnemy({});",
    "export const Arrow = defineShot([]);",
  );
  const units = [...BUILT_IN_UNITS];
  const plugin = createTransformPipeline({ units, definers: [enemy] });
  const named = async (): Promise<readonly string[]> => {
    const out = await applyTransform(plugin, code, "/game/src/main.ts");
    return [...(out?.code.matchAll(/define\w+\("(\w+)"/g) ?? [])].map((match) => match[1] ?? "");
  };
  await preparePipeline(plugin);
  expect(await named()).toEqual(["Bat"]);
  plugin.reconfigure({ units, debug: false, definers: [shot] });
  expect(await named()).toEqual(["Bat"]);
  await preparePipeline(plugin);
  expect(await named()).toEqual(["Arrow"]);
  plugin.reconfigure({ units, debug: false });
  expect(await named()).toEqual(["Arrow"]);
  await preparePipeline(plugin);
  expect(await named()).toEqual([]);
});
