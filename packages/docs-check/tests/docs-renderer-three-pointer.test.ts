import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const SITE = "https://gwenjs.github.io/renderer-three";
const ANCHORS = [
  "renderer-three-webgl-unavailable",
  "renderer-three-not-mounted",
  "renderer-three-object-already-attached",
];

function text(rel: string): string {
  const full = path.join(root, rel);
  expect(existsSync(full), `${rel} exists`).toBe(true);
  return readFileSync(full, "utf8");
}

describe("the @gwenjs/renderer-three pointer", () => {
  it.each([
    ["docs/api/renderer-three.md", SITE],
    ["docs/fr/api/renderer-three.md", `${SITE}/fr`],
  ])(
    "%s names the plugin repository, site, guide pages, gwen add @gwenjs/renderer-three, the three peers and the three error anchors",
    (rel, base) => {
      const page = text(rel);
      expect(page).toContain("https://github.com/gwenjs/renderer-three");
      expect(page).toContain(`](${base}/)`);
      expect(page).toContain(`](${base}/getting-started)`);
      expect(page).toContain(`](${base}/guide/poses)`);
      expect(page).toContain(`](${base}/guide/lifecycle)`);
      expect(page).toContain(`](${base}/api/)`);
      expect(page).toContain(`](${base}/api/errors)`);
      for (const anchor of ANCHORS) {
        expect(page).toContain(`${base}/api/errors#${anchor}`);
      }
      expect(page).toContain("gwen add @gwenjs/renderer-three");
      for (const peer of ["@gwenjs/core", "@gwenjs/kit", "@gwenjs/schema"]) {
        expect(page).toContain(peer);
      }
    },
  );

  it("both sidebars list @gwenjs/renderer-three in the API reference", () => {
    const config = text("docs/.vitepress/config.ts");
    expect(config).toContain("{ text: '@gwenjs/renderer-three', link: '/api/renderer-three' }");
    expect(config).toContain("{ text: '@gwenjs/renderer-three', link: '/fr/api/renderer-three' }");
  });

  it.each(["docs/api/errors.md", "docs/fr/api/errors.md"])(
    "%s keeps the RENDERER_THREE row on the plugin docsBase and links the plugin errors page",
    (rel) => {
      const page = text(rel);
      const row = page.split("\n").find((line) => line.startsWith("| `RENDERER_THREE`")) ?? "";
      expect(row).toContain("`@gwenjs/renderer-three` (gwenjs/renderer-three)");
      expect(row).toContain("`RendererThreeErrorCodes`");
      expect(row).toContain(`\`${SITE}\``);
      expect(page).toContain(`(${SITE}/api/errors)`);
    },
  );

  it.each([
    ["docs/api/errors.md", "reports `WEBGL_UNAVAILABLE` on `engine.errors`"],
    ["docs/fr/api/errors.md", "signale `WEBGL_UNAVAILABLE` sur `engine.errors`"],
  ])(
    "%s reports WEBGL_UNAVAILABLE on engine.errors and does not say it throws",
    (rel, reported) => {
      const page = text(rel);
      const sentence = page.split("\n").find((line) => line.startsWith("`RENDERER_THREE`")) ?? "";
      expect(sentence).toContain("engine.errors");
      expect(sentence).not.toMatch(/(throws|lève)(?:(?!reports|signale)[^.])*`WEBGL_UNAVAILABLE`/);
      expect(sentence).toContain(reported);
    },
  );
});
