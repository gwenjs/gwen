/**
 * The `load` hook of `node-fallback.ts`. Any `load` hook breaks the `import()` of CommonJS on an old
 * Node: there it is there only while a refused file waits. A good Node keeps it. Each job runs in a
 * plain Node process, on both sides.
 */

import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { satisfies } from "semver";
import { afterEach, expect, it } from "vitest";

const TIMEOUT = 60_000;
const REGISTER = new URL("../../vite/tests/fixtures/one-loader/register.mjs", import.meta.url).href;
const CHILD = fileURLToPath(new URL("fixtures/node-fallback/load.mjs", import.meta.url));

/** The old versions of Node. On one of them, only the old side can be played. */
const OLD = "<22.22.3 || >=24.0.0 <24.11.1 || 25.0";
const REAL_OLD = satisfies(process.versions.node, OLD);
const NO_GOOD = `not played: Node ${process.versions.node} is old`;
/** From these, Node calls `load` before the microtask an old Node needs: none can be played there. */
const EAGER = ">=24.12.0 <25.0.0 || >=25.2.0";
const REAL_EAGER = satisfies(process.versions.node, EAGER);
const NO_OLD = `not played: Node ${process.versions.node} calls load before a microtask`;

const bases: string[] = [];

afterEach(() => {
  for (const base of bases.splice(0)) rmSync(base, { recursive: true, force: true });
});

/** A file that Node cannot strip, that says when it runs and gives `value` as `v`. */
const hard = (name: string, value: number): string =>
  `enum E { x = ${value} }\n((globalThis as { ran?: string[] }).ran ??= []).push("${name}");\n` +
  "export const v: number = E.x;\n";

/** What every job can read. */
const FILES: Readonly<Record<string, string>> = {
  "package.json": '{ "type": "module" }',
  "gwen.config.ts": "export default {};\n",
  "es.mjs": "export const n = 7;\n",
  "re.cjs": 'exports.n = require("./es.mjs").n;\n',
  "data.json": '{ "n": 5 }',
  "cj.cjs": 'exports.n = require("./data.json").n;\n',
  "h1.ts": hard("h1", 1),
  "h2.ts": hard("h2", 2),
  "h3.ts": hard("h3", 3),
  "h4.ts": hard("h4", 4),
  "h5.ts": hard("h5", 5),
};

/** What `job` gives on a folder that holds `more` too, and the `load` hooks after it. */
async function child(
  job: Readonly<Record<string, unknown>>,
  more: Readonly<Record<string, string>> = {},
): Promise<unknown> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "gwen-node-load-")));
  bases.push(root);
  for (const [name, text] of Object.entries({ ...FILES, ...more })) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) => !key.startsWith("VITEST") && key !== "NODE_ENV" && key !== "NODE_OPTIONS",
    ),
  );
  const node = spawn(
    process.execPath,
    [CHILD, JSON.stringify({ ...job, root, register: REGISTER })],
    { cwd: root, env: { ...env, GWEN_DEV: String(__GWEN_DEV__) } },
  );
  let out = "";
  let err = "";
  node.stdout.on("data", (chunk: Buffer) => (out += String(chunk)));
  node.stderr.on("data", (chunk: Buffer) => (err += String(chunk)));
  await new Promise((done) => node.on("close", done));
  const last = out.trim().split("\n").at(-1) ?? "";
  if (!last.startsWith("{")) throw new Error(`The child said nothing.\n${out}${err}`);
  return JSON.parse(last);
}

/** `job` on a good Node, which is the one that runs the test. */
const onGood = async (
  job: Readonly<Record<string, unknown>>,
  more?: Readonly<Record<string, string>>,
): Promise<unknown> => (REAL_OLD ? NO_GOOD : child(job, more));

/** `job` on an old Node, which this one plays when it is not old itself. */
const onOld = async (
  job: Readonly<Record<string, unknown>>,
  more?: Readonly<Record<string, string>>,
): Promise<unknown> => (REAL_EAGER ? NO_OLD : child({ ...job, old: true }, more));

/** `job` on the two sides at once. */
async function sides(
  job: Readonly<Record<string, unknown>>,
  more?: Readonly<Record<string, string>>,
): Promise<{ old: unknown; good: unknown }> {
  const [old, good] = await Promise.all([onOld(job, more), onGood(job, more)]);
  return { old, good };
}

/** A good Node: one `load` hook, the same for the whole process. */
const kept = (got: unknown): unknown => (REAL_OLD ? NO_GOOD : { got, left: 1, registered: 1 });

/** What the two sides give: `got` with no `load` hook left, `good` with the one that stays. */
const right = (got: unknown, good: unknown = got) => ({
  old: REAL_EAGER ? NO_OLD : { got, left: 0, registered: expect.any(Number) },
  good: kept(good),
});

it.runIf(__GWEN_DEV__)("cjs requires esm", { timeout: TIMEOUT }, async () => {
  expect(await sides({ run: "cjs requires esm" })).toEqual(right(7));
});

it.runIf(__GWEN_DEV__)("cjs requires json", { timeout: TIMEOUT }, async () => {
  expect(await sides({ run: "cjs requires json" })).toEqual(right(5));
});

const LAB = 'import { L } from "./lab.ts";\n';
const CJS = 'import r from "./re.cjs";\n';
const PRODUCT = "export const v: number = r.n * L.x;\n";

it.runIf(__GWEN_DEV__)("cjs beside refused", { timeout: TIMEOUT }, async () => {
  const files = {
    "lab.ts": "export enum L { x = 1 }\n",
    "before.ts": CJS + LAB + PRODUCT,
    "after.ts": LAB + CJS + PRODUCT,
    "easy.ts": `${CJS}export const v: number = r.n;\n`,
    "beside.ts": `import { v as e } from "./easy.ts";\n${LAB}export const v: number = e * L.x;\n`,
    "inside.ts": `${CJS}enum L { x = 1 }\n${PRODUCT}`,
    "node_modules/kit/data.json": '{ "n": 5 }',
    "node_modules/kit/index.cjs": 'exports.n = require("./data.json").n;\n',
    // `lab.ts` is imported twice: Node asks its `load` once, and resolves it again before it runs.
    "twice.ts": `${LAB}import { v as e } from "./after.ts";\nexport const v: number = e * L.x;\n`,
    "kit-after.ts": `${LAB}import r from "./node_modules/kit/index.cjs";\n${PRODUCT}`,
    "kit-twice.ts": `${LAB}import { v as e } from "./kit-after.ts";\nexport const v: number = e * L.x;\n`,
  };
  const entries = ["before.ts", "after.ts", "beside.ts", "inside.ts", "twice.ts"];
  const kit = "node_modules/kit/index.cjs";
  const jobs = [
    ...entries.map((file) => ({ run: "entry", file })),
    { run: "kit beside", files: [kit, "h1.ts"] },
    { run: "kit beside", files: ["h1.ts", kit] },
    { run: "kit beside", files: ["kit-twice.ts"] },
  ];
  const got = [];
  for (const job of jobs) got.push(await sides(job, files));
  expect(got).toEqual([...entries.map(() => 7), [5, 1], [1, 5], [5]].map((value) => right(value)));
});

it.runIf(__GWEN_DEV__)("refused at once", { timeout: TIMEOUT }, async () => {
  const both =
    'import { v as a } from "./h1.ts";\nimport { v as b } from "./h2.ts";\nexport const v = [a, b];\n';
  expect(await sides({ run: "at once" }, { "both.ts": both })).toEqual(
    right({
      parent: [[1, 2]],
      two: [3, 4],
      same: true,
      ran: ["h1", "h2", "h3", "h4", "h5"],
    }),
  );
});

it.runIf(__GWEN_DEV__)("require refused", { timeout: TIMEOUT }, async () => {
  // Refused files two imports below a `require`: Node reads that graph with no turn between.
  const more = {
    "outer.ts": 'export { v, w } from "./middle.ts";\n',
    "middle.ts": 'export { v } from "./h3.ts";\nexport { v as w } from "./h4.ts";\n',
  };
  expect(await sides({ run: "required" }, more)).toEqual(
    right({
      first: 1,
      again: 1,
      ran: ["h1"],
      imported: 2,
      afterImport: 2,
      afterDelete: 1,
      below: [3, 4],
    }),
  );
});

it.runIf(__GWEN_DEV__)("refused throws", { timeout: TIMEOUT }, async () => {
  const more = {
    "bad.ts": "enum E { x = 1 }\nclass A {\n  accessor x = 1;\n}\n",
    "boom.ts": 'enum E { x = 1 }\nthrow new Error("boom" + E.x);\n',
  };
  expect(await sides({ run: "throws" }, more)).toEqual(
    right({
      bad: expect.stringMatching(/bad\.ts: line 3: .*decoratorAutoAccessors/),
      boom: "boom1",
    }),
  );
});

it.runIf(__GWEN_DEV__)("resolved not loaded", { timeout: TIMEOUT }, async () => {
  const more = { "up.ts": 'import "./h3.ts";\nimport "./missing.js";\n' };
  /** `hooks`: the `load` hooks there a turn after a `resolve` alone, and after a given up import. */
  const given = (hooks: number) => ({
    resolved: hooks,
    given: "ERR_MODULE_NOT_FOUND",
    idle: hooks,
    read: [1, 2, 3],
  });
  expect(await sides({ run: "only resolved" }, more)).toEqual(right(given(0), given(1)));
});

it.runIf(__GWEN_DEV__)("no second hook", { timeout: TIMEOUT }, async () => {
  /** `required`: the `load` hooks that the `require` of a file already read adds. */
  const read = (required: number) => ({
    read: [1, 1, 1, 2],
    imported: 0,
    required,
    afterRequire: 0,
  });
  expect({
    twice: await sides({ run: "twice" }),
    // Only on a good Node: on an old one that file is read by Node alone.
    alone: await onGood({ run: "answered alone" }),
  }).toEqual({ twice: right(read(1), read(0)), alone: kept(1) });
});

it.runIf(__GWEN_DEV__)("query", { timeout: TIMEOUT }, async () => {
  const names = ["q", "r", "s", "u"];
  const more = Object.fromEntries(names.map((name) => [`${name}.ts`, hard(name, 8)]));
  expect(await sides({ run: "query" }, more)).toEqual(
    right({ atOnce: [8, 8], inTurn: [8, 8], added: [8, 8, 8, 8], count: 4 }),
  );
});

it.runIf(__GWEN_DEV__)("deleted before load", { timeout: TIMEOUT }, async () => {
  expect(await sides({ run: "deleted" }, { "gone.ts": hard("gone", 1) })).toEqual(right("ENOENT"));
});

it.runIf(__GWEN_DEV__)("other ts hook", { timeout: TIMEOUT }, async () => {
  expect(await sides({ run: "other hook" }, { "other.ts": hard("other", 1) })).toEqual(
    right(["other", 1]),
  );
});

it.runIf(__GWEN_DEV__)("changed then read", { timeout: TIMEOUT }, async () => {
  const more = {
    "syntax.ts": "enum E { x = 1 }\nexport const v: number = ;\n",
    "jiti.ts": "enum E { x = 1 }\nclass A {\n  accessor x = 1;\n}\n",
    "gone.ts": hard("gone", 1),
    "plain.ts": "export const v: number = 1;\n",
  };
  expect(await sides({ run: "changed" }, more)).toEqual(
    right({ failed: [true, true, true], read: [5, 5, 5, 5] }),
  );
  // Before 22.20.0 and 24.8.0, Node keeps a failed `import()`: the file saved since is not read.
  const keeps = satisfies(process.versions.node, "<22.20.0 || >=24.0.0 <24.8.0");
  const bad = "enum E { x = 1 }\nclass A {\n  accessor x = 1;\n}\n";
  const failing = {
    "bad.ts": bad,
    "under.ts": bad,
    "over.ts": 'export { v } from "./under.ts";\n',
  };
  const saved = keeps ? ["bad.ts", "under.ts"] : [5, 5];
  expect(await sides({ run: "failed then saved" }, failing)).toEqual(
    right(["bad.ts", "bad.ts", "under.ts", ...saved]),
  );
  const late =
    'import { x } from "./dep.ts";\nenum E { y = 1 }\nexport const v: number = x * E.y;\n';
  // From 24.15, Node forgets the failure and asks the `load` again; before, it keeps it.
  expect(await sides({ run: "dependency made" }, { "late.ts": late })).toEqual(
    right({ first: "ERR_MODULE_NOT_FOUND", second: expect.toBeOneOf([4, "ERR_MODULE_NOT_FOUND"]) }),
  );
  // After a `require` that failed at its link: the dependency made, the file saved, a file below
  // the one named, and an address that a hook above ours changed.
  const required = {
    "late.ts": late,
    "saved.ts": late.replace("./dep.ts", "./none.ts"),
    "below.ts": 'export { v } from "./asked.ts?q";\n',
    "asked.ts": late,
    "outer.ts": 'export { v } from "./under.ts";\n',
    "under.ts": late,
  };
  expect(await sides({ run: "required then imported" }, required)).toEqual(
    right({ failed: Array(4).fill("ERR_MODULE_NOT_FOUND"), read: [4, 5, 4, 4] }),
  );
});
