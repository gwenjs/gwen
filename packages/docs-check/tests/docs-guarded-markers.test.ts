import { describe, expect, it } from "vitest";
import { collectGuarded } from "../src/guarded-pages.js";

const PAGE = "<!-- docs-check: guarded -->";
const EN = "docs/essentials/page.md";
const FR = "docs/fr/essentials/page.md";

function fence(tag: string, code = "const a: number = 1;"): string {
  return `\`\`\`ts${tag === "" ? "" : ` ${tag}`}\n${code}\n\`\`\``;
}

function lines(...rows: string[]): string {
  return `${rows.join("\n")}\n`;
}

describe("docs guard markers", () => {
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
    ).toEqual([`${FR}:3 tag sequence differs from ${EN}`]);
    const frMore = lines(PAGE, "", fence("check"), "", fence("run"), "", fence("run"));
    expect(
      collectGuarded([
        { file: EN, markdown: en },
        { file: FR, markdown: frMore },
      ]).problems,
    ).toEqual([`${FR}:11 tag sequence differs from ${EN}`]);
  });
});
