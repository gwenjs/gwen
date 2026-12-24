/**
 * `gwen:hoist-chunk-columns` on row loops with calls (gwen#1739). A call that runs user or
 * engine code resets every column local, and the next read takes the column again. A used call
 * value is held in a `_gwen_rN` local across that reset. The golden `tests/fixtures/hoist-chunk-columns/calls-rules` is also compared byte for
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

/** A call whose value is used, in the loop that holds the column `_gwen_cN` for one definition. */
function held(n: number, call: string, column = 0): string {
  return `(_gwen_r${n} = ${call}, _gwen_c${column} = undefined, _gwen_r${n})`;
}

/** A frame where `move` replaces the column by a copy plus 1, as a memory growth does. */
function moving(code: string): number[][] {
  let live = [0, 0, 0];
  const views = [live];
  let update = (): void => {};
  runInNewContext(code, {
    defineSystem: (_name: string, setup: () => void) => setup(),
    onUpdate: (callback: () => void) => {
      update = callback;
    },
    useQuery: () => [{ count: live.length, get: () => ({ x: live }) }],
    move: () => {
      live = live.map((value) => value + 1);
      views.push(live);
      return 10;
    },
  });
  update();
  return views;
}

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

it("await, yield, eval and a call object still refuse a call loop", async () => {
  const statements = ["emit(await i);", "emit(yield i);", 'emit(eval("i"));'];
  const used = [
    "if (emit(await i)) i++;",
    "if (emit(yield i)) i++;",
    'if (emit(eval("i"))) i++;',
    "i += emit(i).x;",
  ];
  const bodies = ["emit(i);", "if (emit(i)) i++;", ...statements, ...used].map(
    (call) => `${call} chunk.get(Position).x[i] = 0;`,
  );
  const { code, skips } = await transform(system(bodies, "async function* ()"));
  const refused = ["P5:12", "P5:15", "P5:18", "P5:21", "P5:24", "P5:27", "P5:30"];
  expect(skips).toEqual(refused);
  expect(code).toContain("emit(i), _gwen_c0 = undefined;");
  expect(code).toContain(`if (${held(0, "emit(i)", 1)}) i++;`);
  for (const body of bodies.slice(2)) expect(code).toContain(body);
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
  expect(frame(code)).toEqual({ x: [0, 0, 0], reads: 0, released: true });
  expect(code).toContain("let _gwen_c0;\n      for (");
});

it("docs show an emit hoist", () => {
  for (const page of ["advanced/build-pipeline.md", "fr/advanced/build-pipeline.md"]) {
    const text = readFileSync(new URL(`../../../../docs/${page}`, import.meta.url), "utf8");
    const section = text.split("{#hoisting-column-lookups}")[1]?.split("{#skipped-loops}")[0];
    expect(section, page).toContain('emit("');
    expect(section, page).toContain(RESET);
  }
});

it("a used value is held and resets the columns", async () => {
  const first = "if (isDead(i)) continue; const id = make(i); chunk.get(Position).x[i] = id;";
  const second =
    "for (let n = first(i); n < count(i); n = next(n)) chunk.get(Position).x[i] += n; const hit = audio.current?.play(i);";
  const { code, skips } = await transform(system([first, second]));
  expect(skips).toEqual([]);
  expect(code).toContain("let _gwen_c0;\n      let _gwen_r0;\n      let _gwen_r1;\n      for (");
  expect(code).toContain(
    `if (${held(0, "isDead(i)")}) continue; const id = ${held(1, "make(i)")};`,
  );
  expect(code).toContain(`let n = ${held(2, "first(i)", 1)}; n < ${held(3, "count(i)", 1)}; `);
  expect(code).toContain(`n = ${held(4, "next(n)", 1)}) (_gwen_c1 ??= chunk.get(Position)).x[i]`);
  expect(code).toContain(`const hit = ${held(5, "audio.current?.play(i)", 1)};`);
  const taken = system(["const _gwen_r0 = make(i); chunk.get(Position).x[i] = _gwen_r0;"]);
  expect((await transform(taken)).code).toContain(`const _gwen_r0 = ${held(1, "make(i)")};`);
});

it("a held value keeps the source read order", async () => {
  const at = "chunk.get(Position).x[i]";
  const source = system([`${at} = move(i); ${at} += move(i) + ${at} + move(i) + ${at};`]);
  const { code } = await transform(source);
  const read = `(_gwen_c0 ??= chunk.get(Position)).x[i]`;
  const [a, b, c] = [0, 1, 2].map((n) => held(n, "move(i)"));
  expect(code).toContain(`${read} = ${a}; ${read} += ${b} + ${read} + ${c} + ${read};`);
  const written = moving(source);
  expect(written.at(-1)).toEqual([9, 9, 9]);
  expect(moving(code)).toEqual(written);
});

it("entityId of the chunk runs no user code", async () => {
  const alone = await transform(system(["chunk.get(Position).x[i] = chunk.entityId(i);"]));
  expect(alone.skips).toEqual([]);
  expect(alone.code).toContain("const _gwen_c0 = chunk.get(Position);\n      for (");
  expect(alone.code).toContain("_gwen_c0.x[i] = chunk.entityId(i);");
  const bodies = [
    "emit(chunk.entityId(i)); chunk.get(Position).x[i] = chunk.entityId(i);",
    "chunk.get(Position).x[i] = chunk.entityId?.(i);",
    "chunk.get(Position).x[i] = chunk?.entityId(i);",
    "chunk.get(Position).x[i] = other.entityId(i);",
    "chunk.get(Position).x[i] = chunk.entityId(make(i));",
    "chunk.get(Position).x[i] = chunk.entityId(`${i}`);",
  ];
  const { code, skips } = await transform(system(bodies));
  expect(skips).toEqual(["P5:21"]);
  expect(code).toContain("emit(chunk.entityId(i)), _gwen_c0 = undefined;");
  expect(code).toContain("(_gwen_c0 ??= chunk.get(Position)).x[i] = chunk.entityId(i);");
  expect(code).toContain(`x[i] = ${held(0, "chunk.entityId?.(i)", 1)};`);
  expect(code).toContain(`x[i] = ${held(1, "chunk?.entityId(i)", 2)};`);
  expect(code).toContain(`x[i] = ${held(2, "other.entityId(i)", 3)};`);
  expect(code).toContain(`x[i] = chunk.entityId(${held(3, "make(i)", 4)});`);
});

it("a held call without semicolons still runs", async () => {
  const source = system([
    "const seen = move(i)\nmove(i) > 0 && move(i)\nchunk.get(Position).x[i] += seen\nmove(i) > 0 ? i : 0",
  ]);
  const { code } = await transform(source);
  expect(code).toContain(`\n;${held(1, "move(i)")} > 0 && ${held(2, "move(i)")}\n`);
  expect(code).toContain(`\n;${held(3, "move(i)")} > 0 ? i : 0\n`);
  expect(moving(code)).toEqual(moving(source));
});

it("a second run on held calls is idle", async () => {
  const body = "if (emit(i)) chunk.get(Position).x[i] = 1;";
  const first = await transform(
    system([body, "const id = make(i); chunk.get(Position).x[i] = id;"]),
  );
  expect(first.code).toContain("(_gwen_r0 = ");
  expect(first.skips).toEqual([]);
  expect(await transform(first.code)).toEqual({ code: first.code, skips: [] });
});

it("docs show a held call value", () => {
  for (const page of ["advanced/build-pipeline.md", "fr/advanced/build-pipeline.md"]) {
    const text = readFileSync(new URL(`../../../../docs/${page}`, import.meta.url), "utf8");
    const section = text.split("{#hoisting-column-lookups}")[1]?.split("\n## ")[0];
    expect(section, page).toContain("(_gwen_r0 = ");
    expect(section, page).toContain("chunk.entityId(");
  }
});

it("destroyEntity of the row entity resets the columns", async () => {
  const body = "destroyEntity(chunk.entityId(i)); chunk.get(Position).x[i] = 0;";
  const { code, skips } = await transform(system([body]));
  expect(code).toContain("destroyEntity(chunk.entityId(i)), _gwen_c0 = undefined;");
  expect(skips).toEqual([]);
});

it("structural calls are calls like others", async () => {
  const statements = [
    "const id = engine.createEntity();",
    "engine.addComponent(id, Position);",
    "engine.removeComponent(id, Position);",
    "chunk.get(Position).x[i] = id;",
  ];
  const kept = "// @gwen-no-optimize\n        destroyEntity(i); chunk.get(Position).x[i] = 0;";
  const { code, skips } = await transform(system([statements.join("\n        "), kept]));
  const loop = [
    "      let _gwen_c0;",
    "      let _gwen_r0;",
    "      for (let i = 0; i < chunk.count; i++) {",
    `        const id = ${held(0, "engine.createEntity()")};`,
    "        engine.addComponent(id, Position), _gwen_c0 = undefined;",
    "        engine.removeComponent(id, Position), _gwen_c0 = undefined;",
    "        (_gwen_c0 ??= chunk.get(Position)).x[i] = id;",
    "      }",
  ];
  expect(code).toContain(loop.join("\n"));
  expect(code).toContain(kept);
  expect(skips).toEqual(["P7:12"]);
});

it("the pages name no structural refusal", () => {
  const pages = [
    ["advanced/build-pipeline.md", "all seven preconditions", "Calls", "No opt-out"],
    ["fr/advanced/build-pipeline.md", "les sept préconditions", "Appels", "Pas de désactivation"],
  ] as const;
  for (const [page, seven, calls, optOut] of pages) {
    const text = readFileSync(new URL(`../../../../docs/${page}`, import.meta.url), "utf8");
    const lines = text.split("\n");
    const rule = lines.find((line) => line.startsWith(`6. **${calls}.**`)) ?? "";
    expect(rule, page).toContain("destroyEntity");
    expect(rule, page).toContain("createEntity");
    expect(rule, page).toContain("P5");
    expect(text, page).not.toContain("P6");
    expect(text, page).toContain(seven);
    expect(text, page).toContain(`\n7. **${optOut}.**`);
    expect(text, page).toContain("P7, P3, P5");
  }
});
