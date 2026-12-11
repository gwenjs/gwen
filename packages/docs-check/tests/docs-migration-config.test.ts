import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const EN = "docs/guide/migration-config.md";
const FR = "docs/fr/guide/migration-config.md";

function text(rel: string): string {
  return existsSync(path.join(root, rel)) ? readFileSync(path.join(root, rel), "utf8") : "";
}

/** Fenced code blocks of a page, in order. Code is the same in both languages. */
function codeBlocks(page: string): string[] {
  return [...page.matchAll(/^```[^\n]*\n([\s\S]*?)^```$/gm)].map((match) => match[1] ?? "");
}

const headings = (page: string): string[] => page.split("\n").filter((l) => l.startsWith("## "));

describe("config migration note", () => {
  it("migration notes exist, same sections", () => {
    const en = text(EN);
    const fr = text(FR);
    expect(en).not.toBe("");
    expect(fr).not.toBe("");
    expect(headings(en).length).toBeGreaterThanOrEqual(3);
    expect(headings(fr)).toHaveLength(headings(en).length);
    expect(codeBlocks(fr)).toEqual(codeBlocks(en));
    for (const page of [en, fr]) {
      for (const name of [
        "plugins",
        "logger.providers",
        "screenSizeProvider",
        "APP:CONFIG_INVALID",
      ]) {
        expect(page, name).toContain(`\`${name}\``);
      }
    }
    const sidebar = text("docs/.vitepress/config.ts");
    expect(sidebar).toContain("link: '/guide/migration-config'");
    expect(sidebar).toContain("link: '/fr/guide/migration-config'");
  });

  it("front matter values with a colon are quoted (valid YAML)", () => {
    const unquoted: string[] = [];
    for (const rel of [EN, FR]) {
      const front = text(rel).split("\n---\n")[0]?.split("\n").slice(1) ?? [];
      expect(front.length, `${rel} has front matter`).toBeGreaterThan(0);
      for (const line of front) {
        const value = line.slice(line.indexOf(":") + 1).trim();
        if (value.includes(": ") && !/^(".*"|'.*')$/.test(value)) unquoted.push(`${rel}: ${line}`);
      }
    }
    expect(unquoted).toEqual([]);
  });
});
