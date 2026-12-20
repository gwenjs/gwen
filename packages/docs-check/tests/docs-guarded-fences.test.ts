import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { extractFences, type Fence } from "../src/fences.js";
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

const EN = guardedPages("docs");
const FR = guardedPages("docs/fr");

describe("guarded essentials fences", () => {
  it("no ts fence of the guarded essentials pages is untagged (systems)", () => {
    expect(guideFenceProblems([...EN, ...FR], [])).toEqual([]);
  });

  it("every ts fence of the guarded essentials pages compiles and every run fence runs (systems)", async () => {
    for (const pages of [EN, FR]) {
      const fences = tsFences(pages);
      const compiled = fences.filter((fence) => fence.tag === "check" || fence.tag === "run");
      expect(fences).toHaveLength(89);
      expect(compiled).toHaveLength(fences.length);
      expect(checkFences(compiled)).toEqual([]);
      for (const fence of compiled.filter((entry) => entry.tag === "run")) {
        await runSnippet(fence.code, fence.file, fence.line);
      }
    }
  });

  it("EN and FR guarded essentials pages hold the same ts fence tags (systems)", () => {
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

  it("README lists the guarded essentials pages including systems.md", () => {
    const readme = readFileSync(path.join(repoRoot, "packages/docs-check/README.md"), "utf8");
    const names = GUARDED.flatMap(({ pages }) => pages);
    expect(names).toHaveLength(11);
    expect(readme).toContain("`GUARDED`");
    expect(readme).not.toContain("GUARDED_PART2");
    expect(names.filter((name) => !readme.includes(`\`${name}\``))).toEqual([]);
  });
});
