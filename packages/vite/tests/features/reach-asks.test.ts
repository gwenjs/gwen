// gwen:features reach — what the modules of a graph ask of each other, to a fixed point.
import { describe, expect, it } from "vitest";
import { asksOf, type LinkedModule } from "../../src/features/asks.js";
import { reachOf, reaches, type Asked } from "../../src/features/reach.js";
import { takesOf } from "../../src/features/takes.js";
import { parseModule } from "../../src/pipeline/parse.js";

/** Module id to its text. A source of one of these ids resolves to it, any other is external. */
type Files = Readonly<Record<string, string>>;

function linked(files: Files, id: string, code: string): LinkedModule {
  const { program } = parseModule(`${id}.js`, code);
  const reach = reachOf(program, code);
  const takes = takesOf(program, reach);
  const sources = [...takes.takes.map((take) => take.source), ...takes.stars];
  const own = sources.filter((source) => Object.hasOwn(files, source));
  return { reach, takes, targets: new Map(own.map((source) => [source, source])) };
}

/**
 * Builds the graph, the `game` module whole. Gives the marks `use("…")` that count, and what is
 * asked of each module.
 */
function graph(
  files: Files,
  whole: readonly string[] = ["game"],
): { live: string[]; asked: ReadonlyMap<string, Asked> } {
  const modules = new Map(Object.entries(files).map(([id, code]) => [id, linked(files, id, code)]));
  const asked = asksOf(modules, new Set(whole));
  const live: string[] = [];
  for (const [id, code] of Object.entries(files)) {
    const at = modules.get(id)?.reach;
    for (const mark of code.matchAll(/use\("(\w+)"\)/g)) {
      if (reaches(at?.(mark.index)?.reach, asked.get(id))) live.push(mark[1] ?? "");
    }
  }
  return { live, asked };
}

/** A module of functions that each hold their mark. */
const marked = (...names: readonly string[]): string =>
  names.map((name) => `export function ${name}() { use("${name}"); }`).join("\n");

describe("reach over the modules of a graph", () => {
  it("re-exports pass on", () => {
    const files: Files = {
      game: `import { a, c } from "pkg";\nexport const g = [a, c];\n`,
      pkg: `export { b as a } from "named";\nexport * from "one";\nexport * from "two";\nexport * from "outside";\n`,
      named: marked("b", "z"),
      // `one` has `c` by its own star only.
      one: `export * from "deep";\n`,
      deep: marked("c", "y"),
      two: `function d() { use("d"); }\nexport function e() { d(); use("e"); }\n`,
    };
    const some = graph(files);
    const space = graph({ ...files, game: `import * as k from "pkg";\nexport const g = k;\n` });
    const whole = graph(files, ["game", "pkg"]);
    expect([
      some.live,
      some.asked.get("two")?.names.size,
      // One star owns the name: an external one beside it does not make the module whole.
      some.asked.get("pkg")?.whole,
      space.live,
      whole.live,
    ]).toEqual([["b", "c"], 0, false, ["b", "c", "y", "d", "e"], ["b", "c", "y", "d", "e"]]);
  });

  it("a call chain and a cycle", () => {
    // Each module is listed before the one that asks it: one pass over the list is not enough.
    const files: Files = {
      // The third package, which calls back.
      back: `import { far } from "lib";\nexport function again() { use("again"); far(); }\n`,
      lib: `import { again } from "back";\nexport function far() { use("far"); again(); }\nexport function idle() { use("idle"); }\n`,
      step: `import { far } from "lib";\nimport { go } from "entry";\nexport function next() { use("next"); far(); go(); }\nexport function other() { use("other"); }\n`,
      // One file, then a second one that imports the first back.
      entry: `import { next, other } from "step";\nfunction local() { next(); }\nexport function go() { use("go"); local(); }\nexport function stay() { use("stay"); other(); }\n`,
      ring2: `export * from "ring1";\n${marked("f", "g")}`,
      ring1: `export * from "ring2";\n`,
      loop2: `export { x } from "loop1";\n`,
      loop1: `export { x } from "loop2";\n`,
      game: `import { go } from "entry";\nimport { f } from "ring1";\nimport { x } from "loop1";\ngo(f, x);\n`,
    };
    expect(graph(files).live).toEqual(["again", "far", "next", "go", "f"]);
  });

  it("unread and unknown", () => {
    const files: Files = {
      // Nothing is asked of \`evaluated\`: it counts because it is unread.
      game: `import "evaluated";\nimport { nope } from "flat";\nexport const g = nope;\n`,
      // A direct \`eval\`: the module cannot be read this way.
      evaluated: `import { far } from "lib";\nexport * from "starred";\nfunction lost() { use("lost"); far(); }\nexport const a = (t) => eval(t);\n`,
      flat: `import { deep } from "other";\nfunction dead() { use("dead"); deep(); }\nexport const v = 1;\n`,
      lib: marked("far", "idle"),
      starred: marked("s"),
      other: marked("deep", "shallow"),
    };
    const { live, asked } = graph(files);
    expect([live, asked.get("evaluated")?.whole, asked.get("flat")?.whole]).toEqual([
      ["lost", "dead", "far", "s", "deep"],
      true,
      true,
    ]);
  });

  it("a key or a default of a pattern is no export", () => {
    const files: Files = {
      game: `import { key, fallback } from "pkg";\nexport const g = [key, fallback];\n`,
      // The pattern exports `held` and `other`: `key` and `fallback` come from the star.
      pkg: `export const { key: held, other = fallback } = load();\nexport * from "deep";\n`,
      deep: marked("key", "fallback"),
    };
    expect(graph(files).live).toEqual(["key", "fallback"]);
  });

  it("a name no star owns", () => {
    const top = (stars: string): string => `function dead() { use("top"); }\n${stars}`;
    const low = `${marked("low")}\nexport default function () { use("main"); }\n`;
    const nope = `import { nope } from "top";\nexport const g = nope;\n`;
    const cases: Readonly<Record<string, Files>> = {
      oneStar: { game: nope, top: top(`export * from "low";`), low },
      // Neither of the two stars of a cycle owns the name.
      cycle: {
        game: nope,
        top: top(`export * from "low";`),
        low: `export * from "top";\n${low}`,
      },
      // No star passes \`default\`, though the target has one.
      missingDefault: {
        game: `import d from "top";\nexport const g = d;\n`,
        top: top(`export * from "low";`),
        low,
      },
      external: { game: nope, top: top(`export * from "outside";\nexport * from "low";`), low },
      unreadTarget: {
        game: nope,
        top: top(`export * from "common";\nexport * from "low";`),
        common: `module.exports = {};\n`,
        low,
      },
    };
    const live = Object.entries(cases).map(([name, files]) => [name, graph(files).live]);
    const all = ["top", "low", "main"];
    expect(Object.fromEntries(live)).toEqual({
      oneStar: all,
      cycle: all,
      missingDefault: all,
      external: all,
      unreadTarget: all,
    });
  });
});
