/**
 * `gwen:hoist-chunk-columns` warns `VITE:CHUNK_LOOP_NOT_HOISTED` for a row loop that it refuses
 * with P1 to P5 while its rows read `chunk.get(Def)`, with the refused line, a reason and a fix,
 * once per loop on one pipeline. Every case goes through the real `gwenVitePlugin` pipeline and reads what Vite is asked to warn.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { GwenSourceTransform as KitSourceTransform } from "@gwenjs/schema";
import { createLogger, type Logger, type Plugin, type PluginOption } from "vite";
import { afterEach, expect, it, vi } from "vitest";
import { BUILT_IN_UNITS } from "../../src/pipeline/registry.js";
import {
  createTransformPipeline,
  type GwenTransformPipelineApi,
} from "../../src/pipeline/transform-pipeline.js";
import type { GwenSourceTransform } from "../../src/pipeline/types.js";
import { gwenVitePlugin } from "../../src/plugins/index.js";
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
  /** The code of every warning the host got, sorted. */
  readonly codes: readonly string[];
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
async function open(plugin: Plugin | undefined, logger?: Logger) {
  if (plugin === undefined) throw new Error("no gwen:transform-pipeline");
  await preparePipeline(plugin, resolveRelativeId, packageRoot, undefined, logger);
  return async (source: string, id = ID): Promise<Outcome> => {
    const logs: unknown[] = [];
    const result = await applyTransform(plugin, source, id, resolveRelativeId, (log) =>
      logs.push(log),
    );
    const warnings = logs.map(read).filter((warning) => warning !== null);
    const codes = logs.map(codeOf).sort();
    return { code: result?.code ?? source, warnings, codes };
  };
}

function codeOf(log: unknown): string {
  return typeof log === "object" && log !== null && "code" in log ? String(log.code) : "";
}

/** The number of loop hints of each source, in turn, on one pipeline. */
async function counts(transform: Awaited<ReturnType<typeof open>>, ...sources: string[]) {
  const found: number[] = [];
  for (const source of sources) found.push((await transform(source)).warnings.length);
  return found;
}

const plugin = (optimizer = true) => findPipeline(gwenVitePlugin({ optimizer }));

async function run(source: string, optimizer = true): Promise<Outcome> {
  return (await open(plugin(optimizer)))(source);
}

/** `source` through the built-in units alone: the code the unit must leave as is. */
async function builtInsOnly(source: string): Promise<Outcome> {
  return (await open(createTransformPipeline({ units: BUILT_IN_UNITS })))(source);
}

const HIT = "chunk.get(P).x[i]";
const loop = (statement: string, head = "for (let i = 0; i < chunk.count; i++)"): string =>
  `${head} {\n        ${statement}\n      }`;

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

const P3 = {
  reason: "is not a column read the hoist can move",
  fix:
    'call get on the loop\'s "chunk" only as chunk.get(Def), with Def in the useQuery array and ' +
    'an import or a module const, and rename any other "chunk"; or put "// @gwen-no-optimize" above the loop.',
};
const P5 = {
  reason: "is not a form the hoist reads in a row loop",
  fix:
    "write the loop without it (for example, read a value before the loop, or move the work into " +
    'a function that the loop calls), or put "// @gwen-no-optimize" above the loop.',
};

afterEach(() => {
  vi.unstubAllEnvs();
});

it("warns", async () => {
  const short = `new A("${"x".repeat(51)}")`;
  const long = `new A("${"x".repeat(52)}")`;
  const cases = [
    [P5, `${HIT} = 1; const o = {\n a: 1 };`, "{ a: 1 }"],
    [P5, `${HIT} = 1; do {\n i++;\n } while (i < 0);`, "do { i++; } while (i < 0)"],
    [P5, `${HIT} = 1; ${short};`, short],
    [P5, `${HIT} = 1; ${long};`, `${long.slice(0, 57)}...`],
    [P5, `${HIT} = 1; if (i > 0) return;`, "return"],
    [P5, `${HIT} = 1; rows: for (;;) break rows;`, "rows: for (;;) break rows"],
    [P5, `${HIT} = cfg.speed;`, "cfg.speed"],
    [P5, `await load(); ${HIT} = 1;`, "await load()"],
    [P5, `cfg.speed = ${HIT};`, `cfg.speed = ${HIT}`],
    [P5, `const v = chunk?.get(P).x[i];`, "chunk?.get(P).x[i]"],
    [P5, `${HIT} = cfg.list[cfg.speed];`, "cfg.list[cfg.speed]"],
    [P5, `cfg.list[cfg.speed] = ${HIT};`, `cfg.list[cfg.speed] = ${HIT}`],
    [P5, `${HIT} = cfg.speed; foo(await load());`, "cfg.speed"],
    [P5, `foo(await load()); ${HIT} = cfg.speed;`, "await load()"],
    [P3, `const v = chunk.get(ns.P).x[i];`, "chunk.get(ns.P)"],
    [P3, `const v = chunk.get(H).x[i];`, "chunk.get(H)"],
    [P3, `const v = chunk.get?.(P).x[i];`, "chunk.get?.(P)"],
    [P3, `const v = chunk.get(P, V).x[i];`, "chunk.get(P, V)"],
    [P3, `${HIT} = cfg.speed; const v = chunk.get(ns.P).x[i];`, "chunk.get(ns.P)"],
  ] as const;
  for (const [{ reason, fix }, statement, quoted] of cases) {
    const source = sys(loop(statement));
    const on = await run(source);
    expect(on.warnings, statement).toEqual([
      { at: 9, why: `line 10, "${quoted}" ${reason}.`, fix },
    ]);
    expect(on.code, statement).toBe((await builtInsOnly(source)).code);
  }
});

it("opt out", async () => {
  const off = "// @gwen-no-optimize\n      ";
  const refused = loop(`${HIT} = cfg.speed;`);
  expect((await run(sys(refused))).warnings).toHaveLength(1);
  const silent = [
    sys(`${off}${refused}`),
    sys(loop(`${off}${HIT} = cfg.speed;`)),
    sys(refused, { outer: `${off}for (const chunk of q)` }),
    sys(refused, { outer: `for (const chunk of q) ${off}` }),
    `${off}\n${sys(refused)}`,
  ];
  for (const source of silent) expect((await run(source)).warnings, source).toEqual([]);
  expect((await run(sys(refused), false)).warnings).toEqual([]);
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

it("told once", async () => {
  const source = sys(loop(`${HIT} = cfg.speed;`));
  const moved = `// moved\n\n${sys(`const a = 1;\n      ${loop(`${HIT} = cfg.speed;`)}`)}`;
  expect(await counts(await open(plugin()), source, source, moved)).toEqual([1, 0, 0]);
});

it("told again", async () => {
  const speed = sys(loop(`${HIT} = cfg.speed;`));
  const list = sys(loop(`${HIT} = cfg.list;`));
  const fixed = sys(loop(`${HIT} = 1;`));
  const changed = await counts(await open(plugin()), speed, speed, list, list, fixed, list);
  expect(changed).toEqual([1, 0, 1, 0, 0, 1]);
  // Only the quoted query changes, after the 60 characters of the quote.
  const names = "ns.P, ns.V, ns.H, ".repeat(3);
  const long = (last: string): string =>
    sys(loop(`${HIT} = 1;`), { query: `const q = useQuery([${names}${last}]);` });
  const query = await counts(await open(plugin()), long("P"), long("P"), long("V"));
  expect(query).toEqual([1, 0, 1]);
  // P1 quotes the chunk loop head: an edit beside the row loop is not a change.
  const head = (before: string): string =>
    sys(`${before}\n      ${loop(`${HIT} = 1;`)}`, { outer: "for (let chunk of q)" });
  const beside = await counts(await open(plugin()), head("cfg.speed;"), head("cfg.list;"));
  expect(beside).toEqual([1, 0]);
});

it("counted per loop", async () => {
  const one = loop(`${HIT} = cfg.speed;`);
  const twice = sys(`${one}\n      ${one}`);
  const thrice = sys(`${one}\n      ${one}\n      ${one}`);
  const transform = await open(plugin());
  expect(await counts(transform, twice, twice, thrice, thrice)).toEqual([2, 0, 1, 0]);
  const other = await transform(twice, join(packageRoot, "tests/fixtures/other.ts"));
  expect(other.warnings).toHaveLength(2);
});

/** Edits one range twice in a source that holds `// clash`: `applyEdits` throws. */
const clash: GwenSourceTransform = {
  name: "gwen:test-clash",
  run: (_program, ctx) =>
    ctx.code.includes("// clash")
      ? [
          { kind: "overwrite", start: 0, end: 2, text: "" },
          { kind: "overwrite", start: 1, end: 3, text: "" },
        ]
      : [],
};

it("failed transform", async () => {
  const pipeline = plugin();
  const api: GwenTransformPipelineApi = pipeline?.api;
  api.register(clash);
  const transform = await open(pipeline);
  const source = sys(loop(`${HIT} = cfg.speed;`));
  const clashed = `${source}// clash\n`;
  await expect(transform(clashed)).rejects.toThrow("edit the same range");
  expect(await counts(transform, source, source)).toEqual([1, 0]);
  await expect(transform(clashed)).rejects.toThrow("edit the same range");
  await expect(transform(`${source}const = ;`)).rejects.toThrow();
  expect(await counts(transform, source)).toEqual([0]);
});

const note: KitSourceTransform = {
  name: "tint:note",
  run: (_ast, context) => {
    context.warn("TINT:NOTE", { start: 0, end: 1 }, "seen");
    return [];
  },
};

it("instances and other codes", async () => {
  const source = sys(`useQuery([H]);\n      ${loop(`${HIT} = cfg.speed;`)}`);
  const noted = async () => {
    const pipeline = plugin();
    const api: GwenTransformPipelineApi = pipeline?.api;
    api.registerKit(note);
    return open(pipeline);
  };
  const others = ["TINT:NOTE", "VITE:HOT_PATH_LOOKUP"];
  const all = ["TINT:NOTE", CODE, "VITE:HOT_PATH_LOOKUP"];
  const transform = await noted();
  expect((await transform(source)).codes).toEqual(all);
  expect((await transform(source)).codes).toEqual(others);
  expect((await (await noted())(source)).codes).toEqual(all);
});

const OPT_OUT = 'or put "// @gwen-no-optimize" above the loop.';
/** A row loop on one line. */
const ROW = `for (let i = 0; i < 1; i++) ${HIT} = 1;`;

it("P1 chunk loops", async () => {
  const fix = `write "for (const chunk of q)", ${OPT_OUT}`;
  const heads = [
    ["for (let chunk of q)", "for (let chunk of q)"],
    ["for (var chunk of q)", "for (var chunk of q)"],
    ["let chunk; for (chunk of q)", "for (chunk of q)"],
    ["for await (const chunk of q)", "for await (const chunk of q)"],
  ] as const;
  for (const [outer, quoted] of heads) {
    const source = sys(loop(`${HIT} = 1;`), { outer });
    const on = await run(source);
    const why = `line 8, "${quoted}" is not a plain "for (const chunk of q)" loop.`;
    expect(on.warnings, outer).toEqual([{ at: 9, why, fix }]);
    expect(on.code, outer).toBe((await builtInsOnly(source)).code);
  }
  const named = sys("for (let i = 0; i < part.count; i++) part.get(P).x[i] = 1;", {
    query: "const all = useQuery([P]);",
    outer: "for (let part of all)",
  });
  expect((await run(named)).warnings).toEqual([
    {
      at: 9,
      why:
        '[GWEN] The row loop reads part.get() on every row: line 8, "for (let part of all)" ' +
        'is not a plain "for (const part of all)" loop.',
      fix: `write "for (const part of all)", ${OPT_OUT}`,
    },
  ]);
});

it("P2 queries", async () => {
  const inline = "const r = useQuery([P]);";
  const cases = [
    [{ query: "", top: "const q = useQuery([P, V]);" }, 4, "const q = useQuery([P, V])", "q"],
    [{ outer: `${inline} for (const chunk of r)` }, 8, "const r = useQuery([P])", "r"],
    [{ query: "const q = useQuery(DEFS);" }, 6, "const q = useQuery(DEFS)", "q"],
    [{ query: "const q = useQuery([]);" }, 6, "const q = useQuery([])", "q"],
    [{ query: "const q = useQuery([ns.P]);" }, 6, "const q = useQuery([ns.P])", "q"],
    [{ query: "const q = useQuery([P, ...H]);" }, 6, "const q = useQuery([P, ...H])", "q"],
  ] as const;
  for (const [shape, line, quoted, name] of cases) {
    const source = sys(loop(`${HIT} = 1;`), shape);
    const on = await run(source);
    const why = `line ${line}, "${quoted}" is not a query the hoist can read.`;
    const fix =
      `declare "${name}" directly in the system or actor function as useQuery([A, B]), ` +
      `with plain names, ${OPT_OUT}`;
    expect(on.warnings, quoted).toEqual([{ at: 9, why, fix }]);
    expect(on.code, quoted).toBe((await builtInsOnly(source)).code);
  }
});

it("P4 row loops", async () => {
  const reason = 'is not a "for" directly in the braces of the chunk loop';
  const fix = `write it as a "for" directly in the braces of the chunk loop, ${OPT_OUT}`;
  const loops = [
    `while (i < 0) ${HIT} = 1;`,
    `do ${HIT} = 1; while (i < 0);`,
    "for (const e of cfg.list) chunk.get(P).x[e] = 1;",
    "for (const k in cfg) chunk.get(P).x[0] = 1;",
    `while (i < 0) for (;;) ${HIT} = 1;`,
  ];
  const quote = (row: string): string => `"${row.replace(/;$/, "")}" ${reason}.`;
  const cases = [
    ...loops.map((row) => ({ source: sys(row), at: 9, why: `line 9, ${quote(row)}` })),
    { source: sys(`if (cfg) {\n        ${ROW} }`), at: 10, why: `line 10, ${quote(ROW)}` },
    { source: sys(`if (cfg) ${ROW}`), at: 9, why: `line 9, ${quote(ROW)}` },
    { source: sys(`{ ${ROW} }`), at: 9, why: `line 9, ${quote(ROW)}` },
    { source: sys(ROW, { braces: false }), at: 9, why: `line 9, ${quote(ROW)}` },
  ];
  for (const { source, at, why } of cases) {
    const on = await run(source);
    expect(on.warnings, source).toEqual([{ at, why, fix }]);
    expect(on.code, source).toBe((await builtInsOnly(source)).code);
  }
  // Beside a direct `for`: that one is still hoisted, and the debug lines name it alone.
  const mixed = sys(`${loop(`${HIT} = 1;`)}
      if (cfg) ${ROW}
      ${loop(`${HIT} = cfg.speed;`)}`);
  const lines: string[] = [];
  const logger = createLogger("silent");
  logger.info = (line) => {
    lines.push(line);
  };
  const debugged = findPipeline(gwenVitePlugin({ optimizer: { debug: true } }));
  const on = await (await open(debugged, logger))(mixed);
  expect(on.warnings.map((warning) => warning.at)).toEqual([12, 13]);
  expect(on.warnings[0]?.why).toBe(`line 12, ${quote(ROW)}`);
  expect(on.code).toContain("const _gwen_c0 = chunk.get(P);");
  expect(on.code).toContain(`if (cfg) ${ROW}`);
  expect(lines).toEqual(["[gwen:hot-path] skip tests/fixtures/hint.ts:13 — P5"]);
});

it("quiet P1 P2 P4", async () => {
  const off = "// @gwen-no-optimize\n      ";
  const preconditions = [
    { shape: { outer: "for (let chunk of q)" }, head: undefined },
    { shape: { query: "const q = useQuery(DEFS);" }, head: undefined },
    { shape: {}, head: "while (i < 0)" },
  ];
  const silent: string[] = [];
  for (const { shape, head } of preconditions) {
    const row = loop(`${HIT} = 1;`, head);
    const source = sys(row, shape);
    expect((await run(source)).warnings, source).toHaveLength(1);
    expect((await run(source, false)).warnings, source).toEqual([]);
    vi.stubEnv("NODE_ENV", "production");
    expect((await run(source)).warnings, source).toEqual([]);
    vi.unstubAllEnvs();
    const outer = shape.outer ?? "for (const chunk of q)";
    const inner = `for (const other of r) ${row}`;
    silent.push(
      `${off}\n${source}`,
      source.replace("  onUpdate(", `  ${off}onUpdate(`),
      source.replace(outer, `${off}${outer}`),
      source.replace(`${outer} {`, `${outer} ${off}{`),
      source.replace("const q", `${off}const q`),
      sys(`${off}${row}`, shape),
      sys(`${off}if (cfg) ${row}`, shape),
      sys(loop(`${off}${HIT} = 1;`, head), shape),
      sys(`const pos = chunk.get(P);\n      ${loop("pos.x[i] = 1;", head)}`, shape),
      sys(loop(`track(${HIT});`, head), shape),
      sys("for (const D of [P, V]) chunk.get(D).x[0] = 1;", shape),
      sys(loop("const D = P; chunk.get(D).x[i] = 1;", head), shape),
      sys(`const r = useQuery([V]);\n      ${inner}`, shape),
      sys(`const r = useQuery([V]);\n      ${loop(inner, head)}`, shape),
    );
  }
  const row = loop(`${HIT} = 1;`);
  // The output of the unit: `query-hoist` moved the array, and the P5 loop still reads.
  const written = await run(sys(`${row}\n      ${loop(`${HIT} = cfg.speed;`)}`));
  expect(written.code).toContain("useQuery(_gwen_q0)");
  silent.push(
    written.code,
    sys(row, { top: "const m = new Map();", outer: "for (let chunk of m)" }),
    sys(row, { outer: "for (let chunk of useQuery([P]))" }),
    sys(row, { query: "let q = useQuery([P, V]);", outer: "for (let chunk of q)" }),
    sys(row, { query: "const q = new Map();", outer: "for (let chunk of q)" }),
  );
  for (const source of silent) expect((await run(source)).warnings, source).toEqual([]);
});

it("hint pages", () => {
  const pages = ["advanced/build-pipeline.md", "advanced/performance.md", "api/vite.md"];
  const languages = [
    [
      "docs",
      "once per loop",
      "at each transform",
      "P3 or P5",
      ["`if`", "helper", "silent"],
      "Each transform of a module logs its own lookup warnings",
    ],
    [
      "docs/fr",
      "une fois par boucle",
      "à chaque transformation",
      "P3 ou P5",
      ["`if`", "auxiliaire", "silencieu"],
      "Chaque transformation d'un module journalise ses propres avertissements de recherche",
    ],
  ] as const;
  for (const [root, once, each, which, uninspected, lookups] of languages) {
    for (const page of [...pages, "api/errors.md"].map((name) => `${root}/${name}`)) {
      let text = readFileSync(join(repoRoot, page), "utf8");
      if (page.endsWith("errors.md")) {
        text = text.split(`### ${CODE} `)[1]?.split("\n### ")[0] ?? "";
      }
      expect(text, page).toContain(once);
      expect(text, page).not.toContain(each);
      expect(text, page).not.toContain(which);
    }
    const pipeline = readFileSync(join(repoRoot, root, "advanced/build-pipeline.md"), "utf8");
    const silent = pipeline.split("\n").some((line) => uninspected.every((w) => line.includes(w)));
    expect(silent, root).toBe(true);
    // Only the lookup warnings come back at each transform: the loop hint does not.
    expect(pipeline, root).toContain(lookups);
  }
});
