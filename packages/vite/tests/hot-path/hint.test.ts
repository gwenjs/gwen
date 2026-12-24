/**
 * `gwen:hoist-chunk-columns` warns `VITE:CHUNK_LOOP_NOT_HOISTED` for a row loop that keeps a
 * `chunk.get(Def)` on each row, with the refusing line, the reason and the fix. Every case goes
 * through the real `gwenVitePlugin` pipeline and reads what the Vite host is asked to warn.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin, PluginOption } from "vite";
import { afterEach, expect, it, vi } from "vitest";
import { gwenVitePlugin } from "../../src/plugins/index.js";
import { BUILT_IN_UNITS, OPTIMIZER_UNITS } from "../../src/pipeline/registry.js";
import { createTransformPipeline } from "../../src/pipeline/transform-pipeline.js";
import {
  applyTransform,
  preparePipeline,
  resolveRelativeId,
} from "../transform-pipeline/helpers.js";

const packageRoot = fileURLToPath(new URL("../../", import.meta.url));
const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));
const CODE = "VITE:CHUNK_LOOP_NOT_HOISTED";
const ID = join(packageRoot, "tests/fixtures/hint.ts");

interface Warning {
  readonly at: number;
  readonly why: string;
  readonly fix: string;
}

interface Outcome {
  readonly code: string;
  readonly warnings: readonly Warning[];
}

function findPipeline(option: PluginOption): Plugin | undefined {
  if (option === null || typeof option !== "object" || option instanceof Promise) return undefined;
  if (!Array.isArray(option)) {
    return option.name === "gwen:transform-pipeline" ? option : undefined;
  }
  return option.map(findPipeline).find((found) => found !== undefined);
}

function read(log: unknown): Warning | null {
  if (typeof log !== "object" || log === null || !("code" in log) || log.code !== CODE) return null;
  if (!("message" in log) || !("loc" in log)) return null;
  const { message, loc } = log;
  if (typeof message !== "string" || typeof loc !== "object" || loc === null) return null;
  if (!("line" in loc) || typeof loc.line !== "number") return null;
  const [first = "", second = ""] = message.split("\n");
  return {
    at: loc.line,
    why: first.replace("[GWEN] The row loop reads chunk.get() on every row: ", ""),
    fix: second.replace("Fix: ", ""),
  };
}

/** One pipeline instance; each call is one transform of a module on it. */
async function open(plugin: Plugin | undefined) {
  if (plugin === undefined) throw new Error("no gwen:transform-pipeline");
  await preparePipeline(plugin, resolveRelativeId, packageRoot);
  return async (source: string, id = ID): Promise<Outcome> => {
    const logs: unknown[] = [];
    const result = await applyTransform(plugin, source, id, resolveRelativeId, (log) =>
      logs.push(log),
    );
    const warnings = logs.map(read).filter((warning) => warning !== null);
    return { code: result?.code ?? source, warnings };
  };
}

const plugin = (optimizer = true) => findPipeline(gwenVitePlugin({ optimizer }));

async function run(source: string, optimizer = true): Promise<Outcome> {
  return (await open(plugin(optimizer)))(source);
}

interface Shape {
  /** Added to line 4, at module level. */
  readonly top?: string;
  /** Line 6. */
  readonly query?: string;
  /** Line 8, the chunk loop up to its body. */
  readonly outer?: string;
  readonly braces?: boolean;
}

/** A system whose chunk loop body starts at line 9. */
function sys(body: string, shape: Shape = {}): string {
  const { top = "", query = "const q = useQuery([P, V]);", braces = true } = shape;
  const { outer = "for (const chunk of q)" } = shape;
  return `import { defineSystem, onUpdate, useQuery } from "@gwenjs/core/system";
import * as ns from "./components";
import { P, V, H } from "./components";
const cfg = { speed: 2, list: [1] }; ${top}
export const S = defineSystem("S", () => {
  ${query}
  onUpdate(async () => {
    ${outer}${braces ? " {" : ""}
      ${body}
    ${braces ? "}" : ""}
  });
});
`;
}

const FOR = "for (let i = 0; i < chunk.count; i++)";
/** A row loop whose statement sits one line under the `for`. */
const loop = (statement: string, head = FOR): string => `${head} {\n        ${statement}\n      }`;
const HIT = "chunk.get(P).x[i]";

const COPY = "copy it to a const before the loop.";
const CALL = "call a function that returns the value, and use the result in the loop.";
const TAKE_OUT = "take it out of the row loop.";
const OUTER = 'write "for (const chunk of q)".';
const DIRECT = 'write the row loop as a "for" placed directly in the chunk loop body.';
const WRITE_GET = "write chunk.get(P).";
const object = (src: string, line = 10): string => `line ${line}, "${src}" is read from an object.`;
const perRow = (src: string): string =>
  `line 10, "${src}" is read from an object, and it can differ from row to row.`;

/** A refused source, its one warning, and the source with the quoted fix applied. */
interface Case {
  readonly source: string;
  readonly why: string;
  readonly fix: string;
  readonly fixed: string;
  readonly at?: number;
}

async function check(cases: readonly Case[]): Promise<void> {
  for (const { source, why, fix, fixed, at = 9 } of cases) {
    expect((await run(source)).warnings, source).toEqual([{ at, why, fix }]);
    const after = await run(fixed);
    expect(after.warnings, fixed).toEqual([]);
    expect(after.code, fixed).toContain("_gwen_c0");
  }
}

afterEach(() => {
  vi.unstubAllEnvs();
});

it("warns", async () => {
  const source = sys(`${loop(`${HIT} = cfg.speed;`)}
      if (cfg.speed) {
        ${loop(`${HIT} = 1;`)}
      }
      while (chunk.count < 0) chunk.get(P).x[0] = 1;`);
  const on = await run(source);
  expect(on.warnings).toEqual([
    { at: 9, why: object("cfg.speed"), fix: COPY },
    { at: 13, why: 'line 12, "if (cfg.speed)" holds the row loop.', fix: DIRECT },
    {
      at: 17,
      why: 'line 17, "while (chunk.count < 0) chunk.get(P).x[0] = 1" is not a "for" loop.',
      fix: DIRECT,
    },
  ]);
  expect(on.code).toBe((await run(source, false)).code);
});

it("fixes", async () => {
  const member = (src: string): Case => ({
    source: sys(loop(`${HIT} = ${src};`)),
    why: object(src),
    fix: COPY,
    fixed: sys(`const s = ${src};\n      ${loop(`${HIT} = s;`)}`),
  });
  const varying = (src: string, call: string, before = "", quoted = src): Case => ({
    source: sys(loop(`${before}${HIT} = ${src};`)),
    why: perRow(quoted),
    fix: CALL,
    fixed: sys(loop(`${before.replace("foo(i)", "xOf(i)")}${HIT} = ${call};`)),
  });
  const alias = (declared: string): Case => ({
    source: sys(loop(`${declared} pos = chunk.get(P); pos.x[i] = chunk.get(V).x[i];`)),
    why: `line 10, "pos.x[i]" goes through "pos", which is declared with "${declared}".`,
    fix: 'declare "pos" with const.',
    fixed: sys(loop("const pos = chunk.get(P); pos.x[i] = chunk.get(V).x[i];")),
  });
  await check([
    member("cfg.speed"),
    member("this.x"),
    member("cfg.list[cfg.speed]"),
    {
      source: sys(loop(`${HIT} = foo().x;`)),
      why: 'line 10, "foo().x" is read from the value of a call.',
      fix: 'write "const x = foo().x" before the loop.',
      fixed: sys(`const x = foo().x;\n      ${loop(`${HIT} = x;`)}`),
    },
    varying("speeds[i]", "speedOf(i)"),
    varying("r.x", "r", "const r = foo(i); "),
    varying("foo(i).x", "xOf(i)"),
    {
      source: sys(loop(`${HIT} = cfg.list[k]; k++;`)).replace("cfg.list[k]", "speeds[k]"),
      why: perRow("speeds[k]"),
      fix: CALL,
      fixed: sys(loop(`${HIT} = speedOf(k); k++;`)),
    },
    alias("let"),
    alias("var"),
  ]);
});

it("construct", async () => {
  const cases = [
    ["await load();", "await load()", "an await"],
    ["foo(await load());", "await load()", "an await"],
    ["const f = () => i;", "() => i", "a function"],
    ["try { f(); } catch {}", "try { f(); } catch {}", '"try"'],
    ["new Vec(i);", "new Vec(i)", '"new"'],
    ["const t = `${i}`;", "`${i}`", "a template string"],
    ["const { a } = cfg;", "const { a } = cfg", "a destructuring"],
    ["while (i < 0) i++;", "while (i < 0) i++", 'a "while" loop'],
    ["for (const e of list) i++;", "for (const e of list) i++", 'a "for...of" loop'],
    ["cfg.speed = i;", "cfg.speed = i", "a write to an object"],
    ["cfg.speed++;", "cfg.speed++", "a write to an object"],
    ["q = i;", "q = i", 'a write to "q"'],
  ] as const;
  for (const [statement, src, name] of cases) {
    const found = await run(sys(loop(`${statement} ${HIT} = 1;`)));
    expect(found.warnings, statement).toEqual([
      { at: 9, why: `line 10, "${src}" is ${name}, which the hoist does not read.`, fix: TAKE_OUT },
    ]);
  }
});

it("reasons", async () => {
  const ok = loop(`${HIT} = 1;`);
  const outer = (head: string, why: string): Case => ({
    source: sys(ok, { outer: head }),
    why: `line 8, "${head}" ${why}.`,
    fix: OUTER,
    fixed: sys(ok),
    at: 9,
  });
  const byName = 'write "useQuery([A, B])" with one array of plain definition names.';
  const def = (
    get: string,
    why: string,
    fix: string,
    fixed = sys(ok),
    shape: Shape = {},
  ): Case => ({
    source: sys(loop(`${get}.x[i] = 1;`), shape),
    why: `line 10, "${get}" ${why}.`,
    fix,
    fixed,
  });
  const spin = loop("chunk.get(Spin).x[i] = 1;");
  await check([
    outer("for (let chunk of q)", "does not declare the chunk with const"),
    outer("for await (const chunk of q)", "is a for await loop"),
    {
      source: sys(ok, { query: "const q = useQuery([P, ...[V]]);" }),
      why: 'line 6, "const q = useQuery([P, ...[V]])" does not list the definitions by name.',
      fix: byName,
      fixed: sys(ok),
    },
    {
      source: sys(ok, { query: "", top: "const q = useQuery([P, V]);" }),
      why: 'line 4, "const q = useQuery([P, V])" is not declared directly in the system or actor function.',
      fix: "declare the query as a statement of that function.",
      fixed: sys(ok),
    },
    {
      source: sys(
        `let n = 0;\n      ${loop("chunk.get(P).x[n++] = 1;", "while (n < chunk.count)")}`,
      ),
      why: 'line 10, "while (n < chunk.count)" is not a "for" loop.',
      fix: DIRECT,
      fixed: sys(ok),
      at: 10,
    },
    {
      source: sys(ok, { braces: false }),
      why: 'line 8, "for (const chunk of q)" has no braces around the row loop.',
      fix: "add { } around the body of the chunk loop.",
      fixed: sys(ok),
    },
    def(
      "chunk.get(ns.P)",
      "does not pass a plain definition name",
      "import the definition by name, list it in useQuery and pass that name.",
    ),
    def(
      "chunk.get(H)",
      'uses "H", which is not in the useQuery array',
      'add "H" to the useQuery array.',
      sys(loop("chunk.get(H).x[i] = 1;"), { query: "const q = useQuery([P, V, H]);" }),
    ),
    def(
      "chunk.get(Spin)",
      'uses "Spin", which is not an import or a module const',
      'declare "Spin" with const at module level, or import it.',
      sys(spin, { top: "const Spin = P;", query: "const q = useQuery([P, Spin]);" }),
      { top: "let Spin = P;", query: "const q = useQuery([P, Spin]);" },
    ),
    def("chunk.get?.(P)", 'uses "?."', WRITE_GET),
    def("chunk?.get(P)", 'uses "?."', WRITE_GET),
    def("chunk.get(P, V)", "does not pass exactly one definition", WRITE_GET),
  ]);
});

it("order", async () => {
  const bad = "const q = useQuery([P, ...[V]]);";
  const member = `${HIT} = cfg.speed;`;
  const slow = "while (chunk.count < 0)";
  const first = async (source: string): Promise<string> =>
    (await run(source)).warnings.map((warning) => warning.why).join("\n");
  const cases: ReadonlyArray<readonly [string, string]> = [
    [sys(loop(member), { query: bad, outer: "for (let chunk of q)" }), "with const"],
    [sys(loop(member, slow), { query: bad }), "by name"],
    [sys(loop("chunk.get(ns.P).x[0] = 1;", slow)), 'is not a "for" loop'],
    [sys(loop(`${member} chunk.get(ns.P).x[i] = 1;`)), "plain definition name"],
    [sys(loop(`chunk.get(P, V).x[i] = chunk.get(ns.P).x[i];`)), "exactly one definition"],
    [sys(loop(`${member} const v = new V();`)), '"cfg.speed" is read'],
    [sys(loop(`${member} foo(await load());`)), '"cfg.speed" is read'],
    [sys(loop(`foo(await load()); ${member}`)), '"await load()" is an await'],
  ];
  for (const [source, part] of cases) expect(await first(source), source).toContain(part);
});

it("opt out", async () => {
  const off = "// @gwen-no-optimize\n      ";
  const ok = loop(`${HIT} = cfg.speed;`);
  const under = `if (cfg.speed) {\n        ${ok}\n      }`;
  expect((await run(sys(ok))).warnings).toHaveLength(1);
  const silent = [
    sys(`${off}${ok}`),
    sys(loop(`${off}${HIT} = cfg.speed;`)),
    sys(`${off}${under}`),
    sys(`if (cfg.speed) {\n        ${off}${ok}\n      }`),
    sys(`${off}${ok}`, { outer: "for (let chunk of q)" }),
    sys(loop(`${off}${HIT} = 1;`), { outer: "for (let chunk of q)" }),
    sys(`${off}${ok}`, { query: "const q = useQuery([P, ...[V]]);" }),
    sys(`${off}${ok}`, { outer: `${off}for (const chunk of q)` }),
    `${off}\n${sys(ok)}`,
  ];
  for (const source of silent) expect((await run(source)).warnings, source).toEqual([]);
  expect((await run(sys(ok), false)).warnings).toEqual([]);
});

it("quiet", async () => {
  const refused = "const s = cfg.speed;";
  const read = `Math.sin(chunk.get(P).x[i]); ${refused}`;
  expect((await run(sys(loop(read)))).warnings).toHaveLength(1);
  const silent = [
    sys(`const pos = chunk.get(P);\n      ${loop(`pos.x[i] = cfg.speed;`)}`),
    sys(loop(refused, "for (let i = chunk.get(P).x[0]; i < chunk.count; i++)")),
    sys(loop(`track(chunk.get(P).x[i]); ${refused}`)),
    sys(loop(`const chunk = other; chunk.get(P).x[i] = cfg.speed;`)),
    sys(`chunk.get(P).x[0] = cfg.speed;`),
    sys(loop(read), { top: "const m = new Map();", outer: "for (const chunk of m)" }),
    sys(loop(read), { query: "let q = useQuery([P, V]);" }),
  ];
  for (const source of silent) expect((await run(source)).warnings, source).toEqual([]);
  const hoisted = await run(
    sys(`${loop(`${HIT} = 1;`)}\n      ${loop(`emit(i); chunk.get(V).x[i] = 1;`)}`),
  );
  expect(hoisted.code).toContain("??= chunk.get(V)");
  expect((await run(hoisted.code)).warnings).toEqual([]);
});

it("prod", async () => {
  const source = sys(loop(`${HIT} = cfg.speed;`));
  vi.stubEnv("NODE_ENV", "development");
  expect((await run(source)).warnings).toHaveLength(1);
  vi.stubEnv("NODE_ENV", "production");
  expect((await run(source)).warnings).toEqual([]);
});

it("once", async () => {
  const one = loop(`${HIT} = cfg.speed;`);
  const source = sys(one);
  const transform = await open(plugin());
  const count = async (next: string): Promise<number> => (await transform(next)).warnings.length;
  expect(await count(source)).toBe(1);
  expect(await count(source)).toBe(0);
  expect(await count(`\n${source}`)).toBe(0);
  expect(await count(sys(loop(`${HIT} += cfg.speed;`)))).toBe(1);
  const query = (tail: string): string =>
    sys(one, { query: `const q = useQuery([P, ...${tail}]);` });
  expect(await count(query("[V]"))).toBe(1);
  expect(await count(query("[H]"))).toBe(1);
  const twice = sys(`${one}\n      ${one}`);
  expect((await transform(twice)).warnings.map((warning) => warning.at)).toEqual([9, 12]);
  expect(await count(twice)).toBe(0);
  expect((await run(source)).warnings).toHaveLength(1);

  const thrower = createTransformPipeline({ units: [...BUILT_IN_UNITS, ...OPTIMIZER_UNITS] });
  thrower.api.register({
    name: "gwen:test-throw",
    run(_program, ctx) {
      if (ctx.code.includes("BOOM")) throw new Error("boom");
      return [];
    },
  });
  const later = await open(thrower);
  await expect(later(`${source}// BOOM`)).rejects.toThrow("gwen:test-throw");
  expect((await later(source)).warnings).toHaveLength(1);
});

function sources(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.name === "node_modules" || entry.name === "dist") return [];
    if (entry.isDirectory()) return sources(path);
    return entry.name.endsWith(".ts") && entry.name !== "output.ts" ? [path] : [];
  });
}

it("examples", async () => {
  const transform = await open(plugin());
  expect((await transform(sys(loop(`${HIT} = cfg.speed;`)))).warnings).toHaveLength(1);
  const files = [
    ...sources(join(repoRoot, "examples")),
    ...sources(join(packageRoot, "tests/fixtures/hoist-chunk-columns")),
    join(packageRoot, "tests/fixtures/pipeline-app/src/systems/move.ts"),
  ];
  expect(files.length).toBeGreaterThan(20);
  const warned: string[] = [];
  let hoisted = 0;
  for (const file of files) {
    const found = await transform(readFileSync(file, "utf8"), file);
    if (found.code.includes("_gwen_c0")) hoisted += 1;
    if (found.warnings.length > 0) warned.push(file);
  }
  expect(warned).toEqual([]);
  expect(hoisted).toBeGreaterThan(10);
});

it("pages", () => {
  const pages = ["advanced/build-pipeline.md", "advanced/performance.md", "api/vite.md"];
  for (const page of pages.flatMap((name) => [`docs/${name}`, `docs/fr/${name}`])) {
    const text = readFileSync(join(repoRoot, page), "utf8");
    expect(text, page).toContain(CODE);
    expect(text, page).not.toContain("the build does not warn");
    expect(text, page).not.toContain("le build n'avertit pas");
  }
  const rule = (page: string): string => readFileSync(join(repoRoot, page), "utf8");
  expect(rule("docs/advanced/build-pipeline.md")).toContain("does not inspect gives no warning");
  expect(rule("docs/fr/advanced/build-pipeline.md")).toContain("n'inspecte pas ne donne aucun");
});
