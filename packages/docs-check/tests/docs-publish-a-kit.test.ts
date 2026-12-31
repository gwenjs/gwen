import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
/** The config of the kit that the integration tests build, install and play. */
const CONFIG = "packages/integration/tests/fixtures/publish-kit/kit/vite.config.ts";

function text(rel: string): string {
  const full = path.join(root, rel);
  return existsSync(full) ? readFileSync(full, "utf8") : "";
}

const PAGES = [
  {
    page: "docs/kit/publish-a-kit.md",
    from: "docs/kit/writing-a-kit.md",
    link: "](/kit/publish-a-kit)",
    api: "](/api/vite#gwen-library)",
    words: ["no stamp", "next major"],
  },
  {
    page: "docs/fr/kit/publish-a-kit.md",
    from: "docs/fr/kit/writing-a-kit.md",
    link: "](/fr/kit/publish-a-kit)",
    api: "](/fr/api/vite#gwen-library)",
    words: ["aucun tampon", "prochaine majeure"],
  },
] as const;

describe("publish a kit docs", () => {
  it("both pages publish the fixture kit", () => {
    for (const { page, from, link, api, words } of PAGES) {
      expect(existsSync(path.join(root, page)), page).toBe(true);
      const shown = text(page);
      expect(shown, page).toContain(`<<< @/../${CONFIG}`);
      expect(text(CONFIG), CONFIG).toContain("plugins: [gwenLibrary()]");
      const needed = [
        "peerDependencies",
        "`files`",
        "sideEffects",
        "exports",
        "`types`",
        "gwen-conformance check --profile kit",
        "`gwen()`",
        "`gwenVitePlugin()`",
        "__GWEN_DEV__",
        api,
        ...words,
      ];
      expect(
        needed.filter((word) => !shown.includes(word)),
        page,
      ).toEqual([]);
      // Another page decides what a kit does with chunk columns.
      expect(shown, page).not.toMatch(/chunk|column|colonne/i);
      expect(text(from), from).toContain(link);
    }
  });

  it("both sidebars list the page right after Writing a kit", () => {
    const config = text("docs/.vitepress/config.ts");
    expect(config).toMatch(
      /\{ text: 'Writing a Kit', link: '\/kit\/writing-a-kit' \},\s+\{ text: 'Publish a Kit', link: '\/kit\/publish-a-kit' \}/,
    );
    expect(config).toMatch(
      /\{ text: 'Créer un kit', link: '\/fr\/kit\/writing-a-kit' \},\s+\{ text: 'Publier un kit', link: '\/fr\/kit\/publish-a-kit' \}/,
    );
  });
});
