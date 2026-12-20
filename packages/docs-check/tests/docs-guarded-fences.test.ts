import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { extractFences, type Fence } from "../src/fences.js";
import { collectGuarded, guardedPagesOnDisk } from "../src/guarded-pages.js";
import { guideFenceProblems, type GuidePage } from "../src/guide-fences.js";
import { runSnippet } from "../src/run.js";
import { checkFences } from "../src/snippets.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

/** The essentials pages whose `ts` fences are guarded. Later lines add pages here. */
const GUARDED: readonly { dir: string; pages: readonly string[] }[] = [
  {
    dir: "essentials",
    pages: [
      "cameras.md",
      "prefabs.md",
      "engine.md",
      "components.md",
      "hooks.md",
      "scenes.md",
      "scene-navigation.md",
      "architecture.md",
      "time-and-pause.md",
      "zones.md",
      "systems.md",
      "layouts.md",
    ],
  },
];

function guardedPages(root: string): GuidePage[] {
  return GUARDED.flatMap(({ dir, pages }) =>
    pages.map((name) => {
      const file = `${root}/${dir}/${name}`;
      return { file, markdown: readFileSync(path.join(repoRoot, file), "utf8") };
    }),
  );
}

function tsFences(pages: readonly GuidePage[]): Fence[] {
  return pages
    .flatMap((page) => extractFences(page.markdown, page.file))
    .filter((fence) => fence.language === "ts" || fence.language === "typescript");
}

const MARKER = "<!-- docs-check: guarded -->";
const SECTION_MARKER = "<!-- docs-check: guarded-section -->";
const MARKED_FILES = GUARDED.flatMap(({ pages }) => pages)
  .flatMap((name) => [`docs/essentials/${name}`, `docs/fr/essentials/${name}`])
  .sort();
const FOUND = collectGuarded(guardedPagesOnDisk());

const EN = guardedPages("docs");
const FR = guardedPages("docs/fr");

describe("guarded essentials fences", () => {
  it("layouts: no ts fence of the guarded essentials pages is untagged", () => {
    expect(guideFenceProblems([...EN, ...FR], [])).toEqual([]);
  });

  it("layouts: every ts fence of the guarded essentials pages compiles and every run fence runs", async () => {
    for (const pages of [EN, FR]) {
      for (const page of pages) {
        expect({ file: page.file, fences: tsFences([page]).length > 0 }).toEqual({
          file: page.file,
          fences: true,
        });
      }
      const fences = tsFences(pages);
      const compiled = fences.filter((fence) => fence.tag === "check" || fence.tag === "run");
      expect(compiled).toHaveLength(fences.length);
      expect(checkFences(compiled)).toEqual([]);
      for (const fence of compiled.filter((entry) => entry.tag === "run")) {
        await runSnippet(fence.code, fence.file, fence.line);
      }
    }
  });

  it("layouts: EN and FR guarded essentials pages hold the same ts fence tags", () => {
    const tags = (pages: GuidePage[]): Record<string, Fence["tag"][]> =>
      Object.fromEntries(
        pages.map((page) => [path.basename(page.file), tsFences([page]).map((fence) => fence.tag)]),
      );
    const en = tags(EN);
    expect(Object.values(en).flat()).not.toContain(null);
    expect(tags(FR)).toEqual(en);

    const tagged: GuidePage = {
      file: "docs/essentials/page.md",
      markdown: "# Page\n\n```ts check\nconst a: number = 1;\n```\n",
    };
    const untagged: GuidePage = {
      file: "docs/fr/essentials/page.md",
      markdown: "# Page\n\n```ts\nconst a: number = 1;\n```\n",
    };
    expect(guideFenceProblems([tagged, untagged], [])).toEqual([
      "docs/fr/essentials/page.md:3 untagged fence",
    ]);
  });

  it("layouts: the scene examples read layout.refs only inside onEnter, after load()", () => {
    const layoutPages = [...EN, ...FR].filter((page) => path.basename(page.file) === "layouts.md");
    const scenes = tsFences(layoutPages).filter((fence) => fence.code.includes("defineScene("));
    expect(scenes).toHaveLength(4);
    for (const fence of scenes) {
      const where = `${fence.file}:${fence.line}`;
      const enter = fence.code.indexOf("onEnter(");
      const exit = fence.code.indexOf("onExit(");
      const outside = fence.code.slice(0, enter) + fence.code.slice(exit);
      expect({ where, readsRefsOutsideOnEnter: outside.includes(".refs") }).toEqual({
        where,
        readsRefsOutsideOnEnter: false,
      });
    }
  });

  it("actors: FR holds the same ts fence tag sequence as EN", () => {
    const tags = (root: string): Fence["tag"][] => {
      const file = `${root}/essentials/actors.md`;
      const markdown = readFileSync(path.join(repoRoot, file), "utf8");
      return tsFences([{ file, markdown }]).map((fence) => fence.tag);
    };
    expect(tags("docs/fr")).toEqual(tags("docs"));
  });

  it("each camera actor of the guarded pages calls useCamera once", () => {
    const calls = (text: string): number => text.match(/use(?:XR)?Camera\(/g)?.length ?? 0;
    const cameraPages = [...EN, ...FR].filter((page) =>
      ["cameras.md", "prefabs.md"].includes(path.basename(page.file)),
    );
    for (const fence of tsFences(cameraPages)) {
      const [outside = "", ...actors] = fence.code.split("defineActor(");
      const where = `${fence.file}:${fence.line}`;
      expect({ where, outside: calls(outside) }).toEqual({ where, outside: 0 });
      for (const actor of actors) {
        expect({ where, extraCalls: Math.max(0, calls(actor) - 1) }).toEqual({
          where,
          extraCalls: 0,
        });
      }
    }
  });

  it("README lists the guarded essentials pages including layouts.md", () => {
    const readme = readFileSync(path.join(repoRoot, "packages/docs-check/README.md"), "utf8");
    const names = GUARDED.flatMap(({ pages }) => pages);
    expect(names).toHaveLength(12);
    expect(names).toContain("layouts.md");
    expect(readme).toContain("`GUARDED`");
    expect(readme).not.toContain("GUARDED_PART2");
    expect(names.filter((name) => !readme.includes(`\`${name}\``))).toEqual([]);
  });

  it("the markers select the 12 essentials pages", () => {
    expect([...FOUND.pages].sort()).toEqual(MARKED_FILES);
    expect(FOUND.problems).toEqual([]);
  });

  it("each guarded page carries the page marker after its frontmatter", () => {
    const heads = MARKED_FILES.map((file) => {
      const lines = readFileSync(path.join(repoRoot, file), "utf8").split(/\r?\n/);
      return { file, open: lines[0], close: lines[3], marker: lines[4] };
    });
    expect(heads).toEqual(
      MARKED_FILES.map((file) => ({ file, open: "---", close: "---", marker: MARKER })),
    );
  });

  it("README documents both markers", () => {
    const readme = readFileSync(path.join(repoRoot, "packages/docs-check/README.md"), "utf8");
    expect(readme).toContain(MARKER);
    expect(readme).toContain(SECTION_MARKER);
    expect(readme).not.toContain("`GUARDED`");
  });

  it("the hand-written list is gone", () => {
    const source = readFileSync(fileURLToPath(import.meta.url), "utf8");
    expect(/const GUARDED[ :=]/.test(source)).toBe(false);
  });
});
