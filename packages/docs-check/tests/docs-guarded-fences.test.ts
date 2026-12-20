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
  { dir: "essentials", pages: ["cameras.md", "prefabs.md"] },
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
  it("guarded pages have no untagged ts fence", () => {
    expect(guideFenceProblems([...EN, ...FR], [])).toEqual([]);
  });

  it("every ts fence of the guarded pages is compiled and every run fence runs", async () => {
    for (const pages of [EN, FR]) {
      const fences = tsFences(pages);
      const compiled = fences.filter((fence) => fence.tag === "check" || fence.tag === "run");
      expect(fences).toHaveLength(20);
      expect(compiled).toHaveLength(fences.length);
      expect(checkFences(compiled)).toEqual([]);
      for (const fence of compiled.filter((entry) => entry.tag === "run")) {
        await runSnippet(fence.code, fence.file, fence.line);
      }
    }
  });

  it("EN and FR guarded pages hold the same ts fence tags", () => {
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
    for (const fence of tsFences([...EN, ...FR])) {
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
});

/** The essentials pages guarded by part 2 of the docs-essentials line. */
const GUARDED_PART2: readonly { dir: string; pages: readonly string[] }[] = [
  { dir: "essentials", pages: ["engine.md", "components.md", "hooks.md"] },
];

function part2Pages(root: string): GuidePage[] {
  return GUARDED_PART2.flatMap(({ dir, pages }) =>
    pages.map((name) => {
      const file = `${root}/${dir}/${name}`;
      return { file, markdown: readFileSync(path.join(repoRoot, file), "utf8") };
    }),
  );
}

const EN_PART2 = part2Pages("docs");
const FR_PART2 = part2Pages("docs/fr");

describe("guarded essentials fences, engine, components and hooks", () => {
  it("engine, components and hooks pages have no untagged ts fence", () => {
    expect(guideFenceProblems([...EN_PART2, ...FR_PART2], [])).toEqual([]);
  });

  it("every ts fence of the engine, components and hooks pages is compiled and every run fence runs", async () => {
    for (const pages of [EN_PART2, FR_PART2]) {
      const fences = tsFences(pages);
      const compiled = fences.filter((fence) => fence.tag === "check" || fence.tag === "run");
      expect(fences).toHaveLength(34);
      expect(compiled).toHaveLength(fences.length);
      expect(checkFences(compiled)).toEqual([]);
      for (const fence of compiled.filter((entry) => entry.tag === "run")) {
        await runSnippet(fence.code, fence.file, fence.line);
      }
    }
  });

  it("EN and FR engine, components and hooks pages hold the same ts fence tags", () => {
    const tags = (pages: GuidePage[]): Record<string, Fence["tag"][]> =>
      Object.fromEntries(
        pages.map((page) => [path.basename(page.file), tsFences([page]).map((fence) => fence.tag)]),
      );
    const en = tags(EN_PART2);
    expect(Object.values(en).flat()).not.toContain(null);
    expect(tags(FR_PART2)).toEqual(en);
  });
});
