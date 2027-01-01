/** `node-fallback.ts` on real files in a plain Node process: under Vitest an `import()` is Vite's. */

import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it } from "vitest";

const TIMEOUT = 60_000;
const REGISTER = new URL("../../vite/tests/fixtures/one-loader/register.mjs", import.meta.url).href;
const CHILD = fileURLToPath(new URL("fixtures/node-fallback/child.mjs", import.meta.url));
const HELD = fileURLToPath(new URL("fixtures/node-fallback/held.mjs", import.meta.url));
const HOOKS = fileURLToPath(new URL("fixtures/node-fallback/hooks.mjs", import.meta.url));
const WALK = fileURLToPath(new URL("fixtures/node-fallback/walk.mjs", import.meta.url));

const bases: string[] = [];

afterEach(() => {
  for (const base of bases.splice(0)) rmSync(base, { recursive: true, force: true });
});

/** A folder that holds `files`, a module by default. */
function folder(files: Readonly<Record<string, string>>): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "gwen-node-fallback-")));
  bases.push(root);
  const all = { "package.json": '{ "type": "module" }', "ready.ts": "export {};\n", ...files };
  for (const [name, text] of Object.entries(all)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  return root;
}

interface Thrown {
  readonly error?: { readonly message: string; readonly stack: string };
}

interface Told extends Thrown {
  readonly node?: Record<string, unknown>;
  readonly byJiti?: Record<string, unknown>;
  readonly errors?: Record<string, Thrown & { readonly read?: unknown }>;
  readonly imported?: number;
  readonly registered?: number;
  readonly read?: unknown;
}

function child(job: Readonly<Record<string, unknown>>, script = CHILD): Told {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) => !key.startsWith("VITEST") && key !== "NODE_ENV" && key !== "NODE_OPTIONS",
    ),
  );
  const done = spawnSync(process.execPath, ["--import", REGISTER, script, JSON.stringify(job)], {
    cwd: String(job["root"]),
    encoding: "utf8",
    env: { ...env, GWEN_DEV: String(__GWEN_DEV__) },
  });
  const last = done.stdout.trim().split("\n").at(-1) ?? "";
  if (!last.startsWith("{"))
    throw new Error(`The child said nothing.\n${done.stdout}${done.stderr}`);
  return JSON.parse(last) as Told;
}

/** An enum: Node cannot strip the file that holds it, so jiti transforms it. */
const HARD = "enum H { h = 1 }\n";

const SOURCES: Readonly<Record<string, string>> = {
  "m.ts": "export default 1;\nexport const x = 2;\n",
  "star.ts": "export const s1 = 1;\nexport const s2 = 2;\n",
  "types.ts": "export type Iface = number;\n",
  "d.json": '{ "k": 3 }',
  "node_modules/cj/package.json": '{ "name": "cj", "main": "./index.cjs" }',
  "node_modules/cj/index.cjs": "exports.named = 1;\nexports.other = 2;\n",
  "node_modules/fn/index.js": "module.exports = () => 1;\n",
};

/** Each shape of a file: its text, then the names and values it gives. */
const SHAPES: Readonly<Record<string, readonly [string, unknown]>> = {
  "value.ts": ["export default 5;\n", { default: 5 }],
  "function.ts": ["export default function () {}\n", { default: "function" }],
  "class.ts": ["export default class {}\n", { default: "function" }],
  "async.ts": ["export default async () => 1;\n", { default: "function" }],
  "as-default.ts": [
    "const v = 2;\nexport { v as default, v as other };\n",
    { default: 2, other: 2 },
  ],
  "named.ts": [
    "export const a = 1, b = 2;\nexport function f() {}\nexport class C {}\n" +
      "export const { d, e: g } = { d: 3, e: 4 };\nexport var w = 5, z: number;\n" +
      "const h = 6;\nexport { h as i };\n",
    { C: "function", a: 1, b: 2, d: 3, f: "function", g: 4, i: 6, w: 5, z: "undefined" },
  ],
  "from.ts": [
    'export { x, x as y } from "./m.ts";\nexport { default } from "./m.ts";\n' +
      'export * as deep from "./m.ts";\nexport * from "./star.ts";\n',
    { deep: { default: 1, x: 2 }, default: 1, s1: 1, s2: 2, x: 2, y: 2 },
  ],
  "live.ts": [
    "export let n = 0;\nexport const callInc = () => {\n  n += 1;\n  return n;\n};\n",
    { callInc: 1, n: 1 },
  ],
  "enums.ts": [
    "export enum E { a = 1 }\nexport const enum C { z = 2 }\nexport const cz = C.z;\n" +
      "export namespace NS { export const q = 1 }\n",
    { C: { 2: "z", z: 2 }, E: { 1: "a", a: 1 }, NS: { q: 1 }, cz: 2 },
  ],
  "property.ts": [
    "class P {\n  constructor(public x: number) {}\n}\nexport const p = new P(3);\n",
    { p: { x: 3 } },
  ],
  "types-only.ts": [
    'import type { Iface } from "./types.ts";\nexport type { Iface };\n' +
      "export interface Shape {}\nexport declare const ghost: number;\nexport const t: Iface = 1;\n",
    { t: 1 },
  ],
  "typed-import.ts": [
    'import { Iface } from "./types.ts";\nexport const t: Iface = 1;\n',
    { t: 1 },
  ],
  "imports.ts": [
    'import def, { x } from "./m.ts";\nimport * as ns from "./m.ts";\n' +
      'import * as path from "node:path";\nimport { basename } from "node:path";\n' +
      'import cj, { named } from "cj";\nimport data from "./d.json" with { type: "json" };\n' +
      'export const all = [def, x, ns.x, path.posix.basename("/a/b"), basename("/c/d")];\n' +
      "export const common = [cj.other, named, data.k];\n" +
      'export const callDynamic = async () => (await import("./m.ts")).default;\n' +
      'export const callJson = async () => (await import("./d.json", { with: { type: "json" } })).default.k;\n',
    { all: [1, 2, 2, "b", "d"], callDynamic: 1, callJson: 3, common: [2, 1, 3] },
  ],
  "meta.ts": [
    'export const url = import.meta.url.endsWith("/meta.ts");\n' +
      'export const resolved = import.meta.resolve("./m.ts").endsWith("/m.ts");\n' +
      "export const later = await Promise.resolve(7);\n",
    { later: 7, resolved: true, url: true },
  ],
  "cycle.ts": [
    'import { callBack } from "./round.ts";\nexport const one = 1;\nexport const callRound = () => callBack();\n',
    { callRound: 2, one: 1 },
  ],
  "locals.ts": [
    'import { createRequire } from "node:module";\nconst require = createRequire(import.meta.url);\n' +
      "const exports = { z: 1 };\nconst module = 2;\nconst __filename = 3;\n" +
      "export const l = [typeof require, exports.z, module, __filename];\n",
    { l: ["function", 1, 2, 3] },
  ],
  "comment.ts": ["// a first line that is a comment\nexport const c = 1;\n", { c: 1 }],
  "shebang.ts": ["#!/usr/bin/env node\nexport const s = 1;\n", { s: 1 }],
  "text.ts": [
    '// export const fake = 1; import "nope"; require("nope")\n' +
      '/* Object.defineProperty(exports, "fake2", {}) */\n' +
      "export const quoted = 'exports.fake3 = 1; require(\"nope\")';\n" +
      'export const tpl = `exports.fake4 = ${1} require("nope")`;\n' +
      'export const pattern = /require\\("nope"\\)/.source;\n',
    {
      pattern: 'require\\("nope"\\)',
      quoted: 'exports.fake3 = 1; require("nope")',
      tpl: 'exports.fake4 = 1 require("nope")',
    },
  ],
  "unicode.ts": ["export const café = 1;\nexport const π = 3;\n", { café: 1, π: 3 }],
};

/** Each file gives `wanted`, read by Node with the hook and by `jiti.import()`. */
function same(root: string, wanted: Readonly<Record<string, unknown>>): void {
  const told = child({ run: "shapes", root, files: Object.keys(wanted) });
  expect(told.node).toEqual(wanted);
  expect(told.byJiti).toEqual(wanted);
}

/** Each file, with an enum, gives its values, read by Node and by `jiti.import()`. */
function gives(shapes: typeof SHAPES, more: Readonly<Record<string, string>> = {}): void {
  const entries = Object.entries(shapes);
  const hard = entries.map(([file, [text]]) => [file, text + HARD]);
  const root = folder({ ...SOURCES, ...Object.fromEntries(hard), ...more });
  same(root, Object.fromEntries(entries.map(([file, [, values]]) => [file, values])));
}

it.runIf(__GWEN_DEV__)("transformed shapes", { timeout: TIMEOUT }, () => {
  const round =
    'import { one } from "./cycle.ts";\nexport const callBack = () => one + 1;\n' + HARD;
  gives(SHAPES, { "round.ts": round });
});

it.runIf(__GWEN_DEV__)("error lines", { timeout: TIMEOUT }, () => {
  const root = folder({
    "hard.ts": `// line 1\n${HARD}\nthrow new Error("boom");\n`,
    "later.ts": `${HARD}export function fail() {\n  throw new Error("later");\n}\n`,
    "easy.ts": "const a: number = 1;\nthrow new Error(`easy ${a}`);\n",
    "plain.ts":
      'export const text = "enum E";\n// enum F {}\nexport function f(a: number) {}\n' +
      "export const callText = () => f.toString();\n",
  });
  const files = ["hard.ts", "later.ts", "easy.ts", "plain.ts"];
  const { errors } = child({ run: "errors", root, files });
  expect(errors?.["hard.ts"]?.error?.stack).toContain(`${join(root, "hard.ts")}:4:`);
  expect(errors?.["later.ts"]?.error?.stack).toContain(`${join(root, "later.ts")}:3:`);
  expect(errors?.["easy.ts"]?.error?.stack).toContain(`${join(root, "easy.ts")}:2:`);
  // A file Node strips is untouched: its types are blanked by Node, not printed again.
  expect(errors?.["plain.ts"]?.read).toMatchObject({ callText: "function f(a        ) {}" });
});

const ODD = { "odd.ts": "const o = { a: 1 };\nexport = o;\n" };

/** The error of a text of jiti that the reader does not know. */
function unknown(): { readonly message: string; readonly file: string } {
  const root = folder(ODD);
  const told = child({ run: "errors", root, files: ["odd.ts"] });
  return { message: told.errors?.["odd.ts"]?.error?.message ?? "", file: join(root, "odd.ts") };
}

it.runIf(__GWEN_DEV__)("unknown jiti text", { timeout: TIMEOUT }, () => {
  const { message, file } = unknown();
  expect(message).toContain(file);
  expect(message).toContain("jiti 2.6.1");
  // jiti does not throw on a syntax it cannot transform: its text holds the reason.
  const root = folder({ "a.ts": `${HARD}class A {\n  accessor x = 1;\n}\n` });
  const told =
    child({ run: "errors", root, files: ["a.ts"] }).errors?.["a.ts"]?.error?.message ?? "";
  expect(told).toContain(`${join(root, "a.ts")}: line 3: `);
  expect(told).toContain("decoratorAutoAccessors");
});

it.runIf(__GWEN_DEV__)("pinned jiti", { timeout: TIMEOUT }, () => {
  const made = /jiti (\d+\.\d+\.\d+)/.exec(unknown().message)?.[1];
  const manifest = readFileSync(new URL("../package.json", import.meta.url), "utf8");
  const pinned = /"jiti": "([^"]+)"/.exec(manifest)?.[1];
  expect(
    pinned,
    `jiti changed: run \`vitest run tests/node-fallback.test.ts\`, then set JITI in node-fallback-transform.ts`,
  ).toBe(made);
});

it.runIf(__GWEN_DEV__)("two copies", { timeout: TIMEOUT }, () => {
  const root = folder({ "hard.ts": `export const v = 1;\n${HARD}` });
  const told = child({ run: "copies", root });
  expect(told).toEqual({ imported: 0, registered: 1, read: { v: 1 } });
});

it.runIf(__GWEN_DEV__)("in on a namespace", { timeout: TIMEOUT }, () => {
  const text =
    'import * as ns from "./m.ts";\nexport const has = ["x" in ns, "__esModule" in ns, "no" in ns];\n' +
    'export const callHas = async () => "x" in (await import("./m.ts"));\n';
  gives({ "in.ts": [text, { callHas: true, has: [true, true, false] }] });
});

it.runIf(__GWEN_DEV__)("angle-bracket cast", { timeout: TIMEOUT }, () => {
  // In each file, the only syntax that Node refuses.
  const casts = {
    "number.ts": "export const v = <number>5;\n",
    "default.ts": "export default <number>6;\n",
    "list.ts": "export function f(a: unknown) {\n  return <string[]>a;\n}\n",
  };
  same(folder(casts), {
    "number.ts": { v: 5 },
    "default.ts": { default: 6 },
    "list.ts": { f: "function" },
  });
});

const OWN = 'import { createRequire } from "node:module";\n';
const MADE = "const require = createRequire(import.meta.url);\n";

it.runIf(__GWEN_DEV__)("declared require", { timeout: TIMEOUT }, () => {
  const top =
    'let missing = false;\ntry {\n  require("not-installed");\n} catch {\n  missing = true;\n}\n' +
    'export const v = [require("./d.json").k, missing];\n';
  const nested = `function load() {\n  ${MADE}  return require("./d.json").k;\n}\nexport const v = load();\n`;
  gives({ "top.ts": [OWN + MADE + top, { v: [3, true] }], "nested.ts": [OWN + nested, { v: 3 }] });
});

it.runIf(__GWEN_DEV__)("method named require", { timeout: TIMEOUT }, () => {
  const long =
    "class Q {\n  require(\n    a: number,\n    b = String(1),\n  ) {\n    return a + b;\n  }\n}\n" +
    "export const v = new Q().require(2);\n";
  const hidden =
    "class Q {\n  #require(n: number) {\n    return n + 1;\n  }\n  run() {\n    return this.#require(1);\n  }\n}\n" +
    "export const v = new Q().run();\n";
  gives({ "long.ts": [long, { v: "21" }], "hidden.ts": [hidden, { v: 2 }] });
});

/** Each file, with an enum, is refused with its path and what to write. */
function refused(texts: Readonly<Record<string, string>>): void {
  const hard = Object.entries(texts).map(([file, text]) => [file, text + HARD]);
  const root = folder({ ...SOURCES, ...Object.fromEntries(hard) });
  const { errors } = child({ run: "errors", root, files: Object.keys(texts) });
  for (const file of Object.keys(texts)) {
    const message = errors?.[file]?.error?.message ?? "";
    expect(message, file).toContain(join(root, file));
    expect(message, file).toContain("Write `import`");
  }
}

it.runIf(__GWEN_DEV__)("undeclared require", { timeout: TIMEOUT }, () => {
  refused({
    "single.ts": "export const s = require('node:path').sep;\n",
    "double.ts": 'const path = require("node:path");\nexport const s = path.sep;\n',
    "json.ts": 'export const k = require("./d.json").k;\n',
    "variable.ts": 'const n = "node:path";\nexport const s = require(n).sep;\n',
    "function.ts": 'export const f = require("fn")();\n',
    "var.ts": 'var path = require("node:path");\nexport const s = path.sep;\n',
    "equals.ts": 'import path = require("node:path");\nexport const s = path.sep;\n',
    // The module is linked for the `import`: another name of `require` gets none of it.
    "other.ts":
      'import { x } from "./m.ts";\nconst r = require;\nexport const v = [x, r("./m.ts")];\n',
  });
});

it.runIf(__GWEN_DEV__)("undeclared require in a try", { timeout: TIMEOUT }, () => {
  // It throws when it runs, as in a file that Node strips: the `catch` of the author gets it.
  const text =
    'let seen = 0;\ntry {\n  require("not-installed");\n} catch {\n  seen += 1;\n}\n' +
    'try {\n  void 0;\n  require("not-installed");\n} catch {\n  seen += 2;\n}\nexport const v = seen;\n';
  gives({ "try.ts": [text, { v: 3 }] });
});

/** What three reads of a hard config of `files` give, with `save` written after the first one */
function held(
  files: Readonly<Record<string, string>>,
  preload: readonly string[],
  save?: string,
): unknown {
  const root = folder(files);
  if ("secret.ts" in files) chmodSync(join(root, "secret.ts"), 0o000);
  const told = child({ root, preload, save }, HELD);
  return told.error?.message ?? told.read;
}

it.runIf(__GWEN_DEV__)("preloaded file saved", { timeout: TIMEOUT }, () => {
  // Node asks nothing again for a module it holds: `direct`, `named` and `deep` are held. The
  // text of the config first names a file with no right to read and a folder
  const game = {
    "package.json": '{ "type": "module", "imports": { "#named": "./named.ts" } }',
    "gwen.config.ts":
      '// import "./secret.ts"; export * from "./lib";\n' +
      'import { d } from "./direct.ts";\nimport { n } from "#named";\n' +
      `import { s } from "./settings.ts";\n${HARD}export const all = [d, n, s];\n`,
    "secret.ts": "export {};\n",
    "lib/other.ts": "export {};\n",
    "direct.ts": "export const d = 5;\n",
    "named.ts": "export const n = 5;\n",
    "settings.ts": 'export { s } from "./deep.ts";\n',
    "deep.ts": "export const s = 5;\n",
  };
  const preload = ["direct.ts", "named.ts", "settings.ts"];
  // No hook sees these in the text, or the file changes before the config is read to its end
  const computed = [
    'const name = "settings";\nconst { s } = await import(`./${name}.ts`);\n',
    'const { s } = await import(new URL("./settings.ts", import.meta.url).href);\n',
    'import { writeFileSync } from "node:fs";\nimport { s } from "./settings.ts";\n' +
      'writeFileSync(new URL("./settings.ts", import.meta.url), "export const s = 6;\\n");\n',
  ].map((text) => ({
    "gwen.config.ts": `${text}${HARD}export const all = [s];\n`,
    "settings.ts": "export const s = 5;\n",
  }));
  const seen = [
    ...["direct.ts", "named.ts", "deep.ts"].map((save) => held(game, preload, save)),
    ...computed.map((files, at) => held(files, [], at < 2 ? "settings.ts" : undefined)),
  ];
  const saved = (before: readonly number[], after: readonly number[]) => [before, after, after];
  expect(seen).toEqual([
    saved([5, 5, 5], [6, 5, 5]),
    saved([5, 5, 5], [5, 6, 5]),
    saved([5, 5, 5], [5, 5, 6]),
    saved([5], [6]),
    saved([5], [6]),
    saved([5], [6]),
  ]);
});

it.runIf(__GWEN_DEV__)("build hook errors", { timeout: TIMEOUT }, () => {
  const root = folder({ "lim.ts": 'const p = require("node:path");\nexport default p;\n' });
  const limit =
    `${join(root, "lim.ts")}: \`require\` is not defined in an ES module. ` +
    "Write `import` in its place.";
  expect(child({ root }, HOOKS)).toEqual({
    limit: {
      code: "APP:MODULE_LOAD_FAILED",
      message: expect.stringContaining(`Module "a" hook "build:done" threw: ${limit}`),
      cause: expect.stringContaining("require is not defined"),
    },
    own: { same: true },
    none: { built: true },
  });
});

it.runIf(__GWEN_DEV__)("another error of resolve", { timeout: TIMEOUT }, () => {
  const root = folder({ "a.ts": 'export * from "./x.js";\n', "x.ts": "export const x = 1;\n" });
  expect(child({ run: "refused", root }).error?.message).toBe("another hook");
});

it.runIf(__GWEN_DEV__)("walk skips the framework", { timeout: TIMEOUT }, () => {
  // Node holds `held.ts` and `below.ts`: their text alone says what they import. The two `late.ts`
  // are imported after the read only: the text that names each one is all that says so.
  const lazy = 'async () => (await import("./late.ts")).v';
  const files = {
    "gwen.config.ts":
      'import { defineConfig } from "@gwenjs/app";\nimport { lazy, name } from "kit";\n' +
      `import { load, v } from "./held.ts";\nawait load();\n${HARD}` +
      "export default defineConfig({});\nexport const all = [v, name, H.h];\n" +
      `export const late = [${lazy}, lazy];\n`,
    "held.ts": 'export { v } from "./below.ts";\nexport const load = () => import("./later.ts");\n',
    "below.ts": "export const v = 5;\n",
    "later.ts": 'export { sep } from "node:path";\n',
    "late.ts": "export const v = 5;\n",
    "kit/package.json": '{ "name": "kit", "type": "module", "exports": "./index.ts" }',
    "kit/index.ts": `export { name } from "./part.ts";\nexport const lazy = ${lazy};\n`,
    "kit/part.ts": 'import "node:path";\nexport const name = "kit";\n',
    "kit/late.ts": "export const v = 5;\n",
  };
  const walked = [
    "below.ts",
    "gwen.config.ts",
    "held.ts",
    "kit/index.ts",
    "kit/late.ts",
    "kit/part.ts",
    "late.ts",
    "later.ts",
  ];
  // One folder for each save: one watched save sends the read to jiti, which reads every file.
  const saves = {
    "below.ts": [
      [6, "kit", 1],
      [5, 5],
    ],
    "late.ts": [
      [5, "kit", 1],
      [6, 5],
    ],
    "kit/late.ts": [
      [5, "kit", 1],
      [5, 6],
    ],
  };
  for (const [save, then] of Object.entries(saves)) {
    const root = folder(files);
    mkdirSync(join(root, "node_modules"));
    symlinkSync(join(root, "kit"), join(root, "node_modules/kit"));
    const read = [
      [
        [5, "kit", 1],
        [5, 5],
      ],
      then,
    ];
    expect(child({ root, save }, WALK), save).toEqual({ framework: 0, walked, read });
  }
});
