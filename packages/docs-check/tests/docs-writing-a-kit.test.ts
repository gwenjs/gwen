import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const EN = "docs/kit/writing-a-kit.md";
const FR = "docs/fr/kit/writing-a-kit.md";
const PAGES: readonly string[] = [EN, FR];
const FIXTURE = "packages/integration/tests/fixtures/first-kit";

function text(rel: string): string {
  const full = path.join(root, rel);
  return existsSync(full) ? readFileSync(full, "utf8") : "";
}

/** What `<<<` lines name, from the repository root, in their order. */
function includes(page: string): string[] {
  return [...page.matchAll(/^<<< @\/\.\.\/([^\s{#]+)/gm)].map((match) => match[1] ?? "");
}

/** The info string of every fence the page writes itself. */
function fences(page: string): string[] {
  const marks = [...page.matchAll(/^\s*```(.*)$/gm)].map((match) => match[1] ?? "");
  return marks.filter((_, index) => index % 2 === 0);
}

/** The files of the kit of the fixture, from its folder. */
function kitFiles(): string[] {
  const kit = path.join(root, FIXTURE, "kit");
  if (!existsSync(kit)) return [];
  return readdirSync(kit, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(kit, path.join(entry.parentPath, entry.name)))
    .filter((file) => !/(^|\/)(node_modules|dist)\//.test(file));
}

/** The `## … {#id}` sections of a page, by id, in their order. */
function sections(page: string): Map<string, string> {
  return new Map(
    page
      .split(/^## /m)
      .slice(1)
      .map((part) => [/^.*\{#([a-z-]+)\}/.exec(part)?.[1] ?? "", part]),
  );
}

describe("writing a kit docs", () => {
  it("both pages include the same files of the first kit", () => {
    for (const rel of PAGES) expect(existsSync(path.join(root, rel)), rel).toBe(true);
    const files = kitFiles();
    expect(files).not.toEqual([]);
    const english = includes(text(EN));
    expect(english).not.toEqual([]);
    expect(includes(text(FR))).toEqual(english);
    for (const file of english) {
      expect(file.startsWith(`${FIXTURE}/`), file).toBe(true);
      expect(existsSync(path.join(root, file)), file).toBe(true);
    }
    for (const rel of PAGES) {
      const shown = (file: string): boolean =>
        english.includes(`${FIXTURE}/kit/${file}`) || text(rel).includes(`\`${file}\``);
      expect(
        files.filter((file) => !shown(file)),
        rel,
      ).toEqual([]);
      expect(
        fences(text(rel)).filter((info) => info !== "ts check"),
        rel,
      ).toEqual([]);
    }
  });

  it("both pages open with the principle and sit before Composing Plugins", () => {
    const principle: readonly [string, readonly string[]][] = [
      [EN, ["superset of plugins", "composables", "helpers", "what they want", "how they want"]],
      [FR, ["sur-ensemble de plugins", "composables", "helpers", "ce qu'il veut", "comme il veut"]],
    ];
    for (const [rel, words] of principle) {
      expect(existsSync(path.join(root, rel)), rel).toBe(true);
      const opening = text(rel).split(/^## /m)[0] ?? "";
      expect(
        words.filter((word) => !opening.includes(word)),
        rel,
      ).toEqual([]);
      const parts = sections(text(rel));
      expect([...parts.keys()], rel).toEqual(["kit", "config", "scene", "check", "install"]);
      const shows = (id: string, file: string): boolean =>
        includes(parts.get(id) ?? "").includes(`${FIXTURE}/${file}`);
      expect(shows("kit", "kit/package.json"), rel).toBe(true);
      expect(shows("config", "game/gwen.config.ts"), rel).toBe(true);
      expect(shows("scene", "game/src/scenes/level.ts"), rel).toBe(true);
      for (const word of [
        "gwen-conformance check --profile kit",
        "public-api.snap.json",
        "README.md",
        "LICENSE",
      ]) {
        expect(parts.get("check"), rel).toContain(word);
      }
      expect(shows("install", "game/package.json"), rel).toBe(true);
      expect(parts.get("install"), rel).toMatch(rel === EN ? /not on npm/ : /pas encore sur npm/);
    }
    const config = text("docs/.vitepress/config.ts");
    expect(config).toMatch(
      /\{ text: 'Writing a Kit', link: '\/kit\/writing-a-kit' \},\s+\{ text: 'Composing Plugins'/,
    );
    expect(config).toMatch(
      /\{ text: 'Créer un kit', link: '\/fr\/kit\/writing-a-kit' \},\s+\{ text: 'Composer des plugins'/,
    );
    expect(text("docs/kit/overview.md").split("## Next Steps")[1]).toContain(
      "](/kit/writing-a-kit)",
    );
    expect(text("docs/fr/kit/overview.md").split("## Prochaines étapes")[1]).toContain(
      "](/fr/kit/writing-a-kit)",
    );
  });
});
