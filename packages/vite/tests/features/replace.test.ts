import { describe, expect, it } from "vitest";
import { flagEdits } from "../../src/features/replace.js";

const DEFINES = { __GWEN_SCENE_STACK__: "false" };

describe("flagEdits", () => {
  it("flagEdits replaces the identifier only and gives undefined with no flag", () => {
    const code = [
      "declare const __GWEN_SCENE_STACK__: boolean;",
      "// __GWEN_SCENE_STACK__ in a comment",
      'const name = "__GWEN_SCENE_STACK__";',
      'const a = typeof __GWEN_SCENE_STACK__ !== "undefined" ? __GWEN_SCENE_STACK__ : true;',
      "",
    ].join("\n");
    const result = flagEdits("x.ts", code, DEFINES);
    expect(result?.code).toBe(
      [
        "declare const __GWEN_SCENE_STACK__: boolean;",
        "// __GWEN_SCENE_STACK__ in a comment",
        'const name = "__GWEN_SCENE_STACK__";',
        'const a = typeof false !== "undefined" ? false : true;',
        "",
      ].join("\n"),
    );
    expect(flagEdits("x.ts", "export const one = 1;\n", DEFINES)).toBeUndefined();

    // Only a read of the free flag is replaced: a name in any other role is left as written.
    const FLAG = "__GWEN_SCENE_STACK__";
    const read = `const read = ${FLAG};`;
    const kept: Record<string, string> = {
      "member property": `const m = x.${FLAG};`,
      "object key": `const o = { ${FLAG}: 1 };`,
      "shorthand property": `const s = { ${FLAG} };`,
      "function parameter": `function f(${FLAG}) { return ${FLAG}; }`,
      "arrow parameter": `const g = (${FLAG}) => ${FLAG};`,
      "block binding": `{ const ${FLAG} = 1; use(${FLAG}); }`,
      "catch parameter": `try {} catch (${FLAG}) { use(${FLAG}); }`,
      "class member": `class C { ${FLAG} = 1; static ${FLAG}() {} }`,
      "type query": `type T = typeof ${FLAG};`,
    };
    // A name the module imports is its own binding: the read after it is not the flag.
    const imports = `import { ${FLAG} } from "m";\n${read}\n`;
    expect(flagEdits("x.ts", imports, DEFINES)).toBeUndefined();
    for (const [label, source] of Object.entries(kept)) {
      expect(flagEdits("x.ts", `${source}\n${read}\n`, DEFINES)?.code, label).toBe(
        `${source}\nconst read = false;\n`,
      );
    }
  });
});
