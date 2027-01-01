// The pages of the kit and of the build flags name the `method` rule and its limits.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (page: string): string =>
  readFileSync(new URL(`../../../../docs/${page}`, import.meta.url), "utf8");

describe("docs — the method rule", () => {
  it("docs name the rule", () => {
    const kit = read("api/kit.md");
    expect(kit).toContain("- `{ method, option }`");
    expect(kit).toContain("read for its value, or destructured");
    expect(kit).toContain("only tests or computes (`if (x.shake)`, `x.shake * 2`) does not count");
    expect(kit).toContain("For `x[name](…)` it does not warn: `engine.debug: true` lists it.");
    expect(kit).toContain("under `false` it warns.");
    expect(kit).toContain("every object with that method counts, so give this rule");
    expect(kit).toContain("`Reflect.apply`) is not seen: `features.<name>: true` keeps");
    const french = read("fr/api/kit.md");
    expect(french).toContain("- `{ method, option }`");
    expect(french).toContain("lue pour sa valeur, ou déstructurée");
    expect(french).toContain(
      "ne fait que tester ou calculer (`if (x.shake)`, `x.shake * 2`) ne compte pas",
    );
    expect(french).toContain(
      "Pour `x[name](…)`, elle n'avertit pas : `engine.debug: true` le liste.",
    );
    expect(french).toContain("sous `false` elle avertit.");
    expect(french).toContain("tout objet qui a cette méthode compte : donnez cette règle");
    expect(french).toContain("`Reflect.apply`) n'est pas vu : `features.<name>: true` garde");
    expect(read("advanced/build-flags.md")).toContain("a `method` rule of a module");
    expect(read("fr/advanced/build-flags.md")).toContain("une règle `method` d'un module");
  });

  it("docs say an unread name prints no warning under false", () => {
    expect(read("advanced/build-flags.md")).toContain(
      "For `x[name](…)` of a `method` rule it does not warn: `engine.debug: true` lists it.",
    );
    expect(read("fr/advanced/build-flags.md")).toContain(
      "Pour `x[name](…)` d'une règle `method`, il n'y a pas d'avertissement : `engine.debug: true` le liste.",
    );
    expect(read("api/kit.md")).toContain(
      "For `x[name](…)` it does not warn: `engine.debug: true` lists it.",
    );
    expect(read("fr/api/kit.md")).toContain(
      "Pour `x[name](…)`, elle n'avertit pas : `engine.debug: true` le liste.",
    );
  });

  it("docs say which tested reads still count", () => {
    const english =
      "A `for` test, a `switch` value and a read beside `&&`, `||` or `??` still count.";
    expect(read("api/kit.md")).toContain(english);
    expect(read("fr/api/kit.md")).toContain(
      "Le test d'un `for`, la valeur d'un `switch` et une lecture à côté de `&&`, `||` ou `??` comptent encore.",
    );
    // The JSDoc of `GwenFeatureRule`, its line breaks folded
    const source = new URL("../../../schema/src/features.ts", import.meta.url);
    const jsdoc = readFileSync(source, "utf8").replaceAll(/\n \*\s*/g, " ");
    expect(jsdoc).toContain(`(\`if (x.shake)\`, \`x.shake * 2\`) does not. ${english}`);
  });
});
