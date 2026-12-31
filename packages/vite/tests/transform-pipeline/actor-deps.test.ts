/** `gwen:actor-name` writes the needs of an actor in its `defineActor` call. */

import { afterEach, expect, it } from "vitest";
import { BUILT_IN_UNITS } from "../../src/pipeline/registry.js";
import { hmrAccept } from "../../src/transforms/hmr-accept.js";
import { load, lists, removeModules, transformed } from "./actor-deps-load.js";
import { runPipeline } from "./helpers.js";

afterEach(removeModules);

const IMPORT = 'import { defineActor, useActor } from "@gwenjs/core/actor";';

const module = (...lines: string[]): string => [IMPORT, ...lines, ""].join("\n");

const NEEDS = [
  'export const A = defineActor("A", () => {});',
  'export const B = defineActor("B", () => {});',
  'export const C = defineActor("C", () => {});',
];

it("author and found deps are joined", async () => {
  const source = module(
    ...NEEDS,
    "export const log: string[] = [];",
    "export let reads = 0;",
    "const list = [B, A];",
    "const deps = [C];",
    "const options = { deps: [B] };",
    "const base = {",
    "  get deps() {",
    "    reads += 1;",
    "    return [B];",
    "  },",
    "};",
    "function made() {",
    '  log.push("made");',
    "  return { deps: [C] };",
    "}",
    "const body = () => {",
    "  useActor(A);",
    "};",
    "export const Literal = defineActor(() => { useActor(C); useActor(A); }, { deps: [A] });",
    "export const Empty = defineActor(() => { useActor(A); }, { deps: [] });",
    "export const NoKey = defineActor(() => { useActor(A); }, {});",
    "export const List = defineActor(() => { useActor(A); useActor(C); }, { deps: list });",
    "export const Short = defineActor(() => { useActor(A); }, { deps });",
    'export const Quoted = defineActor(() => { useActor(A); }, { "deps": [B] });',
    "export const Spread = defineActor(() => { useActor(A); useActor(B); }, { deps: [...list, C] });",
    "export const Variable = defineActor(() => { useActor(A); }, options);",
    "export const Base = defineActor(() => { useActor(A); }, { ...base });",
    "export const BaseThen = defineActor(() => { useActor(C); }, { ...base, deps: [A] });",
    "export const ThenBase = defineActor(() => { useActor(C); }, { deps: [A], ...base });",
    'log.push("before");',
    "export const Made = defineActor(() => { useActor(A); }, made());",
    'log.push("after");',
    "export const Outside = defineActor(body, { deps: [B] });",
  );

  const loaded = await load(source);

  expect({ ...lists(loaded), reads: loaded.get("reads"), log: loaded.get("log") }).toEqual({
    Literal: ["A", "C"],
    Empty: ["A"],
    NoKey: ["A"],
    List: ["B", "A", "C"],
    Short: ["C", "A"],
    Quoted: ["B", "A"],
    Spread: ["B", "A", "C"],
    Variable: ["B", "A"],
    Base: ["B", "A"],
    BaseThen: ["A", "C"],
    ThenBase: ["B", "C"],
    Made: ["C", "A"],
    Outside: ["B"],
    reads: 3,
    log: ["before", "made", "after"],
  });
  const code = await transformed(source);
  expect(await transformed(code ?? source)).toBeNull();
});

it("the list goes in the call", async () => {
  const head = [...NEEDS, 'export const P = defineActor("P", () => {});'];
  const source = module(
    ...head,
    "export const Comma = defineActor(() => { useActor(A); },);",
    "export const Parens = defineActor((() => { useActor(A); useActor(B); }));",
    "export const Block = defineActor(() => { useActor(A); } /* last */);",
    "export const Line = defineActor(() => { useActor(A); } // last",
    ");",
    'export const Named = defineActor("Boss", () => { useActor(C); });',
    "export const Short = defineActor(() => useActor(A));",
  );
  const expected = module(
    ...head,
    'export const Comma = defineActor("Comma", () => { useActor(A); }, { deps: [A] },);',
    'export const Parens = defineActor("Parens", (() => { useActor(A); useActor(B); }), { deps: [A, B] });',
    'export const Block = defineActor("Block", () => { useActor(A); }, { deps: [A] } /* last */);',
    'export const Line = defineActor("Line", () => { useActor(A); }, { deps: [A] } // last',
    ");",
    'export const Named = defineActor("Boss", () => { useActor(C); }, { deps: [C] });',
    'export const Short = defineActor("Short", () => useActor(A), { deps: [A] });',
  );

  expect(await transformed(source)).toBe(expected);
  expect(await transformed(expected)).toBeNull();
});

it("dev: the list goes in the owned call", async () => {
  const source = module(
    'export const A = defineActor("A", () => {});',
    "export const Boss = defineActor(() => { useActor(A); });",
  );

  const out = await runPipeline(source, {
    id: "/src/actors.ts",
    units: [...BUILT_IN_UNITS, hmrAccept()],
  });

  expect(out?.code).toContain(
    'export const Boss = __gwenOwn(defineActor("Boss", () => { useActor(A); }, { deps: [A] }), __gwenRun, "src/actors.ts");',
  );
  expect(out?.code).not.toContain("_plugin._deps");
});

it("author deps skip an unlistable name", async () => {
  const head = [
    'export const A = defineActor("A", () => {});',
    'export const B = defineActor("B", () => {});',
  ];
  const tail = [
    "export const Twin = defineActor(() => { useActor(Next); useActor(Own); useActor(Head); useActor(A); }, { deps: [B] }),",
    '  Next = defineActor("Next", () => {}),',
    "  { Own } = { Own: A },",
    "  [Head] = [A];",
    'export const Later = defineActor("Later", () => {});',
  ];
  const source = module(
    ...head,
    "export const Param = defineActor((Dep) => { useActor(Dep); useActor(A); }, { deps: [B] });",
    "export const Local = defineActor(() => { const own = A; useActor(own); useActor(A); }, { deps: [B] });",
    "export const Early = defineActor(() => { useActor(Later); useActor(A); }, { deps: [B] });",
    // A factory in parentheses built with any name in it: it still does.
    "export const Wrapped = defineActor(((Dep) => { useActor(Dep); useActor(A); }));",
    "export const Held = defineActor((() => { const own = A; useActor(own); useActor(B); }));",
    "export const Ahead = defineActor((() => { useActor(Later); useActor(A); }));",
    "export const Pals = defineActor((() => { useActor(Pal); })),",
    '  Pal = defineActor("Pal", () => {});',
    ...tail,
  );
  const expected = module(
    ...head,
    'export const Param = defineActor("Param", (Dep) => { useActor(Dep); useActor(A); }, { deps: [B, A] });',
    'export const Local = defineActor("Local", () => { const own = A; useActor(own); useActor(A); }, { deps: [B, A] });',
    'export const Early = defineActor("Early", () => { useActor(Later); useActor(A); }, { deps: [B, A] });',
    'export const Wrapped = defineActor("Wrapped", ((Dep) => { useActor(Dep); useActor(A); }), { deps: [A] });',
    'export const Held = defineActor("Held", (() => { const own = A; useActor(own); useActor(B); }), { deps: [B] });',
    'export const Ahead = defineActor("Ahead", (() => { useActor(Later); useActor(A); }), { deps: [A] });',
    'export const Pals = defineActor("Pals", (() => { useActor(Pal); })),',
    '  Pal = defineActor("Pal", () => {});',
    "Pals._plugin._deps = [Pal._plugin];",
    'export const Twin = defineActor("Twin", () => { useActor(Next); useActor(Own); useActor(Head); useActor(A); }, { deps: [B, A] }),',
    ...tail.slice(1),
  );

  await expect(transformed(source)).resolves.toBe(expected);
  expect(await transformed(expected)).toBeNull();
});
