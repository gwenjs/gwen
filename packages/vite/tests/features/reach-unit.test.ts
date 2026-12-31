// gwen:features reach — when a use of a package module counts, read on parsed source.
import { describe, expect, it } from "vitest";
import { reachOf, reaches, type Asked } from "../../src/features/reach.js";
import { parseModule } from "../../src/pipeline/parse.js";

const asks = (...names: readonly string[]): Asked => ({
  whole: false,
  all: false,
  names: new Set(names),
});
const ALL: Asked = { whole: false, all: true, names: new Set() };
const WHOLE: Asked = { whole: true, all: false, names: new Set() };

/** The reader of a module; `undefined` when the module counts whole. */
const read = (code: string, file = "m.js"): ReturnType<typeof reachOf> =>
  reachOf(parseModule(file, code).program, code);

/** True when the use written `marker` counts for what is asked. */
function counts(code: string, asked?: Asked, marker = "use()"): boolean {
  const at = read(code);
  return reaches(at?.(code.indexOf(marker))?.reach, asked);
}

describe("reach of a package module", () => {
  it("an asked export leads to its use", () => {
    const chain = `export const a = () => 1;\nfunction helper() { use(); }\nexport function b() { helper(); }\n`;
    const renamed = `function f() { use(); }\nexport { f as g };\n`;
    const arrow = `export const c = () => use();\nexport const d = 1;\n`;
    const unnamed = `export default function () { use(); }\n`;
    const hidden = `function lost() { use(); }\nexport const a = 1;\n`;
    expect([
      counts(chain, asks("a")),
      counts(chain, asks("b")),
      counts(chain, ALL),
      counts(renamed, asks("g")),
      counts(arrow, asks("c")),
      counts(arrow, asks("d")),
      counts(unnamed, asks("default")),
      counts(hidden, ALL),
    ]).toEqual([false, true, true, true, true, false, true, false]);
  });

  it("names read by scope", () => {
    // As a bundler writes a package: one-letter names.
    const minified = `function _(e){use()}function g(e){var _=e+1;return _}function h(_){return _}function i(o){return{_:o._}}export{_ as preload,g as box,h as take,i as member};`;
    // A `case` with no braces: the scope index cannot say what `_` after it means.
    const undecided = `function _() { use(); return 1; }\nexport function a(k) {\n  switch (k) {\n    case 1:\n      let _ = () => 2;\n      return _();\n  }\n  return _();\n}\n`;
    expect([
      counts(minified, asks("box")),
      counts(minified, asks("take")),
      counts(minified, asks("member")),
      counts(minified, asks("preload")),
      counts(undecided, asks("a")),
    ]).toEqual([false, false, false, true, true]);
  });

  it("what runs at load is live", () => {
    const body = `{ use(); return Object; }`;
    const cases: Readonly<Record<string, string>> = {
      topLevel: `use();`,
      chain: `function f() { use(); }\nfunction g() { f(); }\ng();`,
      call: `function f() ${body}\nconst c = f();`,
      newValue: `function f() ${body}\nconst c = new f();`,
      staticBlock: `class C { static { use(); } }`,
      staticMember: `class C { static k = use(); }`,
      computedKey: `function f() ${body}\nclass C { [f()]() {} }`,
      extendsCall: `function f() ${body}\nclass C extends f() {}`,
      spread: `function f() ${body}\nconst c = [...[f()]];`,
      destructured: `const { k } = { get k() { use(); return 1; } };`,
      expressionDefault: `export default [() => use()];`,
      // Nothing of these runs when the module loads.
      unused: `function f() { use(); }`,
      quietClass: `class B {}\nclass C extends B { go() { use(); } k = use(); }`,
      values: `function f() ${body}\nconst a = f, b = [f, 1, "x", \`y\`, () => use()], o = { f, go() { use(); } };`,
      noValue: `let later;\nfunction f() { later = use(); }`,
    };
    const live = Object.entries(cases)
      .filter(([, code]) => counts(`${code}\nexport const v = 1;\n`))
      .map(([name]) => name);
    expect(live).toEqual([
      "topLevel",
      "chain",
      "call",
      "newValue",
      "staticBlock",
      "staticMember",
      "computedKey",
      "extendsCall",
      "spread",
      "destructured",
      "expressionDefault",
    ]);
  });

  it("PURE comments", () => {
    const make = `function make() { use(); return Object; }\n`;
    const values: Readonly<Record<string, string>> = {
      at: `/* @__PURE__ */ make()`,
      hash: `/*#__PURE__*/ make()`,
      member: `/* @__PURE__ */ Object.freeze([1])`,
      nested: `/* @__PURE__ */ Object(/*#__PURE__*/ make())`,
      plain: `make()`,
      otherComment: `/* PURE */ make()`,
      sideArgument: `/* @__PURE__ */ Object(make())`,
      // The comment marks the outer call only: the inner one runs.
      calledResult: `/* @__PURE__ */ make().freeze({})`,
      calledTwice: `/* @__PURE__ */ make()(1)`,
    };
    const live = Object.entries(values)
      .filter(([, value]) => counts(`${make}export const c = ${value};\nexport const v = 1;\n`))
      .map(([name]) => name);
    expect(live).toEqual(["plain", "otherComment", "sideArgument", "calledResult", "calledTwice"]);
  });

  it("units on one line", () => {
    const code = `const a = () => one(), b = () => two(); function c() { three() } export { a, b, c };`;
    const at = read(code);
    const unit = (marker: string): number | undefined => at?.(code.indexOf(marker))?.unit;
    expect([unit("one()"), unit("two()"), unit("three()")]).toEqual([
      code.indexOf("a ="),
      code.indexOf("b ="),
      code.indexOf("function c"),
    ]);
    expect([counts(code, asks("a"), "one()"), counts(code, asks("a"), "two()")]).toEqual([
      true,
      false,
    ]);
    // The `const` keyword is in no declarator.
    expect([unit("const"), counts(code, undefined, "const")]).toEqual([undefined, true]);
  });

  it("export specifiers", () => {
    const local = `import { spawn } from "x";\nexport { spawn as fire };\nexport const v = 1;\n`;
    const from = `export { spawn as fire } from "x";\nexport const v = 1;\n`;
    const star = `export * from "x";\nexport const v = 1;\n`;
    const namespace = `export * as ns from "x";\n`;
    expect([
      counts(local, asks("v"), "spawn as"),
      counts(local, asks("fire"), "spawn as"),
      counts(local, ALL, "spawn as"),
      counts(from, asks("v"), "spawn as"),
      counts(from, asks("fire"), "spawn as"),
      counts(star, undefined, "export *"),
      counts(star, asks(), "export *"),
      counts(star, asks("other"), "export *"),
      counts(star, ALL, "export *"),
      counts(namespace, asks("ns"), "export *"),
    ]).toEqual([false, true, true, false, true, false, false, true, true, true]);
  });

  it("unknown asks count", () => {
    const code = `function lost() { use(); }\nexport const a = 1;\n`;
    const starred = `export * from "x";\n${code}`;
    expect([
      counts(code, asks("a")),
      counts(code, WHOLE),
      counts(code, asks("nope")),
      counts(starred, asks("nope")),
      // `export *` gives no default.
      counts(starred, asks("default")),
    ]).toEqual([false, true, true, false, true]);
  });

  it("unread modules", () => {
    const f = `function lost() { use(); }\n`;
    const modules: Readonly<Record<string, readonly [string, string?]>> = {
      esm: [`${f}export const a = 1;\n`],
      ownNames: [`const module = 1;\nconst exports = 2;\n${f}export { module, exports };\n`],
      member: [`${f}export const a = (o) => o.exports + o.module;\n`],
      indirectEval: [`${f}export const a = (text) => (0, eval)(text);\n`],
      commonJs: [`${f}require("x");\n`],
      noExport: [f],
      moduleExports: [`${f}module.exports = 1;\nexport const a = 1;\n`],
      exportsName: [`${f}exports.a = 1;\nexport const a = 1;\n`],
      directEval: [`${f}export const a = (text) => eval(text);\n`],
      // With an import, the module has ESM syntax too.
      exportEquals: [`import y from "x";\n${f}export = lost;\n`, "m.ts"],
      importEquals: [`import y from "x";\nimport r = require("z");\n${f}`, "m.ts"],
      jsx: [`${f}export const a = () => <p />;\n`, "m.jsx"],
    };
    const unread = Object.entries(modules)
      .filter(([, [code, file]]) => read(code, file) === undefined)
      .map(([name]) => name);
    expect(unread).toEqual([
      "commonJs",
      "noExport",
      "moduleExports",
      "exportsName",
      "directEval",
      "exportEquals",
      "importEquals",
      "jsx",
    ]);
  });
});
