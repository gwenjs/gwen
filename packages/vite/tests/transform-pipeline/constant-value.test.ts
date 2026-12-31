/**
 * The reader of constant values, on parsed source, with the resolver of the pipeline.
 */

import { runInThisContext } from "node:vm";
import type { Node } from "oxc-parser";
import { walk } from "oxc-walker";
import { describe, expect, it } from "vitest";
import {
  constantValue,
  type ConstantPath,
  type ConstantValue,
} from "../../src/pipeline/constant-value.js";
import { parseModule } from "../../src/pipeline/parse.js";
import { createModuleResolver } from "../../src/pipeline/resolve-callee.js";
import type { TransformContext } from "../../src/pipeline/types.js";

interface Source {
  /** The first argument of each `g(...)` call, in source order. */
  readonly uses: readonly Node[];
  readonly bindingOf: TransformContext["bindingOf"];
}

function parse(code: string): Source {
  const { program } = parseModule("level.ts", code);
  const resolver = createModuleResolver({ program, code, autoImports: [], followed: new Map() });
  const uses: Node[] = [];
  walk(program, {
    enter(node) {
      if (node.type !== "CallExpression" || node.callee.type !== "Identifier") return;
      const first = node.arguments[0];
      if (node.callee.name === "g" && first !== undefined) uses.push(first);
    },
  });
  return { uses, bindingOf: resolver.bindingOf };
}

/** The value, or the text of the unread node with the reason. */
function outcome(code: string, found: ConstantValue): object {
  if (found.ok) return { value: found.value };
  return { unread: code.slice(found.node.start, found.node.end), why: found.why };
}

function readEach(code: string): object[] {
  const { uses, bindingOf } = parse(code);
  return uses.map((use) => outcome(code, constantValue(use, bindingOf)));
}

function found(code: string): ConstantValue {
  const { uses, bindingOf } = parse(code);
  const [use, ...others] = uses;
  if (use === undefined || others.length > 0) throw new TypeError(`one g() call: ${code}`);
  return constantValue(use, bindingOf);
}

function read(code: string): object {
  return outcome(code, found(code));
}

/** What JavaScript gives to the same text. */
function javascript(code: string): unknown {
  return runInThisContext(`"use strict"; { const g = (value) => value; ${code} }`);
}

/** The text and the start of the node at each path. */
function places(code: string, paths: readonly ConstantPath[]): object[] {
  const result = found(code);
  if (!result.ok) return [{ unread: result.why }];
  return paths.map((path) => {
    const node = result.nodeAt(path);
    return { text: code.slice(node.start, node.end), at: node.start };
  });
}

/** `const c0 = 7; const c1 = c0; ...` up to `c<last>`. */
function chain(last: number): string {
  const links = Array.from({ length: last }, (_, index) => `const c${index + 1} = c${index};`);
  return ["const c0 = 7;", ...links].join("\n");
}

const TOO_DEEP = "more than 500 steps down";

describe("constantValue", () => {
  it("literals", () => {
    const texts = [
      '"a"',
      "'b'",
      "12",
      "0x10",
      "1e999",
      "true",
      "false",
      "null",
      "undefined",
      "`plain`",
      "-5",
      "+5",
      "-0",
      "+-3",
      "!0",
      '!"a"',
      "!!undefined",
      "![]",
      "1 + 2",
      "10 - 4",
      "6 * 7",
      "9 / 2",
      "0 / 0",
      "-1 / 0",
      "-0 * 1",
      "2 * (3 + 4) - -1",
    ];

    expect(texts.map((text) => read(`g(${text})`))).toStrictEqual(
      texts.map((text) => ({ value: javascript(`g(${text})`) })),
    );
  });

  it("arrays and objects", () => {
    const codes = [
      'g([1, "a", [true, [null]], -2,])',
      'g({ a: 1, "b c": 2, 3: 4, 0x10: 5, 1e21: 6, d: { e: [1 + 1], u: undefined } })',
      "const size = 4; g({ size, list: [size, { size }] })",
      "g({ undefined, constructor: 1, length: 2 })",
    ];

    expect(codes.map(read)).toStrictEqual(codes.map((code) => ({ value: javascript(code) })));
  });

  it("empty containers", () => {
    const codes = ["g([])", "g({})", "g([[], {}])", "g({ a: [], b: {} })"];

    expect(codes.map(read)).toStrictEqual(codes.map((code) => ({ value: javascript(code) })));
  });

  it("wrappers", () => {
    const codes = [
      "g((1))",
      "g(2 as number)",
      "g(3 satisfies number)",
      "g(4!)",
      "g(<number>5)",
      "g(([(6 as const)] as const))",
      "g({ a: ({ b: 7 } as Level)! })",
      "g(-(8 as number) + (9)!)",
      "const n = (10 as const)!; g(n)",
    ];

    expect(codes.map(read)).toStrictEqual(
      [1, 2, 3, 4, 5, [6], { a: { b: 7 } }, 1, 10].map((value) => ({ value })),
    );
  });

  it("followed const", () => {
    const codes = [
      "const n = 1; g(n)",
      'const s = "x"; g(s)',
      "const t = `y`; g(t)",
      "const b = false; g(b)",
      "const z = null; g(z)",
      "const a = 2; const b = a; const c = -b * 3 + a; g(c)",
      "const a = 1, b = a + 1; g([a, b])",
      "function f() { const inner = 8; g(inner) }",
    ];

    expect([...codes, "export const e = 5; g(e)"].map(read)).toStrictEqual(
      [1, "x", "y", false, null, -4, [1, 2], 8, 5].map((value) => ({ value })),
    );
  });

  it("names", () => {
    const cases = [
      ["const list = [1]; g(list)", "list", "a `const` that holds an array"],
      ["const level = ({ h: 1 } as const); g(level)", "level", "a `const` that holds an object"],
      ["const none = undefined; g(none)", "none", "a `const` that holds `undefined`"],
      ["const made = make(); g(made)", "made", "a `const` whose value is not read: a call"],
      [
        "let a = 1; const b = a; const c = b; g(c)",
        "c",
        "a `const` whose value is not read: `a`, a `let`",
      ],
      ["let a = 1; g(a)", "a", "a `let`"],
      ["var v = 1; g(v)", "v", "not a `const` of this file"],
      ["function f(p) { g(p) }", "p", "a parameter"],
      ['import { q } from "./q"; g(q)', "q", "an import"],
      ["const { d } = o; g(d)", "d", "a destructured name"],
      ["const [e] = o; g(e)", "e", "a destructured name"],
      ["function fn() {} g(fn)", "fn", "a function"],
      ["class Kind {} g(Kind)", "Kind", "a class"],
      ["declare const w: number; g(w)", "w", "a `const` with no value"],
      ["g(missing)", "missing", "not a `const` of this file"],
    ] as const;
    const reads = cases.map(([code]) => {
      const result = found(code);
      return result.ok
        ? outcome(code, result)
        : { at: result.node.start, ...outcome(code, result) };
    });

    expect(reads).toStrictEqual(
      cases.map(([code, name, reason]) => ({
        at: code.indexOf(`g(${name})`) + 2,
        unread: name,
        why: `\`${name}\`, ${reason}`,
      })),
    );
  });

  it("expressions", () => {
    const cases = [
      ["make()", "a call"],
      ["make?.()", "a call"],
      ["level.size", "a member"],
      ["level?.size", "a member"],
      ['level["size"]', "a member"],
      ["5 % 2", "the operator `%`"],
      ["f() % 2", "the operator `%`"],
      ["2 ** 3", "the operator `**`"],
      ["1 === 1", "the operator `===`"],
      ["1 && 2", "the operator `&&`"],
      ["1 ?? 2", "the operator `??`"],
      ["true ? 1 : 2", "the operator `?:`"],
      ["typeof 1", "the operator `typeof`"],
      ["void 0", "the operator `void`"],
      ["~1", "the operator `~`"],
      ['"a" + "b"', "`+` on a value that is not a number"],
      ['1 - "b"', "`-` on a value that is not a number"],
      ["null * 2", "`*` on a value that is not a number"],
      ["2 / true", "`/` on a value that is not a number"],
      ['-"1"', "`-` on a value that is not a number"],
      ["+true", "`+` on a value that is not a number"],
      ["-undefined", "`-` on a value that is not a number"],
      ["/a/", "a regex"],
      ["10n", "a bigint"],
      ["`a${1}`", "a template with an expression"],
      ["new Level()", "an expression that is not a constant"],
      ["() => 1", "an expression that is not a constant"],
    ] as const;
    const nested = ["[1, f(), h()]", "1 + f()", "{ a: [-f()], b: h() }"];

    expect([
      ...cases.map(([text]) => read(`g(${text})`)),
      ...nested.map((text) => read(`g(${text})`)),
    ]).toStrictEqual([
      ...cases.map(([text, why]) => ({ unread: text, why })),
      ...nested.map(() => ({ unread: "f()", why: "a call" })),
    ]);
  });

  it("one unread part", () => {
    const cases = [
      ["[1, ...rest]", "...rest", "a spread"],
      ["{ a: { b: 1, ...rest } }", "...rest", "a spread"],
      ["[1, , 2]", "[1, , 2]", "a hole"],
      ["{ a: [1, , 2] }", "[1, , 2]", "a hole"],
      ["{ a: 1, [k]: 2 }", "[k]: 2", "a computed key"],
      ['{ ["k"]: 2 }', '["k"]: 2', "a computed key"],
      ["[{ get h() { return 1 } }]", "get h() { return 1 }", "a getter"],
      ["{ set h(v) {} }", "set h(v) {}", "a setter"],
      ["{ a: { run() {} } }", "run() {}", "a method"],
      ["{ __proto__: null }", "__proto__: null", "`__proto__`"],
      ['{ "__proto__": 1 }', '"__proto__": 1', "`__proto__`"],
      ["{ 1n: 2 }", "1n: 2", "a bigint key"],
    ] as const;

    expect(cases.map(([text]) => read(`g(${text})`))).toStrictEqual(
      cases.map(([, unread, why]) => ({ unread, why })),
    );
  });

  it("shadowing", () => {
    const parameter = { unread: "h", why: "`h`, a parameter" };
    const outer = { value: 1 };
    const cases = [
      ["function f(h) { g(h) } g(h)", parameter],
      ["{ const h = 2; g(h) } g(h)", { value: 2 }],
      ["try {} catch (h) { g(h) } g(h)", parameter],
      ["{ function h() {} g(h) } g(h)", { unread: "h", why: "`h`, a function" }],
      ["for (const h of [2]) { g(h) } g(h)", { unread: "h", why: "`h`, a `const` with no value" }],
      ["for (let h = 0; h < 1; h++) g(h); g(h)", { unread: "h", why: "`h`, a `let`" }],
      ["class A { static { const h = 2; g(h) } } g(h)", { value: 2 }],
    ] as const;

    expect([
      ...cases.map(([code]) => readEach(`const h = 1; ${code}`)),
      readEach("const undefined = 5; g(undefined)"),
      readEach("function f(undefined) { g(undefined) }"),
    ]).toStrictEqual([
      ...cases.map(([, inner]) => [inner, outer]),
      [{ value: 5 }],
      [{ unread: "undefined", why: "`undefined`, a parameter" }],
    ]);
  });

  it("const cycles", () => {
    const itself = "`a`, a `const` whose value is not read: `a`, a `const` that leads to itself";
    const doubled = Array.from(
      { length: 40 },
      (_, index) => `const c${index + 1} = c${index} + c${index};`,
    );
    const code = ["const c0 = 1;", ...doubled, "g(c40)"].join("\n");
    const { uses, bindingOf } = parse(code);
    let calls = 0;
    // The guard ends a reader that reads a `const` twice: 2^40 calls otherwise.
    const counted: TransformContext["bindingOf"] = (name) => {
      calls += 1;
      return calls > 200 ? null : bindingOf(name);
    };
    const doubling = uses.map((use) => outcome(code, constantValue(use, counted)));

    expect([
      read("const a = a; g(a)"),
      read("const a = b, b = a; g(a)"),
      read("const a = 1; g([a, a, a + a])"),
      ...doubling,
      calls,
    ]).toStrictEqual([
      { unread: "a", why: itself },
      { unread: "a", why: itself },
      { value: [1, 1, 2] },
      { value: 2 ** 40 },
      81,
    ]);
  });

  it("step limit", () => {
    const nested = (open: string, leaf: string, close: string, steps: number): string =>
      `g(${open.repeat(steps)}${leaf}${close.repeat(steps)})`;
    const shapes = [
      (steps: number) => nested("[", "1", "]", steps),
      (steps: number) => nested("{ a: ", "1", " }", steps),
      (steps: number) => nested("!", "1", "", steps),
      (steps: number) => nested("", "1", " + 1", steps),
    ];
    const deep = (name: string): object => ({
      unread: name,
      why: `\`${name}\`, a \`const\` whose value is not read: ${TOO_DEEP}`,
    });

    expect([
      ...shapes.map((shape) => read(shape(500))),
      ...shapes.map((shape) => read(shape(501))),
      read(`${chain(499)}\ng(c499)`),
      read(`${chain(500)}\ng(c500)`),
      read(`${chain(498)}\ng([c498, c498])`),
      // Read at one step first, then used one step deeper: the limit still counts.
      read(`${chain(498)}\ng([c498, [c498]])`),
      read(`${chain(19999)}\ng(c19999)`),
    ]).toStrictEqual([
      ...shapes.map((shape) => ({ value: javascript(shape(500)) })),
      ...shapes.map(() => ({ unread: "1", why: TOO_DEEP })),
      { value: 7 },
      deep("c500"),
      { value: [7, 7] },
      deep("c498"),
      deep("c19999"),
    ]);
  });

  it("repeated key", () => {
    const code = 'g({ a: { b: 1 }, "a": { b: 3 }, 1: "x", "1": "y" })';

    expect([
      read(code),
      places(code, [["a", "b"], [1]]),
      read("g({ a: f(), a: 2 })"),
    ]).toStrictEqual([
      { value: javascript(code) },
      [
        { text: "3", at: code.indexOf("3") },
        { text: '"y"', at: code.indexOf('"y"') },
      ],
      { unread: "f()", why: "a call" },
    ]);
  });

  it("node of a path", () => {
    const block = "{ h: size, w: 2 }";
    const list = `[[8], 2, 3, (${block} as Block)]`;
    const root = `{ blocks: ${list} }`;
    const code = `const size = 4; g((${root}) as Level)`;
    const at = (text: string): object => ({ text, at: code.indexOf(text) });
    const size = { text: "size", at: code.indexOf("h: size") + 3 };
    const width = { text: "2", at: code.indexOf("w: 2") + 3 };

    expect(
      places(code, [
        ["blocks", 3, "h"],
        ["blocks", 3, "w"],
        ["blocks", "3", "w"],
        ["blocks", 3],
        ["blocks", 0, 0],
        [],
        ["blocks", 3, "x"],
        ["blocks", 3, "h", "toFixed"],
        ["blocks", 9],
        ["blocks", "01"],
        ["blocks", "length"],
        ["constructor"],
        ["rows", 0],
      ]),
    ).toStrictEqual([
      size,
      width,
      width,
      at(block),
      at("8"),
      at(root),
      at(block),
      size,
      at(list),
      at(list),
      at(list),
      at(root),
      at(root),
    ]);
  });

  it("1,000 blocks", () => {
    const blocks = Array.from(
      { length: 1000 },
      (_, index) => `{ x: ${index}, y: -${index}, h: 2 * ${index} }`,
    );
    const code = `g({ blocks: [${blocks.join(", ")}] })`;

    expect([read(code), places(code, [["blocks", 999, "h"]])]).toStrictEqual([
      { value: javascript(code) },
      [{ text: "2 * 999", at: code.indexOf("2 * 999") }],
    ]);
  });
});
