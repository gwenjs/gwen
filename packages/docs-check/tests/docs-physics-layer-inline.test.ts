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
const REMOVED = {
  en: "`physics2dVitePlugin` is removed",
  fr: "`physics2dVitePlugin` est supprimé",
};
const MODULE_ROW = {
  en: "`definePhysicsModule` through `kit.addSourceTransform`",
  fr: "`definePhysicsModule` via `kit.addSourceTransform`",
};

const PAGES = [
  { file: "docs/advanced/build-pipeline.md", kept: [MODULE_ROW.en] },
  { file: "docs/fr/advanced/build-pipeline.md", kept: [MODULE_ROW.fr] },
  { file: "docs/api/physics2d.md", kept: [NEEDS_MODULE.en] },
  { file: "docs/fr/api/physics2d.md", kept: [NEEDS_MODULE.fr] },
  { file: "docs/api/physics3d.md", kept: [NEEDS_MODULE.en] },
  { file: "docs/fr/api/physics3d.md", kept: [NEEDS_MODULE.fr] },
  { file: "docs/physics/physics2d-composables.md", kept: [NEEDS_MODULE.en] },
  { file: "docs/fr/physics/physics2d-composables.md", kept: [NEEDS_MODULE.fr] },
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

const STILL_DEPRECATED = {
  en: "`physics2dVitePlugin` is deprecated",
  fr: "`physics2dVitePlugin` est déprécié",
};

describe("physics2dVitePlugin removal docs", () => {
  it("physics2d pages say physics2dVitePlugin is removed", () => {
    const api = [
      { file: "docs/api/physics2d.md", removed: REMOVED.en, old: STILL_DEPRECATED.en },
      { file: "docs/fr/api/physics2d.md", removed: REMOVED.fr, old: STILL_DEPRECATED.fr },
    ];
    const guides = [
      {
        file: "docs/physics/physics2d-composables.md",
        removed: REMOVED.en,
        old: STILL_DEPRECATED.en,
      },
      {
        file: "docs/fr/physics/physics2d-composables.md",
        removed: REMOVED.fr,
        old: STILL_DEPRECATED.fr,
      },
    ];
    for (const page of [...api, ...guides]) {
      const text = pageText(page.file);
      expect(text, page.file).toContain(page.removed);
      expect(text, page.file).not.toContain(page.old);
    }
    for (const page of api) {
      const text = pageText(page.file);
      expect(text, page.file).not.toContain("Physics2DVitePluginOptions");
      const headings = text.split("\n").filter((line) => line.startsWith("#"));
      expect(
        headings.filter((line) => line.includes("physics2dVitePlugin")),
        page.file,
      ).toEqual([]);
    }
  });
});

/** Text a page may no longer hold, then the sentence it holds instead. */
const THREE_D = [
  {
    file: "docs/api/physics3d.md",
    stale: ["the physics3d module registers `physics:layer-inline`", "**Layer inlining**"],
    says: "The physics3d module registers no layer inlining unit",
  },
  {
    file: "docs/fr/api/physics3d.md",
    stale: ["le module physics3d enregistre `physics:layer-inline`", "**Intégration des calques**"],
    says: "Le module physics3d n'enregistre aucune unité d'inlining de calques",
  },
  {
    file: "docs/advanced/build-pipeline.md",
    stale: ["the `physics2d` and `physics3d` modules: `definePhysicsModule`"],
    says: "the `physics2d` module only",
  },
  {
    file: "docs/fr/advanced/build-pipeline.md",
    stale: ["les modules `physics2d` et `physics3d` : `definePhysicsModule`"],
    says: "le module `physics2d` seul",
  },
  {
    file: "docs/api/vite.md",
    stale: ["gwen:layer-inline", "**Layer inlining**", "The physics modules register it"],
    says: "The 3D module registers no layer inlining unit",
  },
  {
    file: "docs/fr/api/vite.md",
    stale: ["gwen:layer-inline", "**Inlining des layers**", "Les modules physiques l'enregistrent"],
    says: "Le module 3D n'enregistre aucune unité d'inlining des layers",
  },
];

describe("3D layer inlining docs", () => {
  it("no page says the 3D module inlines layers", () => {
    for (const page of THREE_D) {
      const text = pageText(page.file);
      for (const fragment of page.stale) expect(text, page.file).not.toContain(fragment);
      expect(text, page.file).toContain(page.says);
    }
  });
});
