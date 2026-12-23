import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { extractFences, type Fence } from "../src/fences.js";
import { guideFenceProblems, type GuidePage } from "../src/guide-fences.js";
import { checkFences } from "../src/snippets.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures/guide-fences");

function guidePages(dir: string): GuidePage[] {
  return readdirSync(path.join(repoRoot, dir))
    .filter((name) => name.endsWith(".md"))
    .sort()
    .map((name) => ({
      file: `${dir}/${name}`,
      markdown: readFileSync(path.join(repoRoot, dir, name), "utf8"),
    }));
}

/** The examples that `example:typecheck` covers. `_harness` is not a game. */
function checkedExamples(): string[] {
  return readdirSync(path.join(repoRoot, "examples")).filter((name) => {
    if (name === "_harness") return false;
    const manifest = path.join(repoRoot, "examples", name, "package.json");
    if (!existsSync(manifest)) return false;
    return readFileSync(manifest, "utf8").includes('"example:typecheck"');
  });
}

function fixturePage(name: string, file: string): GuidePage {
  return { file, markdown: readFileSync(path.join(fixtures, "pages", `${name}.txt`), "utf8") };
}

function fixtureFences(name: string): Fence[] {
  const page = fixturePage(name, `fixtures/${name}`);
  return extractFences(page.markdown, page.file);
}

function tsFences(pages: GuidePage[]): Fence[] {
  return pages
    .flatMap((page) => extractFences(page.markdown, page.file))
    .filter((fence) => fence.language === "ts" || fence.language === "typescript");
}

const EN = guidePages("docs/guide");
const FR = guidePages("docs/fr/guide");

describe("guide fences", () => {
  it("guide pages have no problem", () => {
    expect(guideFenceProblems([...EN, ...FR], checkedExamples())).toEqual([]);
  });

  it("fixture pages report each reason with file and line", () => {
    const examples = ["hello-light"];
    const report = (name: string, file: string): string[] =>
      guideFenceProblems([fixturePage(name, file)], examples);
    expect(report("untagged.md", "docs/guide/untagged.md")).toEqual([
      "docs/guide/untagged.md:3 untagged fence",
    ]);
    expect(report("migration-x.md", "docs/fr/guide/migration-x.md")).toEqual([]);
    expect(report("my-migration-x.md", "docs/guide/my-migration-x.md")).toEqual([
      "docs/guide/my-migration-x.md:3 opt-out outside a migration page",
    ]);
    expect(report("include-docs.md", "docs/guide/include-docs.md")).toEqual([
      "docs/guide/include-docs.md:3 include outside a checked example",
      "docs/guide/include-docs.md:5 include outside a checked example",
      "docs/guide/include-docs.md:7 include outside a checked example",
    ]);
    expect(report("removed-no-before.md", "docs/guide/migration-x.md")).toEqual([
      "docs/guide/migration-x.md:3 removed fence without // Before",
    ]);
    expect(report("before-not-removed.md", "docs/guide/before.md")).toEqual([
      "docs/guide/before.md:3 // Before fence not removed",
    ]);
  });

  it("guide pages hold 16 checked fences and 3 removed per language", () => {
    const perPage: Record<string, { removed: number; checked: number }> = {
      "installation.md": { removed: 0, checked: 1 },
      "migration-config.md": { removed: 3, checked: 3 },
      "project-structure.md": { removed: 0, checked: 12 },
    };
    for (const pages of [EN, FR]) {
      const fences = tsFences(pages);
      expect(fences.filter((fence) => fence.tag === null).map((fence) => fence.line)).toEqual([]);
      expect(fences.filter((fence) => fence.tag === "removed")).toHaveLength(3);
      expect(fences.filter((fence) => fence.tag === "check" || fence.tag === "run")).toHaveLength(
        16,
      );
      for (const page of pages) {
        const own = tsFences([page]);
        const expected = perPage[path.basename(page.file)] ?? { removed: 0, checked: 0 };
        expect(own.filter((fence) => fence.tag === "removed")).toHaveLength(expected.removed);
        expect(own.filter((fence) => fence.tag === "check" || fence.tag === "run")).toHaveLength(
          expected.checked,
        );
      }
    }
  });

  for (const page of [...EN, ...FR]) {
    const checked = tsFences([page]).filter(
      (fence) => fence.tag === "check" || fence.tag === "run",
    );
    if (checked.length === 0) continue;
    it(`guide fences compile: ${page.file}`, () => {
      expect(checkFences(checked)).toEqual([]);
    });
  }

  it("a page project resolves relative imports and still fails a missing one", () => {
    const project = fixtureFences("project.md");
    expect(project.map((fence) => fence.sourcePath)).toEqual([
      "src/components/Position.ts",
      "src/components/index.ts",
      "src/systems/Movement.ts",
    ]);
    expect(checkFences(project)).toEqual([]);

    const missing = checkFences(fixtureFences("project-missing.md"));
    expect(missing).toHaveLength(1);
    expect(missing[0]?.line).toBe(5);
    expect(missing[0]?.message).toContain("Cannot find module '../components'");

    const other = fixtureFences("project-b.md");
    expect(checkFences([...project, ...other])).toEqual([]);
  });

  it("EN and FR guide fences are identical", () => {
    const shape = (pages: GuidePage[]): Record<string, { tag: Fence["tag"]; code: string }[]> =>
      Object.fromEntries(
        pages.map((page) => [
          path.basename(page.file),
          tsFences([page]).map((fence) => ({ tag: fence.tag, code: fence.code })),
        ]),
      );
    expect(shape(FR)).toEqual(shape(EN));
  });

  it("README documents removed", () => {
    const readme = readFileSync(path.join(repoRoot, "packages/docs-check/README.md"), "utf8");
    expect(readme).toContain("ts removed");
    expect(readme).toContain("migration");
    expect(readme).toContain("// Before");
    expect(readme).toContain("not type-checked");
  });
});

describe("page project paths", () => {
  it("checks a fence whose source path leaves the project as a loose snippet", () => {
    const fence: Fence = {
      file: "page.md",
      line: 3,
      language: "ts",
      tag: "check",
      sourcePath: "../../../../../../../../x.ts",
      code: "export const value: number = 1;",
    };
    expect(checkFences([fence])).toEqual([]);
  });
});
