/**
 * `gwen:hoist-chunk-columns` on row loops whose calls are whole statements (gwen#1739). A call
 * that runs user or engine code resets every column local, and the next read takes the column
 * again. The golden `tests/fixtures/hoist-chunk-columns/calls-rules` is also compared byte for
 * byte by `tests/transform-pipeline/fixtures.test.ts`.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { expect, it } from "vitest";
import { BUILT_IN_UNITS } from "../../src/pipeline/registry.js";
import type { GwenSourceTransform } from "../../src/pipeline/types.js";
import { analyse } from "../../src/transforms/hoist-chunk-columns.js";
import { resolveRelativeId, runPipeline } from "../transform-pipeline/helpers.js";

const packageRoot = fileURLToPath(new URL("../../", import.meta.url));
const casesRoot = new URL("../fixtures/hoist-chunk-columns/", import.meta.url);
const AUTO_IMPORTS = ["defineSystem", "onUpdate", "useQuery"].map((name) => ({
  name,
  from: "@gwenjs/core/system",
}));

function golden(name: string, file: "input" | "output"): string {
  return readFileSync(new URL(`${name}/${file}.ts`, casesRoot), "utf8");
}

/** The module the pipeline writes, and one `P#:line` per loop the unit reports. */
async function transform(source: string): Promise<{ code: string; skips: string[] }> {
  const skips: string[] = [];
  const unit: GwenSourceTransform = {
    name: "gwen:hoist-chunk-columns",
    run(program, ctx) {
      const found = analyse(program, ctx);
      for (const skip of found.skips) {
        skips.push(`${skip.precondition}:${ctx.code.slice(0, skip.start).split("\n").length}`);
      }
      return found.edits;
    },
  };
  const result = await runPipeline(source, {
    id: fileURLToPath(new URL("inline/input.ts", casesRoot)),
    root: packageRoot,
    resolveId: resolveRelativeId,
    autoImports: AUTO_IMPORTS,
    units: [...BUILT_IN_UNITS, unit],
  });
  return { code: result?.code ?? source, skips };
}

/** One row loop per body, from line 6 on, and no import line: the module runs as a script. */
function system(bodies: readonly string[], callback = "() =>"): string {
  const loops = bodies.map(
    (body) => `      for (let i = 0; i < chunk.count; i++) {\n        ${body}\n      }\n`,
  );
  return `const Position = {};
const S = defineSystem("S", () => {
  const q = useQuery([Position]);
  onUpdate(${callback} {
    for (const chunk of q) {
${loops.join("")}    }
  });
});
`;
}

/** One frame over a chunk of three rows. `emit` releases the query: `get` then throws. */
function frame(code: string): { x: number[]; reads: number; released: boolean } {
  const x = [0, 0, 0];
  let reads = 0;
  let released = false;
  let update = (): void => {};
  const chunk = {
    count: x.length,
    get: () => {
      if (released) throw new Error("released");
      reads += 1;
      return { x };
    },
  };
  runInNewContext(code, {
    defineSystem: (_name: string, setup: () => void) => setup(),
    onUpdate: (callback: () => void) => {
      update = callback;
    },
    useQuery: () => [chunk],
    emit: () => {
      released = true;
    },
  });
  update();
  return { x: [...x], reads, released };
}

const RESET = "_gwen_c0 = _gwen_c1 = undefined";

it("rare emit resets", async () => {
  const { code } = await transform(golden("calls-rules", "input"));
  expect(code).toContain("let _gwen_c0;\n      let _gwen_c1;\n      for (");
  expect(code).toContain("const pos = (_gwen_c0 ??= chunk.get(Position));\n");
  expect(code).toContain(`if (i === 0) emit("far", i), ${RESET};\n`);
  expect(code).toContain(`        audio.current?.play(i), ${RESET};\n`);
});

it("call keeps its text", async () => {
  const { code } = await transform(golden("calls-rules", "input"));
  expect(code).toContain(`sound.tap(chunk.get(Velocity).vx[i]), ${RESET};\n`);
  const inside = await transform(system(["emit(chunk.get(Position).x[i]);"]));
  expect(inside.code).toContain("\n        emit(chunk.get(Position).x[i]);\n");
  expect(inside.code).not.toContain("_gwen_c");
  expect(inside.skips).toEqual([]);
});

it("semicolon before parenthesis", async () => {
  const body = [
    "emit(i)",
    "chunk.get(Position).x[i]++",
    "if (i > 1) chunk.get(Position).x[i] = 1",
    "else chunk.get(Position).x[i] = 2",
    "for (let n = 0; n < 2; n++) chunk.get(Position).x[i] += n",
  ];
  const { code } = await transform(system([body.join("\n        ")]));
  const read = "(_gwen_c0 ??= chunk.get(Position)).x[i]";
  const written = [
    "emit(i), _gwen_c0 = undefined",
    `;${read}++`,
    `if (i > 1) ${read} = 1`,
    `else ${read} = 2`,
    `for (let n = 0; n < 2; n++) ${read} += n`,
  ];
  expect(code).toContain(written.join("\n        "));
});

it("second run is idle", async () => {
  const output = golden("calls-rules", "output");
  expect(await transform(output)).toEqual({ code: output, skips: [] });
});

it("refused calls stay", async () => {
  const calls = ["if (emit(i)) i++;", "emit(await i);", "emit(yield i);", 'emit(eval("i"));'];
  const bodies = ["emit(i);", ...calls, "destroyEntity(i);"].map(
    (call) => `${call} chunk.get(Position).x[i] = 0;`,
  );
  const { code, skips } = await transform(system(bodies, "async function* ()"));
  expect(skips).toEqual(["P5:9", "P5:12", "P5:15", "P5:18", "P6:21"]);
  expect(code).toContain("emit(i), _gwen_c0 = undefined;");
  for (const body of bodies.slice(1)) expect(code).toContain(body);
});

it("directive keeps an emit loop", async () => {
  const kept = "// @gwen-no-optimize\n        emit(2); chunk.get(Position).x[i] = 2;";
  const { code, skips } = await transform(system(["emit(1); chunk.get(Position).x[i] = 1;", kept]));
  expect(skips).toEqual(["P7:9"]);
  expect(code).toContain("emit(1), _gwen_c0 = undefined;");
  expect(code).toContain(kept);
});

it("late release does not throw", async () => {
  const last = system(["chunk.get(Position).x[i] += 1;\n        if (i === 2) emit(i);"]);
  expect(frame(last)).toEqual({ x: [1, 1, 1], reads: 3, released: true });
  const hoisted = await transform(last);
  expect(frame(hoisted.code)).toEqual({ x: [1, 1, 1], reads: 1, released: true });
  // Released by an earlier loop: the next one reads nothing before it starts.
  const rare =
    "if (i > 9) {\n          chunk.get(Position).x[i] += 1;\n          emit(i);\n        }";
  const { code } = await transform(system(["if (i === 2) emit(i);", rare]));
  expect(code).toContain("let _gwen_c0;\n      for (");
  expect(frame(code)).toEqual({ x: [0, 0, 0], reads: 0, released: true });
});

it("docs show an emit hoist", () => {
  for (const page of ["advanced/build-pipeline.md", "fr/advanced/build-pipeline.md"]) {
    const text = readFileSync(new URL(`../../../../docs/${page}`, import.meta.url), "utf8");
    const section = text.split("{#hoisting-column-lookups}")[1]?.split("{#skipped-loops}")[0];
    expect(section, page).toContain('emit("');
    expect(section, page).toContain(RESET);
  }
});
