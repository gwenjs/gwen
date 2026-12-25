// gwen:features — a renamed import of a scan API counts only where the name means it. In doubt, on.
import { describe, expect, it } from "vitest";
import { featureUsesIn } from "../../src/features/scan.js";

type Use = [line: number, feature: string, doubt: boolean];

/** The uses of one module written line by line: by line, then by feature. */
const usesOf = (lines: readonly string[]): Use[] =>
  featureUsesIn(lines.join("\n"), "src/x.ts")
    .map((use): Use => [use.line, use.feature, use.doubt])
    .sort(([a, x], [b, y]) => a - b || x.localeCompare(y));

const nav = (line: number, doubt = false): Use => [line, "sceneNavigation", doubt];
const history = (line: number, doubt = false): Use => [line, "sceneHistory", doubt];
/** `push` or `back` on the navigator. */
const moves = (line: number, doubt = false): Use[] => [history(line, doubt), nav(line, doubt)];

const SERVICE = `import { useService as l } from "@gwenjs/core/system";`;
const SCENES = `import { useScenes } from "@gwenjs/core/scene";`;

describe("gwen:features scan — renamed imports", () => {
  it("renamed navigator functions", () => {
    /** Each function: the call that reads the navigator from `name`, and what it turns on. */
    const functions: Readonly<
      Record<string, readonly [(name: string) => string, (line: number) => Use[]]>
    > = {
      useScenes: [(name) => `${name}().push("x")`, (line) => moves(line)],
      sceneRuntimeOf: [(name) => `${name}(engine).push("x")`, (line) => moves(line)],
      useService: [(name) => `${name}("scenes").push("x")`, (line) => moves(line)],
      inject: [(name) => `${name}("scenes").push("x")`, (line) => moves(line)],
      tryInject: [(name) => `${name}("scenes")?.back()`, (line) => moves(line)],
      // The navigator goes to the callback: the history stays a doubt.
      watchService: [(name) => `${name}("scenes", cb)`, (line) => [history(line, true), nav(line)]],
    };
    const found: Record<string, Use[]> = {};
    const expected: Record<string, Use[]> = {};
    for (const [api, [call, uses]] of Object.entries(functions)) {
      found[api] = usesOf([
        `import { ${api} as l } from "pkg";`,
        `{ const l = make(); l("scenes"); }`,
        `{ ${call("l")}; }`,
        `function a() { function b(l) { l("scenes"); } }`,
        `function c() { function d() { ${call("l")}; } }`,
        `switch (x) { case 1: { const l = make(); l("scenes"); } }`,
        `switch (x) { case 2: { ${call("l")}; } }`,
        `for (let l = 0; l < 3; l += 1) l("scenes");`,
        `for (;;) { ${call("l")}; }`,
        `function e() { var l = make(); l("scenes"); }`,
        `${call("l")};`,
        `const alias = l;`,
        `function f() { ${call("alias")}; }`,
      ]);
      expected[api] = [3, 5, 7, 9, 11, 13].flatMap(uses);
    }
    expect(found).toEqual(expected);
  });

  it("renamed defineScene and onPreload", () => {
    const found = usesOf([
      `import { defineScene as d, onPreload as p } from "@gwenjs/core/scene";`,
      `export const Menu = d("Menu", () => {`,
      `  p(async () => {});`,
      `}, { overlay: true });`,
      `export function f(d, p) { d("x", run, { keepAlive: true }); p(); }`,
      `{ const d = make(); const p = make(); d("y", run, options); p(); }`,
    ]);
    expect(found).toEqual([
      [2, "scenes", false],
      [3, "scenePreload", false],
      [4, "sceneStack", false],
    ]);
  });

  it("locals of a renamed name", () => {
    const locals: Readonly<Record<string, string>> = {
      param: `function f(l) { l("scenes"); }`,
      destructuredObject: `const f = ({ l }) => l("scenes");`,
      destructuredArray: `function f([l]) { l("scenes"); }`,
      constant: `function f() { const l = make(); l("scenes"); }`,
      declaredFunction: `function f() { function l() {} l("scenes"); }`,
      declaredClass: `function f() { class l {} l("scenes"); }`,
      caught: `try { run(); } catch (l) { l("scenes"); }`,
      forOfHead: `for (const l of all) l("scenes");`,
      forHead: `for (let l = make(); ; ) l("scenes");`,
    };
    const found: Record<string, Use[]> = {};
    const expected: Record<string, Use[]> = {};
    for (const [how, code] of Object.entries(locals)) {
      // The import beside the local still counts.
      found[how] = usesOf([SERVICE, code, `l("scenes");`]);
      expected[how] = [nav(3)];
    }
    expect(found).toEqual(expected);
  });

  it("an undecidable name is a doubt", () => {
    // The scope index opens no scope for a `case` with no braces, or for a `namespace`.
    const unbraced = usesOf([
      SERVICE,
      `function a(x) { switch (x) { case 1: let l = 1; } l("scenes"); }`,
      `function b(x) { switch (x) { case 1: let l = 1; } const at = l("scenes"); at.push("x"); }`,
    ]);
    const namespace = usesOf([
      SERVICE,
      `namespace N { export const l = 1; }`,
      `l("scenes");`,
      `const at = l("scenes"); at.push("x");`,
    ]);
    expect({ unbraced, namespace }).toEqual({
      unbraced: [nav(2, true), ...moves(3, true)],
      namespace: [nav(3, true), ...moves(4, true)],
    });
  });

  it("a doubt carries over", () => {
    const found = usesOf([
      SERVICE,
      `import { defineScene as d, onPreload as p } from "@gwenjs/core/scene";`,
      `namespace N { export const l = 1; export const d = 1; export const p = 1; }`,
      `d("Menu", () => {}, { overlay: true });`,
      `p(async () => {});`,
      `const find = l;`,
      `export const go = () => find("scenes").push("x");`,
    ]);
    expect(found).toEqual([
      [4, "scenes", true],
      [4, "sceneStack", true],
      [5, "scenePreload", true],
      ...moves(7, true),
    ]);
  });

  it("a sure source wins over a doubt", () => {
    // `at` is valued by `l`, a doubt here, and by `s`, sure: whichever import comes first.
    const runtime = `import { useScenes as s } from "@gwenjs/core/scene";`;
    const code = [
      `namespace N { export const l = 1; }`,
      `const at = l("scenes");`,
      `const copy = at;`,
      `copy.push("a");`,
      `export function f() { const at = s(); at.replace("b"); }`,
      `l("scenes").push("c"); s().push("d");`,
      `l("scenes").back();`,
    ];
    const expected = [
      nav(4, true),
      nav(5),
      ...moves(6),
      nav(7),
      // The sure `push` is after the doubtful one, on the same line.
      ...moves(8),
      ...moves(9, true),
    ];
    expect({
      doubtFirst: usesOf([SERVICE, runtime, ...code]),
      sureFirst: usesOf([runtime, SERVICE, ...code]),
    }).toEqual({ doubtFirst: expected, sureFirst: expected });
  });

  it("an alias reusing a renamed name", () => {
    const found = usesOf([
      SERVICE,
      SCENES,
      `export function open() { const l = useScenes; l().push("x"); }`,
      `export function back() { l("scenes").back(); }`,
      // A `var` leaves its block: the last line reads the local, not the import.
      `import { defineScene as d } from "@gwenjs/core/scene";`,
      `export function later(x) {`,
      `  if (x) { var d = useScenes(); }`,
      `  d?.push("y");`,
      `}`,
    ]);
    expect(found).toEqual([...moves(3), ...moves(4), nav(7), ...moves(8)]);
  });

  it("a renamed import exported as another name", () => {
    const found = usesOf([
      `import { useScenes as l } from "@gwenjs/core/scene";`,
      `export { l as open };`,
      `export function f(l) { return l; }`,
      `export const g = () => { const l = 1; return [l]; };`,
    ]);
    expect(found).toEqual(moves(2, true));
  });
});
