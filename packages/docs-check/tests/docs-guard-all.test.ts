import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { collectGuarded, guardedPagesOnDisk } from "../src/guarded-pages.js";
import type { GuidePage } from "../src/guide-fences.js";
import { runSnippet } from "../src/run.js";
import { checkFences } from "../src/snippets.js";
import { fenceGroups } from "./helpers/fence-groups.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const SECTION = "<!-- docs-check: guarded-section -->";
const EN = "docs/essentials/page.md";
const FR = "docs/fr/essentials/page.md";

function fence(tag: string, code = "const a: number = 1;"): string {
  return `\`\`\`ts${tag === "" ? "" : ` ${tag}`}\n${code}\n\`\`\``;
}

function lines(...rows: string[]): string {
  return `${rows.join("\n")}\n`;
}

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

function places(items: readonly { file: string; line: number }[]): string[] {
  return items.map((item) => `${item.file}:${item.line}`).sort();
}

function write(root: string, file: string, text: string): void {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
}

const DISK = guardedPagesOnDisk();
const FOUND = collectGuarded(DISK);
const GROUPS = fenceGroups(FOUND.fences);

describe("docs guard: every page, whole", () => {
  it("an unmarked page with an untagged ts fence is reported with file and line", () => {
    const found = collectGuarded(pair(lines("# T", "", fence(""))));
    expect(found.problems).toEqual([`${EN}:3 untagged fence`, `${FR}:3 untagged fence`]);
  });

  it("an unmarked page with a ts check fence that does not compile is reported with file and line", () => {
    const found = collectGuarded(pair(lines("# T", "", fence("check", "const n: number = 'x';"))));
    expect(found.problems).toEqual([]);
    const failures = checkFences(found.fences);
    expect(places(failures)).toEqual([`${EN}:4`, `${FR}:4`]);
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
    expect(places(found.fences)).toEqual([`${EN}:10`, `${EN}:3`, `${FR}:10`, `${FR}:3`]);
    expect(places(checkFences(found.fences))).toEqual([`${EN}:4`, `${FR}:4`]);
  });

  it("guardedPagesOnDisk walks a fixture root: nested, md only, sorted, empty dir", () => {
    withRoot((root) => {
      const files = [
        "docs/essentials/b.md",
        "docs/essentials/a.md",
        "docs/essentials/sub/deep/c.md",
        "docs/api/z.md",
        "docs/fr/api/z.md",
      ];
      for (const file of files) write(root, file, `# ${file}\n`);
      write(root, "docs/essentials/notes.txt", "not a page\n");
      mkdirSync(path.join(root, "docs/fr/essentials"), { recursive: true });
      const sorted = [files[1], files[0], files[2], files[3], files[4]];
      expect(guardedPagesOnDisk(root)).toEqual(
        sorted.map((file) => ({ file, markdown: `# ${file}\n` })),
      );
    });
  });

  it("guardedPagesOnDisk throws ENOENT when a directory is missing", () => {
    withRoot((root) => {
      for (const dir of ["essentials", "fr/essentials", "api"])
        write(root, `docs/${dir}/p.md`, "#");
      expect(() => guardedPagesOnDisk(root)).toThrow(expect.objectContaining({ code: "ENOENT" }));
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

  for (const group of GROUPS) {
    it(`every md of the four real directories compiles: ${group.name}`, () => {
      expect(checkFences(group.fences)).toEqual([]);
    });
  }

  it("every md of the four real directories is guarded, in a compile group, and runs", async () => {
    expect(DISK).toHaveLength(64);
    expect(FOUND.pages).toEqual(DISK.map((page) => page.file));
    expect(FOUND.problems).toEqual([]);
    expect(new Set(GROUPS.flatMap((group) => group.fences))).toEqual(new Set(FOUND.fences));
    const runs = FOUND.fences.filter((fence) => fence.tag === "run");
    expect(runs.length).toBeGreaterThan(0);
    for (const entry of runs) await runSnippet(entry.code, entry.file, entry.line);
  });

  it("no page of the four directories holds a docs-check guarded comment", () => {
    const pages = guardedPagesOnDisk();
    const found = pages.flatMap((page) =>
      page.markdown
        .split("\n")
        .flatMap((text, index) =>
          text.includes("docs-check: guarded") ? [`${page.file}:${index + 1}`] : [],
        ),
    );
    expect(found).toEqual([]);
    // Red under a naive marker deletion that leaves its blank line behind.
    const doubled = pages.flatMap((page) => {
      let inFence = false;
      let previousBlank = false;
      return page.markdown.split("\n").flatMap((text) => {
        if (/^\s*(```|~~~)/.test(text)) inFence = !inFence;
        const blank = text.trim() === "";
        const hit = !inFence && blank && previousBlank;
        previousBlank = blank;
        return hit ? [page.file] : [];
      });
    });
    expect(doubled).toEqual([
      "docs/api/schema.md",
      "docs/fr/api/physics2d.md",
      "docs/fr/api/schema.md",
    ]);
  });

  it("the README describes the whole-page guard and no marker rule", () => {
    const readme = readFileSync(path.join(repoRoot, "packages/docs-check/README.md"), "utf8");
    expect(readme).toContain("Every page is guarded whole.");
    expect(readme).not.toMatch(/docs-check: guarded|marker comment/);
  });
});
