// gwen:features — the marks on a `defineScene` that passes on the options of its caller.
import { describe, expect, it } from "vitest";
import type { FeatureUse } from "../../src/features/names.js";
import { featureUsesIn } from "../../src/features/scan.js";

const FOUR = ["sceneStack", "sceneKeepAlive", "sceneGuards", "scenePreload"];
const HEAD = `import { defineScene } from "@gwenjs/core/scene";\n`;
const FORMS = { whole: "level", spread: "{ ...level }", key: "{ overlay: level.overlay }" };

/** The uses of the four option features of one module. */
function usesOf(code: string, marks = true, id = "a.js"): FeatureUse[] {
  const no = undefined;
  const uses = featureUsesIn(HEAD + code, id, no, no, no, no, no, no, marks);
  return uses.filter((use) => FOUR.includes(use.feature));
}

/** One side of the marked uses, as `feature doubt`. */
const side = (code: string, tied: boolean): string[] =>
  usesOf(code)
    .filter((use) => use.tie?.tied === tied)
    .map((use) => `${use.feature}${use.doubt ? " doubt" : ""}`);

const isMarked = (code: string): boolean => usesOf(code).some((use) => use.tie !== undefined);

interface Shape {
  readonly statements?: string;
  readonly params?: string;
  readonly name?: string;
  readonly setup?: string;
  readonly options?: string;
}

/** An exported function of a package around one `defineScene`. */
const fn = (shape: Shape): string => {
  const { statements = "", params = "name, level", name = "name" } = shape;
  const { setup = "() => 1", options = FORMS.whole } = shape;
  return `export function defineLevel(${params}) {\n  ${statements}\n  return defineScene(${name}, ${setup}, ${options});\n}\n`;
};

/** By case, the forms of `FORMS` that are marked. */
function markedForms(cases: Readonly<Record<string, Shape>>): Record<string, string[]> {
  return Object.fromEntries(
    Object.entries(cases).map(([name, shape]) => [
      name,
      Object.entries(FORMS).flatMap(([form, options]) =>
        isMarked(fn({ ...shape, options })) ? [form] : [],
      ),
    ]),
  );
}

const every = (cases: Readonly<Record<string, Shape>>, forms: readonly string[]) =>
  Object.fromEntries(Object.keys(cases).map((name) => [name, forms]));

describe("gwen:features — marks of passed-on options", () => {
  it("each passed-on form is marked", () => {
    const scene = (options: string) => `defineScene(name, () => 1, ${options})`;
    const shapes: Record<string, readonly [binding: string, code: (options: string) => string]> = {
      arrow: ["defineLevel", (o) => `export const defineLevel = (name, level) => ${scene(o)};\n`],
      declaration: ["defineLevel", (o) => fn({ options: o })],
      defaultArrow: ["default", (o) => `export default (name, level) => ${scene(o)};\n`],
      defaultFunction: [
        "default",
        (o) => `export default function (name, level) { return ${scene(o)}; }\n`,
      ],
      defaultNamed: [
        "make",
        (o) => `export default function make(name, level) { return ${scene(o)}; }\n`,
      ],
    };
    const doubted = FOUR.map((feature) => `${feature} doubt`);
    const base: Record<string, string[]> = { whole: doubted, spread: doubted, key: ["sceneStack"] };
    for (const [shape, [binding, code]] of Object.entries(shapes)) {
      for (const [form, options] of Object.entries(FORMS)) {
        const text = code(options);
        const plain = usesOf(text, false);
        const tie = { kind: "options", binding, index: 1, tied: false };
        expect({ shape, form, uses: usesOf(text) }).toEqual({
          shape,
          form,
          uses: plain.map((use) => ({ ...use, tie })),
        });
        expect(plain.map((use) => `${use.feature}${use.doubt ? " doubt" : ""}`)).toEqual(
          base[form],
        );
        expect(plain.filter((use) => "tie" in use)).toEqual([]);
      }
    }
    const first = `export const defineLevel = (level) => defineScene(level.name, () => 1, level);\n`;
    expect(usesOf(first)[0]?.tie).toMatchObject({ index: 0, tied: false });
    // A copy: what a helper gets does not change it after it is made.
    for (const built of [
      fn({ name: "name", setup: "globalThis.build(level)", options: FORMS.spread }),
      fn({ setup: "() => globalThis.build(level)", options: FORMS.spread }),
    ]) {
      expect([side(built, false), side(built, true)]).toEqual([doubted, []]);
    }
  });

  it("what the kit fixes stays", () => {
    const after = fn({ options: "{ ...level, keepAlive: true }" });
    const other = fn({ options: "{ overlay: level.modal, keepAlive: level.keepAlive }" });
    expect({ after: side(after, true), other: side(other, true) }).toEqual({
      after: ["sceneKeepAlive"],
      other: ["sceneStack"],
    });
    expect(side(other, false)).toEqual(["sceneStack", "sceneKeepAlive"]);
  });

  it("an argument not passed on", () => {
    const make = `(name, level) => defineScene(name, () => 1, level)`;
    const cases = {
      member: fn({ options: "level.scene" }),
      conditional: fn({ options: "level.a ? {} : level" }),
      spreadMember: fn({ options: "{ ...level.scene }" }),
      twoParams: fn({ params: "name, level, more", options: "{ ...level, ...more }" }),
      otherKey: fn({ options: "{ overlay: level.modal }" }),
      missing: fn({ params: "name", options: "globalThis.options" }),
      spreadArguments: `export const defineLevel = (...all) => defineScene(...all);\n`,
      noFunction: `const level = globalThis.o;\nexport const A = defineScene("a", () => 1, level);\n`,
      member2: `export const kit = { make: ${make} };\n`,
      method: `export default { make(name, level) { return defineScene(name, () => 1, level); } };\n`,
      nested: `export function outer() { const make = ${make}; return make; }\n`,
      wrapped: `export const made = globalThis.wrap(${make});\n`,
      declared: `export function outer() { ${fn({}).replace("export ", "")} return defineLevel; }\n`,
      // Local to its block: the top-level binding of that name is another one.
      block: `{\n  ${fn({}).replace("export ", "")}  defineLevel("x", { overlay: "modal" });\n}\nexport const defineLevel = 1;\n`,
      namespaceConst: `export namespace K { export const defineLevel = ${make}; }\n`,
      namespaceFunction: `export namespace K { ${fn({})} }\n`,
    };
    for (const [name, code] of Object.entries(cases)) {
      // TypeScript, for the namespaces.
      const plain = usesOf(code, false, "a.ts");
      expect({ name, uses: usesOf(code, true, "a.ts") }).toEqual({ name, uses: plain });
      expect({ name, used: plain.length > 0 }).toEqual({ name, used: true });
    }
    expect(isMarked(fn({}))).toBe(true);
  });

  it("a parameter used another way", () => {
    const reads: Record<string, Shape> = {
      member: { statements: `globalThis.log(level.blocks.length, level["depth"]);` },
      calledBelow: { setup: "() => level.blocks.map((one) => one)" },
    };
    /** Seen as written on the parameter, or not the parameter at all: no form is marked. */
    const written: Record<string, Shape> = {
      destructured: { params: "name, { ...level }" },
      defaulted: { params: "name, level = {}" },
      rest: { params: "name, ...level" },
      arguments: { statements: `arguments[1].overlay = "modal";` },
      evaluated: { statements: "eval(globalThis.text);" },
      replaced: { statements: "level = globalThis.other;" },
      member: { statements: `level.overlay = "modal";` },
      deleted: { statements: "delete level.overlay;" },
      counted: { statements: "level.depth++;" },
      looped: { statements: "for (level.overlay of globalThis.list);" },
      pattern: { statements: "[level.overlay] = globalThis.list;" },
      shorthand: { statements: "({ level } = globalThis.other);" },
      declared: { statements: "var level = globalThis.other;" },
      hoisted: { statements: "function level() {}" },
      inSetup: { setup: "() => { level.preload = globalThis.load; }" },
    };
    /** The parameter goes somewhere else: a copy stays the one `defineScene` got. */
    const given: Record<string, Shape> = {
      prepared: { name: "globalThis.prepare(level)" },
      assigned: { statements: "Object.assign(level, globalThis.more);" },
      method: { statements: "level.fix();" },
      constructed: { statements: "new level.Kind();" },
      tagged: { statements: "level.tag`a`;" },
      held: { statements: "globalThis.held = level;" },
      renamed: { statements: "const held = level;" },
      taken: { statements: "const { blocks } = level;" },
      wrapped: { statements: "globalThis.fix({ level });" },
      keptInSetup: { setup: "() => globalThis.keep(level)" },
    };
    expect(markedForms(reads)).toEqual(every(reads, ["whole", "spread", "key"]));
    expect(markedForms(written)).toEqual(every(written, []));
    expect(markedForms(given)).toEqual(every(given, ["spread", "key"]));
    const renamed = fn({ statements: "const held = level;", options: "held" });
    const itself = `export const defineLevel = function own(name, level) {\n  globalThis.again = own;\n  return defineScene(name, () => 1, level);\n};\n`;
    expect([isMarked(renamed), isMarked(itself)]).toEqual([false, false]);
  });

  it("a wrapped eval is direct", () => {
    const cases = {
      wrapped: { statements: "(eval)(globalThis.text);" },
      typed: { statements: "((eval))(globalThis.text);" },
    };
    const indirect = { sequence: { statements: "(0, eval)(globalThis.text);" } };
    expect(markedForms(cases)).toEqual(every(cases, []));
    expect(markedForms(indirect)).toEqual(every(indirect, ["whole", "spread", "key"]));
  });

  it("a written shadow beside a copy", () => {
    const shadows: Record<string, Shape> = {
      caught: { statements: "try { globalThis.f(); } catch (level) { level.a = 1; }" },
      classed: { statements: "{ class level {} level.a = 1; }" },
      classExpression: {
        statements: "globalThis.f(class level { static made = (level.a = 1); });",
      },
      functionExpression: { statements: "globalThis.f(function level() { level.a = 1; });" },
    };
    /** The parameter is written outside the shadow. */
    const written: Record<string, Shape> = {
      afterCatch: { statements: "try {} catch (level) {} level.a = 1;" },
      afterClass: { statements: "{ class level {} } level.a = 1;" },
    };
    expect(markedForms(shadows)).toEqual(every(shadows, ["whole", "spread", "key"]));
    expect(markedForms(written)).toEqual(every(written, []));
  });

  it("a shadow around a copy", () => {
    const around: Record<string, readonly [head: string, tail: string]> = {
      caught: ["try { globalThis.f(); } catch (level) {", "}"],
      classed: [`{ class level { static overlay = "modal"; }`, "}"],
      switched: ["switch (globalThis.x) { case 1: class level {}", "}"],
    };
    const marked = Object.entries(around).flatMap(([name, [head, tail]]) =>
      Object.entries(FORMS).flatMap(([form, options]) => {
        const code = `export function defineLevel(name, level) {\n  ${head} return defineScene(name, () => 1, ${options}); ${tail}\n}\n`;
        return isMarked(code) ? [`${name} ${form}`] : [];
      }),
    );
    // The value of a class expression: the call is in its static field.
    const inClass = Object.entries(FORMS).flatMap(([form, options]) => {
      const made = `(class level { static made = defineScene(name, () => 1, ${options}); }).made`;
      const code = `export function defineLevel(name, level) {\n  return ${made};\n}\n`;
      return isMarked(code) ? [`classExpression ${form}`] : [];
    });
    expect([...marked, ...inClass]).toEqual([]);
  });

  it("this takes no index", () => {
    const indexes = (params: string) =>
      Object.values(FORMS).map((options) => {
        const code = fn({ params, options });
        return usesOf(code, true, "a.ts")[0]?.tie?.index;
      });
    expect({
      second: indexes("this: Window, name, level"),
      first: indexes("this: Window, level, name"),
    }).toEqual({ second: [1, 1, 1], first: [0, 0, 0] });
  });
});
