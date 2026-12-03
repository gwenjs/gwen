import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const SITE = "https://gwenjs.github.io/audio";
const PAGES = ["docs/api/audio.md", "docs/fr/api/audio.md"];
const ERRORS_PAGES = ["docs/api/errors.md", "docs/fr/api/errors.md"];

function text(rel: string): string {
  const full = path.join(root, rel);
  expect(existsSync(full), `${rel} exists`).toBe(true);
  return readFileSync(full, "utf8");
}

describe("the @gwenjs/audio pointer", () => {
  it.each(PAGES)(
    "%s names the plugin repository, its site, its errors page and the assets headless recipe",
    (rel) => {
      const page = text(rel);
      expect(page).toContain("https://github.com/gwenjs/audio");
      expect(page).toContain(`](${SITE}/)`);
      expect(page).toContain(`(${SITE}/api/errors)`);
      expect(page).toContain("(https://gwenjs.github.io/assets/api/#headless-audio)");
    },
  );

  it.each(PAGES)("%s shows gwen add @gwenjs/audio and the manual install", (rel) => {
    const page = text(rel);
    expect(page).toContain("gwen add @gwenjs/audio");
    expect(page).toContain("pnpm add @gwenjs/audio");
  });

  it.each(PAGES)("%s names the three peer packages", (rel) => {
    const page = text(rel);
    for (const peer of ["@gwenjs/core", "@gwenjs/kit", "@gwenjs/schema"]) {
      expect(page).toContain(peer);
    }
  });

  it("the English sidebar lists @gwenjs/audio in the API reference", () => {
    const config = text("docs/.vitepress/config.ts");
    expect(config).toContain("{ text: '@gwenjs/audio', link: '/api/audio' }");
  });

  it("the French sidebar lists @gwenjs/audio in the API reference", () => {
    const config = text("docs/.vitepress/config.ts");
    expect(config).toContain("{ text: '@gwenjs/audio', link: '/fr/api/audio' }");
  });

  it("both sidebars list @gwenjs/audio right after @gwenjs/assets", () => {
    const lines = text("docs/.vitepress/config.ts").split("\n");
    for (const prefix of ["/api", "/fr/api"]) {
      const at = lines.findIndex((line) => line.includes(`link: '${prefix}/assets'`));
      expect(at, `${prefix}/assets is in the sidebar`).toBeGreaterThanOrEqual(0);
      expect(lines[at + 1]).toContain(`{ text: '@gwenjs/audio', link: '${prefix}/audio' }`);
    }
  });

  it.each(ERRORS_PAGES)(
    "%s gives the AUDIO row its owner package and AudioErrorCodes and links the plugin errors page",
    (rel) => {
      const page = text(rel);
      const row = page.split("\n").find((line) => line.startsWith("| `AUDIO`")) ?? "";
      expect(row).toContain("`@gwenjs/audio` (gwenjs/audio)");
      expect(row).toContain("`AudioErrorCodes`");
      expect(row).toContain(`\`${SITE}\``);
      expect(page).toContain(`[gwenjs.github.io/audio/api/errors](${SITE}/api/errors)`);
    },
  );
});
