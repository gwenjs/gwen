/**
 * The `load` hook of `node-fallback.ts` is there only while a refused file waits: on an old Node any
 * `load` hook breaks the `import()` of CommonJS. Each job runs in a plain Node process.
 */

import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it } from "vitest";

const TIMEOUT = 60_000;
const REGISTER = new URL("../../vite/tests/fixtures/one-loader/register.mjs", import.meta.url).href;
const CHILD = fileURLToPath(new URL("fixtures/node-fallback/load.mjs", import.meta.url));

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

/** What `job` gives on a folder that holds `more` too, and the `load` hooks left after it. */
function child(
  job: Readonly<Record<string, unknown>>,
  more: Readonly<Record<string, string>> = {},
): unknown {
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
  const done = spawnSync(
    process.execPath,
    [CHILD, JSON.stringify({ ...job, root, register: REGISTER })],
    { cwd: root, encoding: "utf8", env: { ...env, GWEN_DEV: String(__GWEN_DEV__) } },
  );
  const last = done.stdout.trim().split("\n").at(-1) ?? "";
  if (!last.startsWith("{"))
    throw new Error(`The child said nothing.\n${done.stdout}${done.stderr}`);
  return JSON.parse(last);
}

const right = (got: unknown) => ({ got, left: 0 });

it.runIf(__GWEN_DEV__)("cjs requires esm", { timeout: TIMEOUT }, () => {
  expect(child({ run: "cjs requires esm" })).toEqual(right(7));
});

it.runIf(__GWEN_DEV__)("cjs requires json", { timeout: TIMEOUT }, () => {
  expect(child({ run: "cjs requires json" })).toEqual(right(5));
});

const LAB = 'import { L } from "./lab.ts";\n';
const CJS = 'import r from "./re.cjs";\n';
const PRODUCT = "export const v: number = r.n * L.x;\n";

it.runIf(__GWEN_DEV__)("cjs beside refused", { timeout: TIMEOUT }, () => {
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
  expect([
    ...entries.map((file) => child({ run: "entry", file }, files)),
    child({ run: "kit beside", files: [kit, "h1.ts"] }, files),
    child({ run: "kit beside", files: ["h1.ts", kit] }, files),
    child({ run: "kit beside", files: ["kit-twice.ts"] }, files),
  ]).toEqual([...entries.map(() => right(7)), right([5, 1]), right([1, 5]), right([5])]);
});

it.runIf(__GWEN_DEV__)("refused at once", { timeout: TIMEOUT }, () => {
  const both =
    'import { v as a } from "./h1.ts";\nimport { v as b } from "./h2.ts";\nexport const v = [a, b];\n';
  expect(child({ run: "at once" }, { "both.ts": both })).toEqual(
    right({
      parent: [[1, 2]],
      two: [3, 4],
      same: true,
      ran: ["h1", "h2", "h3", "h4", "h5"],
    }),
  );
});

it.runIf(__GWEN_DEV__)("require refused", { timeout: TIMEOUT }, () => {
  // Refused files two imports below a `require`: Node reads that graph with no turn between.
  const more = {
    "outer.ts": 'export { v, w } from "./middle.ts";\n',
    "middle.ts": 'export { v } from "./h3.ts";\nexport { v as w } from "./h4.ts";\n',
  };
  expect(child({ run: "required" }, more)).toEqual(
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

it.runIf(__GWEN_DEV__)("refused throws", { timeout: TIMEOUT }, () => {
  const more = {
    "bad.ts": "enum E { x = 1 }\nclass A {\n  accessor x = 1;\n}\n",
    "boom.ts": 'enum E { x = 1 }\nthrow new Error("boom" + E.x);\n',
  };
  expect(child({ run: "throws" }, more)).toEqual(
    right({
      bad: expect.stringMatching(/bad\.ts: line 3: .*decoratorAutoAccessors/),
      boom: "boom1",
    }),
  );
});

it.runIf(__GWEN_DEV__)("resolved not loaded", { timeout: TIMEOUT }, () => {
  const more = { "up.ts": 'import "./h3.ts";\nimport "./missing.js";\n' };
  expect(child({ run: "only resolved" }, more)).toEqual(
    right({ given: "ERR_MODULE_NOT_FOUND", idle: 0, read: [1, 2, 3] }),
  );
});

it.runIf(__GWEN_DEV__)("no second hook", { timeout: TIMEOUT }, () => {
  expect(child({ run: "twice" })).toEqual(right({ read: [1, 1, 1], imported: 0, required: 1 }));
});

it.runIf(__GWEN_DEV__)("query", { timeout: TIMEOUT }, () => {
  const names = ["q", "r", "s", "u"];
  const more = Object.fromEntries(names.map((name) => [`${name}.ts`, hard(name, 8)]));
  expect(child({ run: "query" }, more)).toEqual(
    right({ atOnce: [8, 8], inTurn: [8, 8], added: [8, 8, 8, 8], count: 4 }),
  );
});

it.runIf(__GWEN_DEV__)("deleted before load", { timeout: TIMEOUT }, () => {
  expect(child({ run: "deleted" }, { "gone.ts": hard("gone", 1) })).toEqual(right("ENOENT"));
});

it.runIf(__GWEN_DEV__)("other ts hook", { timeout: TIMEOUT }, () => {
  expect(child({ run: "other hook" }, { "other.ts": hard("other", 1) })).toEqual(
    right(["other", 1]),
  );
});

it.runIf(__GWEN_DEV__)("changed then read", { timeout: TIMEOUT }, () => {
  const more = {
    "syntax.ts": "enum E { x = 1 }\nexport const v: number = ;\n",
    "jiti.ts": "enum E { x = 1 }\nclass A {\n  accessor x = 1;\n}\n",
    "gone.ts": hard("gone", 1),
    "plain.ts": "export const v: number = 1;\n",
  };
  expect(child({ run: "changed" }, more)).toEqual(
    right({ failed: [true, true, true], read: [5, 5, 5, 5] }),
  );
  const late =
    'import { x } from "./dep.ts";\nenum E { y = 1 }\nexport const v: number = x * E.y;\n';
  // From 24.15, Node forgets the failure and asks the `load` again; before, it keeps it.
  expect(child({ run: "dependency made" }, { "late.ts": late })).toEqual(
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
  expect(child({ run: "required then imported" }, required)).toEqual(
    right({ failed: Array(4).fill("ERR_MODULE_NOT_FOUND"), read: [4, 5, 4, 4] }),
  );
});
