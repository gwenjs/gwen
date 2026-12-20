import { describe, expect, it } from "vitest";
import { collectGuarded } from "../src/guarded-pages.js";
import { checkFences } from "../src/snippets.js";

const PAGE = "<!-- docs-check: guarded -->";
const SECTION = "<!-- docs-check: guarded-section -->";
const EN = "docs/essentials/page.md";
const FR = "docs/fr/essentials/page.md";

function fence(tag: string, code = "const a: number = 1;"): string {
  return `\`\`\`ts${tag === "" ? "" : ` ${tag}`}\n${code}\n\`\`\``;
}

function lines(...rows: string[]): string {
  return `${rows.join("\n")}\n`;
}

/** Blank lines so that the next row lands on `line` (1-based). */
function padTo(line: number, before: string[]): string[] {
  return [...before, ...Array.from({ length: line - 1 - before.length }, () => "")];
}

describe("docs guard markers", () => {
  it("a page marker guards the page up to line 20", () => {
    const at20 = lines(...padTo(20, []), PAGE, "", fence(""));
    expect(collectGuarded([{ file: EN, markdown: at20 }]).problems).toEqual([
      `${EN}:22 untagged fence`,
      `${EN}:20 guarded marker without twin ${FR}`,
    ]);
    const at21 = lines(...padTo(21, []), PAGE, "", fence(""));
    const late = collectGuarded([{ file: EN, markdown: at21 }]);
    expect(late.problems).toEqual([`${EN}:21 page marker after line 20`]);
    expect(late.fences).toEqual([]);
    expect(late.pages).toEqual([]);
  });

  it("a section marker guards only its section", () => {
    const markdown = lines(
      "# Title",
      "",
      SECTION,
      "## Guarded",
      "",
      "```bash",
      "# a comment, not a heading",
      "```",
      "",
      fence(""),
      "",
      "### Deeper",
      "",
      fence("check"),
      "",
      "## Next",
      "",
      fence(""),
    );
    const found = collectGuarded([{ file: EN, markdown }]);
    expect(found.problems).toEqual([
      `${EN}:10 untagged fence`,
      `${EN}:3 guarded marker without twin ${FR}`,
    ]);
    expect(found.fences.map((entry) => entry.line)).toEqual([10, 16]);
    expect(found.pages).toEqual([EN]);

    const last = lines(SECTION, "## Last", "", fence(""));
    expect(
      collectGuarded([{ file: EN, markdown: last }]).fences.map((entry) => entry.line),
    ).toEqual([4]);
    const higher = lines(SECTION, "### Low", "", fence("check"), "", "# Top", "", fence(""));
    expect(
      collectGuarded([{ file: EN, markdown: higher }]).fences.map((entry) => entry.line),
    ).toEqual([4]);
  });

  it("an orphan or fenced marker is reported", () => {
    const orphan = lines(SECTION, "", "Some prose.", "", "## Later");
    expect(
      collectGuarded([{ file: EN, markdown: orphan }]).problems.filter((text) =>
        text.includes("without heading"),
      ),
    ).toEqual([`${EN}:1 section marker without heading`]);
    const spaced = lines(SECTION, "", "", "## Heading", "", fence("check"));
    expect(
      collectGuarded([{ file: EN, markdown: spaced }]).problems.filter((text) =>
        text.includes("without heading"),
      ),
    ).toEqual([]);
    const inside = collectGuarded([{ file: EN, markdown: lines("```md", PAGE, SECTION, "```") }]);
    expect(inside.problems).toEqual([
      `${EN}:2 marker inside a fence`,
      `${EN}:3 marker inside a fence`,
    ]);
    expect(inside.pages).toEqual([]);
  });

  it("a marker without twin is reported", () => {
    const withPage = lines("---", "---", PAGE, "", fence("check"));
    const plain = lines("---", "---", "", "", fence("check"));
    expect(
      collectGuarded([
        { file: EN, markdown: withPage },
        { file: FR, markdown: plain },
      ]).problems,
    ).toEqual([`${EN}:3 guarded marker without twin ${FR}`]);
    expect(
      collectGuarded([
        { file: EN, markdown: plain },
        { file: FR, markdown: withPage },
      ]).problems,
    ).toEqual([`${FR}:3 guarded marker without twin ${EN}`]);
    const section = lines("# T", SECTION, "## S", fence("check"));
    expect(
      collectGuarded([
        { file: EN, markdown: lines(PAGE, "# T", fence("check")) },
        { file: FR, markdown: section },
      ]).problems.sort(),
    ).toEqual([
      `${EN}:1 guarded marker without twin ${FR}`,
      `${FR}:2 guarded marker without twin ${EN}`,
    ]);
    const two = lines(SECTION, "## A", fence("check"), SECTION, "## B", fence("check"));
    const one = lines(SECTION, "## A", fence("check"));
    expect(
      collectGuarded([
        { file: EN, markdown: two },
        { file: FR, markdown: one },
      ]).problems,
    ).toEqual([`${EN}:6 guarded marker without twin ${FR}`]);
  });

  it("EN and FR guarded parts hold the same tag sequence", () => {
    const en = lines(PAGE, "", fence("check"), "", fence("run"));
    const frSame = lines(PAGE, "", fence("check"), "", fence("run"));
    expect(
      collectGuarded([
        { file: EN, markdown: en },
        { file: FR, markdown: frSame },
      ]).problems,
    ).toEqual([]);
    const frOther = lines(PAGE, "", fence("check"), "", fence("check"));
    expect(
      collectGuarded([
        { file: EN, markdown: en },
        { file: FR, markdown: frOther },
      ]).problems,
    ).toEqual([`${FR}:7 tag sequence differs from ${EN}`]);
    const frFewer = lines(PAGE, "", fence("check"));
    expect(
      collectGuarded([
        { file: EN, markdown: en },
        { file: FR, markdown: frFewer },
      ]).problems,
    ).toEqual([`${FR}:1 tag sequence differs from ${EN}`]);
    const frMore = lines(PAGE, "", fence("check"), "", fence("run"), "", fence("run"));
    expect(
      collectGuarded([
        { file: EN, markdown: en },
        { file: FR, markdown: frMore },
      ]).problems,
    ).toEqual([`${FR}:11 tag sequence differs from ${EN}`]);
    const noMarker = lines("# T", "", fence("check"));
    expect(
      collectGuarded([
        { file: EN, markdown: noMarker },
        { file: FR, markdown: lines("# T") },
      ]).problems,
    ).toEqual([]);
  });

  it("a guarded section fence that does not compile is reported", () => {
    const markdown = lines(
      "# T",
      "",
      fence("check", "const outside: number = 'x';"),
      "",
      SECTION,
      "## Guarded",
      "",
      fence("check", "const inside: number = 'x';"),
    );
    const found = collectGuarded([{ file: EN, markdown }]);
    expect(found.fences.map((entry) => entry.line)).toEqual([10]);
    const failures = checkFences(found.fences);
    expect(failures.map((failure) => failure.file)).toEqual([EN]);
    expect(failures.map((failure) => failure.line)).toEqual([11]);
    expect(failures[0]?.message).toContain("not assignable to type 'number'");
  });
});
