import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { repoRoot } from "../src/deprecated-walker.js";

const SCHEMA_PAGES = ["docs/api/schema.md", "docs/fr/api/schema.md"];
const CORE_PAGES = ["docs/api/core.md", "docs/fr/api/core.md"];
const PLUGIN_PAGES = ["docs/kit/custom-plugin.md", "docs/fr/kit/custom-plugin.md"];

function page(relative: string): string {
  return readFileSync(path.join(repoRoot, relative), "utf8");
}

/** Names exported by `packages/schema/src/introspection.ts`. */
function contractExports(): string[] {
  const source = page("packages/schema/src/introspection.ts");
  return [...source.matchAll(/^export (?:const|interface|type) (\w+)/gm)].flatMap((match) =>
    match[1] === undefined ? [] : [match[1]],
  );
}

describe("introspection docs", () => {
  it.each(SCHEMA_PAGES)("%s documents every export of the introspection contract", (file) => {
    const text = page(file);
    const names = contractExports();
    expect(names.length).toBeGreaterThan(10);
    for (const name of names) {
      const typeName = /^[A-Z][a-z]/.test(name);
      if (typeName) expect(text).toMatch(new RegExp(`^### ${name}$`, "m"));
      else expect(text).toContain(`\`${name}\``);
    }
  });

  it.each([
    [
      "docs/api/schema.md",
      "docs/fr/api/schema.md",
      "## Introspection contract",
      "## Contrat d'introspection",
    ],
  ])(
    "%s and its French twin give the introspection section the same shape",
    (english, french, enTitle, frTitle) => {
      const shape = (file: string, title: string): number[] => {
        const text = page(file);
        const start = text.indexOf(`\n${title}\n`);
        expect(start).toBeGreaterThanOrEqual(0);
        const rest = text.slice(start + 1);
        const end = rest.slice(title.length).search(/\n## /);
        const section = end < 0 ? rest : rest.slice(0, title.length + end);
        return [...section.matchAll(/^(#{2,6}) /gm)].map((match) => match[1]?.length ?? 0);
      };
      expect(shape(french, frTitle)).toEqual(shape(english, enTitle));
    },
  );

  it.each(PLUGIN_PAGES)("%s lists introspection in every list of engine-owned keys", (file) => {
    const lists = page(file)
      .split("\n")
      .filter((line) => line.includes("`wasm:bridge`") && line.includes("`transform:3d`"));
    expect(lists).toHaveLength(4);
    for (const line of lists) expect(line).toContain("`introspection`");
  });

  it.each(CORE_PAGES)("%s names the introspection engine option", (file) => {
    expect(page(file)).toContain("introspection.maxPageSize");
  });
});
