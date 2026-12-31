import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const read = (rel: string): string => readFileSync(path.join(repoRoot, rel), "utf8");

/** The text of the `{#errors-on-the-page}` section of a page, up to the next section. */
function section(page: string): string {
  const parts = read(page).split("\n## ");
  return parts.find((part) => part.split("\n", 1)[0]?.includes("{#errors-on-the-page}")) ?? "";
}

/** What shows, where, when it goes away, how to stop it: the words no translation changes. */
const DEBUG_WORDS = [
  "CORE:",
  "fatal",
  "file:line",
  "engine.stop()",
  "server.hmr.overlay: false",
  "gwen.config.ts",
];

describe("docs of the message on the page", () => {
  it("dev pages explain it", () => {
    for (const lang of ["docs", "docs/fr"]) {
      const debug = section(`${lang}/advanced/debug-mode.md`);
      expect(DEBUG_WORDS.filter((word) => !debug.includes(word))).toEqual([]);
      const bus = section(`${lang}/advanced/error-bus.md`);
      expect(bus).toContain("debug-mode#errors-on-the-page");
      expect(bus).toContain("server.hmr.overlay: false");
    }
  });

  it("package call", () => {
    for (const lang of ["docs", "docs/fr"]) {
      const bus = section(`${lang}/advanced/error-bus.md`);
      const call = [
        "engine.errors.emit(",
        "showOnPage: true",
        "`target`",
        "`source`",
        "engine.stop()",
      ];
      expect(call.filter((word) => !bus.includes(word))).toEqual([]);
      const debug = section(`${lang}/advanced/debug-mode.md`);
      const rules = ["showOnPage: true", "`target`", "`source`", "`code`"];
      expect(rules.filter((word) => !debug.includes(word))).toEqual([]);
    }
  });

  it("failed start keeps its message", () => {
    const rules = [
      {
        page: "docs/advanced/debug-mode.md",
        rule: "**Gone:**",
        words: [
          "a scene of the same name",
          "also after a good save",
          "by the navigator",
          "a click",
          "`engine.stop()`",
        ],
      },
      {
        page: "docs/fr/advanced/debug-mode.md",
        rule: "**Disparaît :**",
        words: [
          "une scène du même nom",
          "aussi après une bonne sauvegarde",
          "par le navigateur",
          "un clic",
          "`engine.stop()`",
        ],
      },
    ];
    for (const { page, rule, words } of rules) {
      const line = section(page)
        .split("\n")
        .find((text) => text.includes(rule));
      expect(words.filter((word) => line?.includes(word) !== true)).toEqual([]);
    }
  });

  it("a name another file does not have yet", () => {
    const rules = [
      {
        page: "docs/advanced/debug-mode.md",
        rule: "**A name another file does not have yet:**",
        words: ["[GWEN HMR] not applied", "old code", "with no other save"],
      },
      {
        page: "docs/fr/advanced/debug-mode.md",
        rule: "**Un nom qu'un autre fichier n'a pas encore :**",
        words: ["[GWEN HMR] not applied", "ancien code", "sans autre sauvegarde"],
      },
    ];
    for (const { page, rule, words } of rules) {
      const line = section(page)
        .split("\n")
        .find((text) => text.includes(rule));
      expect(words.filter((word) => line?.includes(word) !== true)).toEqual([]);
    }
  });
});
