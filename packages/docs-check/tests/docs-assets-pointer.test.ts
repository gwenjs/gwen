import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const SITE = "https://gwenjs.github.io/assets";

function text(rel: string): string {
  const full = path.join(root, rel);
  expect(existsSync(full), `${rel} exists`).toBe(true);
  return readFileSync(full, "utf8");
}

/** Text under `heading`, up to the next `## ` heading. */
function section(page: string, heading: string): string {
  const [, after = ""] = page.split(`\n${heading}\n`);
  return after.split("\n## ")[0] ?? "";
}

describe("the @gwenjs/assets pointer", () => {
  it.each([
    ["docs/api/assets.md", "## Peer dependencies"],
    ["docs/fr/api/assets.md", "## Dépendances peer"],
  ])(
    "%s names the plugin repository and site, gwen add @gwenjs/assets and, in its peer section, the four peer packages",
    (rel, heading) => {
      const page = text(rel);
      expect(page).toContain("https://github.com/gwenjs/assets");
      expect(page).toContain(`${SITE}/`);
      expect(page).toContain(`${SITE}/api/errors`);
      expect(page).toContain("gwen add @gwenjs/assets");
      const peers = section(page, heading);
      for (const peer of [
        "@gwenjs/core",
        "@gwenjs/kit",
        "@gwenjs/renderer-core",
        "@gwenjs/schema",
      ]) {
        expect(peers).toContain(peer);
      }
    },
  );

  it("both sidebars list @gwenjs/assets in the API reference", () => {
    const config = text("docs/.vitepress/config.ts");
    expect(config).toContain("{ text: '@gwenjs/assets', link: '/api/assets' }");
    expect(config).toContain("{ text: '@gwenjs/assets', link: '/fr/api/assets' }");
  });

  it.each(["docs/api/errors.md", "docs/fr/api/errors.md"])(
    "%s gives the ASSETS row its owner package and AssetsErrorCodes and links the plugin errors page",
    (rel) => {
      const page = text(rel);
      const row = page.split("\n").find((line) => line.startsWith("| `ASSETS`")) ?? "";
      expect(row).toContain("`@gwenjs/assets` (gwenjs/assets)");
      expect(row).toContain("`AssetsErrorCodes`");
      expect(row).toContain(`\`${SITE}\``);
      expect(page).toContain(`(${SITE}/api/errors)`);
    },
  );
});
