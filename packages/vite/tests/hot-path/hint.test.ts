/**
 * `gwen:hoist-chunk-columns` warns `VITE:CHUNK_LOOP_NOT_HOISTED` for a row loop that it refuses
 * with P3 or P5 while its rows read `chunk.get(Def)`, with the refused line, a reason and a fix.
 * Every case goes through the real `gwenVitePlugin` pipeline and reads what Vite is asked to warn.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin, PluginOption } from "vite";
import { afterEach, expect, it, vi } from "vitest";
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

const HIT = "chunk.get(P).x[i]";
const loop = (statement: string, head = "for (let i = 0; i < chunk.count; i++)"): string =>
  `${head} {\n        ${statement}\n      }`;

/** A system whose chunk loop body starts at line 9. `top` is added to line 4. */
function sys(body: string, { top = "", outer = "for (const chunk of q)" } = {}): string {
  return `import { defineSystem, onUpdate, useQuery } from "@gwenjs/core/system";
import * as ns from "./components";
import { P, V, H } from "./components";
const cfg = { speed: 2, list: [1] }; ${top}
export const S = defineSystem("S", () => {
  const q = useQuery([P, V]);
  onUpdate(async () => {
    ${outer} {
      ${body}
    }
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
    expect(on.code, statement).toBe((await run(source, false)).code);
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

it("pages", () => {
  const pages = ["advanced/build-pipeline.md", "advanced/performance.md", "api/vite.md"];
  const languages = [
    ["docs", "P3 or P5", "silent", "does not warn"],
    ["docs/fr", "P3 ou P5", "silencieu", "n'avertit pas"],
  ] as const;
  for (const [root, which, others, old] of languages) {
    for (const page of pages.map((name) => `${root}/${name}`)) {
      const text = readFileSync(join(repoRoot, page), "utf8");
      const rules = text.split("\n").filter((line) => line.includes(CODE));
      expect(
        rules.some((line) => line.includes(which) && line.includes(others)),
        page,
      ).toBe(true);
      expect(text, page).not.toContain(old);
    }
  }
});
