import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

function pageText(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8");
}

const NEEDS_MODULE = {
  en: "A manual Vite config needs the physics module",
  fr: "Une config Vite manuelle exige le module physics",
};
const DEPRECATED = {
  en: "`physics2dVitePlugin` is deprecated",
  fr: "`physics2dVitePlugin` est déprécié",
};
const MODULE_ROW = {
  en: "`definePhysicsModule` through `kit.addSourceTransform`",
  fr: "`definePhysicsModule` via `kit.addSourceTransform`",
};

const PAGES = [
  { file: "docs/advanced/build-pipeline.md", kept: [MODULE_ROW.en] },
  { file: "docs/fr/advanced/build-pipeline.md", kept: [MODULE_ROW.fr] },
  { file: "docs/api/physics2d.md", kept: [DEPRECATED.en, NEEDS_MODULE.en] },
  { file: "docs/fr/api/physics2d.md", kept: [DEPRECATED.fr, NEEDS_MODULE.fr] },
  { file: "docs/api/physics3d.md", kept: [NEEDS_MODULE.en] },
  { file: "docs/fr/api/physics3d.md", kept: [NEEDS_MODULE.fr] },
  { file: "docs/physics/physics2d-composables.md", kept: [DEPRECATED.en, NEEDS_MODULE.en] },
  { file: "docs/fr/physics/physics2d-composables.md", kept: [DEPRECATED.fr, NEEDS_MODULE.fr] },
];

describe("layer inlining docs", () => {
  it("pages name physics:layer-inline, drop gwen:layer-inline", () => {
    expect(PAGES).toHaveLength(8);
    for (const page of PAGES) {
      const text = pageText(page.file);
      expect(text, page.file).toContain("physics:layer-inline");
      expect(text, page.file).not.toContain("gwen:layer-inline");
      for (const fragment of page.kept) expect(text, page.file).toContain(fragment);
    }
  });
});
