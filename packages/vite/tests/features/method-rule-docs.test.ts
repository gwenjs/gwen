// The pages of the kit and of the build flags name the `method` rule and its limits.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (page: string): string =>
  readFileSync(new URL(`../../../../docs/${page}`, import.meta.url), "utf8");

describe("docs — the method rule", () => {
  it("docs name the rule", () => {
    const kit = read("api/kit.md");
    expect(kit).toContain("- `{ method, option }`");
    expect(kit).toContain("even in a condition, or destructured");
    expect(kit).toContain("under `false` it warns.");
    expect(kit).toContain("every object with that method counts, so give this rule");
    expect(kit).toContain("`Reflect.apply`) is not seen: `features.<name>: true` keeps");
    const french = read("fr/api/kit.md");
    expect(french).toContain("- `{ method, option }`");
    expect(french).toContain("même dans une condition, ou déstructurée");
    expect(french).toContain("sous `false` elle avertit.");
    expect(french).toContain("tout objet qui a cette méthode compte : donnez cette règle");
    expect(french).toContain("`Reflect.apply`) n'est pas vu : `features.<name>: true` garde");
    expect(read("advanced/build-flags.md")).toContain("a `method` rule of a module");
    expect(read("fr/advanced/build-flags.md")).toContain("une règle `method` d'un module");
  });
});
