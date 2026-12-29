import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const PAGES = [
  { rel: "docs/api/kit.md", rule: "one namespace per package" },
  { rel: "docs/fr/api/kit.md", rule: "un espace de noms par package" },
];

describe("satellite error rule", () => {
  it("docs state the rule", () => {
    for (const page of PAGES) {
      const text = readFileSync(path.join(repo, page.rel), "utf8");
      expect(text, page.rel).toContain("featureDisabled(");
      expect(text.toLowerCase(), page.rel).toContain(page.rule);
      expect(text, page.rel).toContain("GWEN_ERROR_NAMESPACES");
      expect(text, page.rel).toContain("<NAMESPACE>:FEATURE_DISABLED");
    }
  });
});

describe("KIT error entries", () => {
  it("the French VITE_PLUGIN_INVALID note does not repeat the message", () => {
    const text = readFileSync(path.join(repo, "docs/fr/api/errors.md"), "utf8");
    const note =
      text.split("\n").find((line) => line.startsWith("- `KIT:VITE_PLUGIN_INVALID`")) ?? "";
    expect(note).toContain("kit.addVitePlugin");
    expect(note).not.toContain("Le remède est dans le message");
  });
});
