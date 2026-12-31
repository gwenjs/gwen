// The pages of the build flags say when a note is printed, in English and in French.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (page: string): string =>
  readFileSync(new URL(`../../../../docs/${page}`, import.meta.url), "utf8");

describe("docs — the notes of the build", () => {
  it("note docs", () => {
    const flags = read("advanced/build-flags.md");
    expect(flags).toContain("only when the build cannot read something in your own code");
    expect(flags).toContain("`engine.debug: true`");
    const drapeaux = read("fr/advanced/build-flags.md");
    expect(drapeaux).toContain(
      "seulement quand le build ne peut pas lire quelque chose dans votre propre code",
    );
    expect(drapeaux).toContain("`engine.debug: true`");
    expect(read("api/kit.md")).toContain("With `topLevel: true`");
    expect(read("fr/api/kit.md")).toContain("Avec `topLevel: true`");
  });
});
