import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const COMPONENT_PAGES = ["docs/essentials/components.md", "docs/fr/essentials/components.md"];

function lines(file: string): string[] {
  return readFileSync(path.join(repoRoot, file), "utf8").split("\n");
}

describe("Types.entity in the component pages", () => {
  it.each(COMPONENT_PAGES)("%s lists Types.entity with its { index, generation } value", (file) => {
    const row = lines(file).find((line) => line.startsWith("| `Types.entity`"));
    expect(row).toBeDefined();
    expect(row).toContain("{ index, generation }");
  });

  it("docs/essentials/components.md names the index and generation lanes as Uint32Array", () => {
    const sentence = lines("docs/essentials/components.md").find(
      (line) => line.includes("`chunk.get(Def)`") && line.includes("`Types.entity`"),
    );
    expect(sentence).toBeDefined();
    expect(sentence).toMatch(/`Types\.entity` is `\{ index, generation \}`, both `Uint32Array`/);
  });
});

const SYSTEM_GUIDES = ["docs/essentials/systems.md", "docs/fr/essentials/systems.md"];

/** The lines of the section opened by the first heading that matches, up to the next heading of the same or a higher level. */
function sectionOf(file: string, heading: RegExp): string[] {
  const all = lines(file);
  const start = all.findIndex((line) => heading.test(line));
  if (start < 0) return [];
  const level = (all[start] ?? "").match(/^#+/)?.[0].length ?? 1;
  const rest = all.slice(start + 1);
  const end = rest.findIndex((line) => {
    const hashes = line.match(/^(#+) /)?.[1]?.length;
    return hashes !== undefined && hashes <= level;
  });
  return [all[start] ?? "", ...(end < 0 ? rest : rest.slice(0, end))];
}

describe("useComponentLookup in the guides", () => {
  it.each(SYSTEM_GUIDES)("%s documents useComponentLookup in the systems guide", (file) => {
    const section = sectionOf(file, /^#{2,4} .*useComponentLookup/);
    expect(section.length).toBeGreaterThan(0);
    const body = section.join("\n");
    expect(body).toContain("locate");
    expect(body).toContain("columns");
    expect(body).toContain("CORE:COMPONENT_LOOKUP_STALE");
  });

  it.each([
    [
      "docs/api/core.md",
      /^## `@gwenjs\/core\/system`/,
      "**Exports:**",
      /^#### useComponentLookup\(def\)/,
    ],
    ["docs/fr/api/core.md", /^## Systèmes/, null, /^#{3,4} useComponentLookup\(def\)/],
  ] as const)(
    "%s lists useComponentLookup in the system entry of the core API page",
    (file, entry, exportsLabel, heading) => {
      const section = sectionOf(file, entry);
      expect(section.length).toBeGreaterThan(0);
      if (exportsLabel !== null) {
        const exported = section.find((line) => line.startsWith(exportsLabel));
        expect(exported).toBeDefined();
        expect(exported).toContain("`useComponentLookup`");
      }
      expect(section.some((line) => heading.test(line))).toBe(true);
    },
  );
});
