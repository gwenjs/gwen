import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { collectGuarded, guardedPagesOnDisk } from "../src/guarded-pages.js";
import type { GuidePage } from "../src/guide-fences.js";
import { runSnippet } from "../src/run.js";
import { checkFences } from "../src/snippets.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const SECTION = "<!-- docs-check: guarded-section -->";
const EN = "docs/essentials/page.md";
const FR = "docs/fr/essentials/page.md";
const DIRS = ["docs/essentials", "docs/fr/essentials", "docs/api", "docs/fr/api"];

function fence(tag: string, code = "const a: number = 1;"): string {
  return `\`\`\`ts${tag === "" ? "" : ` ${tag}`}\n${code}\n\`\`\``;
}

function lines(...rows: string[]): string {
  return `${rows.join("\n")}\n`;
}

/** The same markdown on the EN page and on its FR twin. */
function pair(markdown: string): GuidePage[] {
  return [
    { file: EN, markdown },
    { file: FR, markdown },
  ];
}

/** A temporary repo root; the callback gets it, the directory is removed in `finally`. */
function withRoot<T>(use: (root: string) => T): T {
  const root = mkdtempSync(path.join(tmpdir(), "docs-guard-all-"));
  try {
    return use(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function write(root: string, file: string, text: string): void {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
}

describe("docs guard: every page, whole", () => {
  it("an unmarked page with an untagged ts fence is reported with file and line", () => {
    const found = collectGuarded(pair(lines("# T", "", fence(""))));
    expect(found.problems).toEqual([`${EN}:3 untagged fence`, `${FR}:3 untagged fence`]);
    expect(found.pages).toEqual([EN, FR]);
  });

  it("an unmarked page with a ts check fence that does not compile is reported with file and line", () => {
    const found = collectGuarded(pair(lines("# T", "", fence("check", "const n: number = 'x';"))));
    expect(found.problems).toEqual([]);
    const failures = checkFences(found.fences);
    expect(failures.map((failure) => `${failure.file}:${failure.line}`).sort()).toEqual([
      `${EN}:4`,
      `${FR}:4`,
    ]);
    expect(failures[0]?.message).toContain("not assignable to type 'number'");
  });

  it("a section marker does not narrow the guard to its section", () => {
    const markdown = lines(
      "# T",
      "",
      fence("check", "const outside: number = 'x';"),
      "",
      SECTION,
      "## Guarded",
      "",
      fence("check"),
    );
    const found = collectGuarded(pair(markdown));
    expect(found.problems).toEqual([]);
    expect(found.fences.map((entry) => `${entry.file}:${entry.line}`)).toEqual([
      `${EN}:3`,
      `${EN}:10`,
      `${FR}:3`,
      `${FR}:10`,
    ]);
    const failures = checkFences(found.fences);
    expect(failures.map((failure) => `${failure.file}:${failure.line}`).sort()).toEqual([
      `${EN}:4`,
      `${FR}:4`,
    ]);
  });

  it("guardedPagesOnDisk walks a fixture root: nested, md only, sorted, empty dir", () => {
    withRoot((root) => {
      write(root, "docs/essentials/b.md", "# b\n");
      write(root, "docs/essentials/a.md", "# a\n");
      write(root, "docs/essentials/sub/deep/c.md", "# c\n");
      write(root, "docs/essentials/notes.txt", "not a page\n");
      write(root, "docs/api/z.md", "# z\n");
      write(root, "docs/fr/api/z.md", "# z fr\n");
      mkdirSync(path.join(root, "docs/fr/essentials"), { recursive: true });
      const pages = guardedPagesOnDisk(root);
      expect(pages.map((page) => page.file)).toEqual([
        "docs/essentials/a.md",
        "docs/essentials/b.md",
        "docs/essentials/sub/deep/c.md",
        "docs/api/z.md",
        "docs/fr/api/z.md",
      ]);
      expect(pages.map((page) => page.markdown)).toEqual([
        "# a\n",
        "# b\n",
        "# c\n",
        "# z\n",
        "# z fr\n",
      ]);
    });
  });

  it("guardedPagesOnDisk throws ENOENT when a directory is missing", () => {
    withRoot((root) => {
      for (const dir of DIRS.slice(0, 3)) write(root, `${dir}/p.md`, "# p\n");
      let code: unknown;
      try {
        guardedPagesOnDisk(root);
      } catch (error) {
        code = error instanceof Error && "code" in error ? error.code : undefined;
      }
      expect(code).toBe("ENOENT");
    });
  });

  it("a page without twin is reported on both sides", () => {
    const markdown = lines("# T", "", fence("check"));
    expect(collectGuarded([{ file: EN, markdown }]).problems).toEqual([
      `${EN}:1 page without twin ${FR}`,
    ]);
    expect(collectGuarded([{ file: FR, markdown }]).problems).toEqual([
      `${FR}:1 page without twin ${EN}`,
    ]);
    const api = "docs/api/core.md";
    expect(collectGuarded([{ file: api, markdown }]).problems).toEqual([
      `${api}:1 page without twin docs/fr/api/core.md`,
    ]);
  });

  it("an unmarked FR page with another tag sequence than its EN twin is reported", () => {
    const en = lines("# T", "", fence("check"), "", fence("run"));
    const problems = (fr: string): string[] =>
      collectGuarded([
        { file: EN, markdown: en },
        { file: FR, markdown: fr },
      ]).problems;
    expect(problems(en)).toEqual([]);
    const other = lines("# T", "", fence("check"), "", fence("check"));
    expect(problems(other)).toEqual([`${FR}:7 tag sequence differs from ${EN}`]);
    const fewer = lines("# T", "", fence("check"));
    expect(problems(fewer)).toEqual([`${FR}:3 tag sequence differs from ${EN}`]);
    expect(problems(lines("# T"))).toEqual([`${FR}:1 tag sequence differs from ${EN}`]);
    const more = lines("# T", "", fence("check"), "", fence("run"), "", fence("run"));
    expect(problems(more)).toEqual([`${FR}:11 tag sequence differs from ${EN}`]);
  });

  it("every md of the four real directories is guarded, compiles and runs", async () => {
    const disk = guardedPagesOnDisk();
    const found = collectGuarded(disk);
    expect(disk).toHaveLength(62);
    expect(found.pages).toEqual(disk.map((page) => page.file));
    expect(found.problems).toEqual([]);
    expect(checkFences(found.fences)).toEqual([]);
    const runs = found.fences.filter((fence) => fence.tag === "run");
    expect(runs.length).toBeGreaterThan(0);
    for (const entry of runs) await runSnippet(entry.code, entry.file, entry.line);
  });

  it("the README describes the whole-page guard and no marker rule", () => {
    const readme = readFileSync(path.join(repoRoot, "packages/docs-check/README.md"), "utf8");
    expect(readme).toContain("Every page is guarded whole.");
    expect(readme).not.toContain("docs-check: guarded");
    expect(readme).not.toContain("marker comment");
  });
});
