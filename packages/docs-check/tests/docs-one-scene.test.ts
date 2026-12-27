/** The docs of v1: frame hooks in a scene, and the command that makes a project. EN and FR. */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

/** The text of a repo file, or "" when it does not exist, so a missing page fails on an assertion. */
const textOf = (file: string): string => {
  const full = path.join(repoRoot, file);
  return existsSync(full) ? readFileSync(full, "utf8") : "";
};

/** The lines under the line `heading`, up to the next line that starts with `until`. */
const sectionOf = (text: string, heading: string, until: string): string => {
  const lines = text.split("\n");
  const at = lines.findIndex((line) => line.startsWith(heading));
  if (at < 0) return "";
  const rest = lines.slice(at + 1);
  const end = rest.findIndex((line) => line.startsWith(until));
  return rest.slice(0, end < 0 ? rest.length : end).join("\n");
};

const COMMAND = "pnpm dlx @gwenjs/cli init my-game\ncd my-game\npnpm install\npnpm dev";
const NOTE_EN =
  "v1 is not on npm yet: the project made by the published CLI (0.1.0) does not install.";
const NOTE_FR =
  "La v1 n'est pas encore sur npm : le projet créé par la CLI publiée (0.1.0) ne s'installe pas.";

/** The `sh` block that holds the `init` command: the line above it, its body, the text below. */
const commandBlock = (section: string): { above: string; code: string; below: string } => {
  const blocks = [...section.matchAll(/```sh\n([\s\S]*?)\n```/g)];
  const block = blocks.find((found) => found[1]?.includes("@gwenjs/cli init"));
  if (!block) return { above: "", code: "", below: "" };
  const above = section.slice(0, block.index).trimEnd().split("\n").at(-1) ?? "";
  const below = section.slice(block.index + block[0].length).trim();
  return { above, code: block[1] ?? "", below };
};

/** Every file and empty folder of a drawn tree, as paths under its root. */
const leavesOf = (tree: string): string[] => {
  const folders: string[] = [];
  const entries: string[] = [];
  for (const line of tree.split("\n")) {
    const found = /^((?:│ {3}| {4})*)(?:├── |└── )([^\s#]+)/.exec(line);
    if (!found) continue;
    const depth = (found[1] ?? "").length / 4;
    folders.length = depth;
    const name = found[2] ?? "";
    entries.push(folders.join("") + name);
    if (name.endsWith("/")) folders.push(name);
  }
  return entries
    .filter((entry) => !entries.some((other) => other !== entry && other.startsWith(entry)))
    .sort();
};

/** What `gwen init` of the CLI writes with the default preset. */
const INIT_FILES = [
  "gwen.config.ts",
  "package.json",
  "tsconfig.json",
  "oxlint.json",
  ".oxfmtrc.json",
  "README.md",
  "src/components/Game.ts",
  "src/prefabs/Asteroid.ts",
  "src/prefabs/Bullet.ts",
  "src/prefabs/Player.ts",
  "src/actors/Asteroid.ts",
  "src/actors/Player.ts",
  "src/systems/Collision.ts",
  "src/systems/Input.ts",
  "src/systems/Movement.ts",
  "src/systems/Render.ts",
  "src/systems/Spawn.ts",
  "src/scenes/GameScene.ts",
  "src/scenes/MenuScene.ts",
  "src/scenes/PauseScene.ts",
  "src/plugins/",
  "src/assets/",
  "src/utils/",
].sort();

describe("frame hooks in a scene factory", () => {
  it("the errors entry lets the frame hooks run in a scene factory", () => {
    const pages = [
      {
        file: "docs/api/errors.md",
        factory: "a `defineScene()` factory",
        note: [
          "run in a system, an actor or a `defineScene()` factory",
          "throw in `onEnter`, in a plugin `setup()` and outside a scope",
        ],
        gone: "throw it inside a `defineScene()` factory",
      },
      {
        file: "docs/fr/api/errors.md",
        factory: "d'une fabrique `defineScene()`",
        note: [
          "fonctionnent dans un système, un acteur ou une fabrique `defineScene()`",
          "lèvent dans `onEnter`, dans le `setup()` d'un plugin et hors de toute portée",
        ],
        gone: "lancent aussi dans une fabrique `defineScene()`",
      },
    ];
    for (const { file, factory, note, gone } of pages) {
      const entry = sectionOf(textOf(file), "### CORE:OUTSIDE_SYSTEM_CONTEXT", "### ");
      const cause = entry.split("\n").find((line) => line.startsWith("Cause.")) ?? "";
      expect([file, cause.split(" Fix. ")[0]]).toEqual([file, expect.stringContaining(factory)]);
      for (const words of note) {
        expect([file, entry]).toEqual([file, expect.stringContaining(words)]);
      }
      expect([file, entry.includes(gone)]).toEqual([file, false]);
    }
  });

  it("the core page names the scene factory for the frame phases", () => {
    const pages = [
      { file: "docs/api/core.md", start: "The frame phases", words: "scene factories" },
      { file: "docs/fr/api/core.md", start: "Les phases de frame", words: "factory de scène" },
    ];
    for (const { file, start, words } of pages) {
      const line = textOf(file)
        .split("\n")
        .find((found) => found.startsWith(start));
      expect([file, line]).toEqual([file, expect.stringContaining(words)]);
    }
  });

  it("the TSDoc of each frame hook names the scene factory", () => {
    const source = textOf("packages/core/src/system/runtime/define-system.ts");
    for (const name of ["onBeforeUpdate", "onUpdate", "onAfterUpdate", "onRender"]) {
      const at = source.indexOf(`export function ${name}(`);
      const doc = source.slice(source.lastIndexOf("/**", at), at).replace(/\n\s*\*/g, "");
      const main = doc.split(/ @[a-z]+ /)[0] ?? "";
      expect([name, main]).toEqual([name, expect.stringContaining("scene factory")]);
    }
  });
});

describe("the command that makes a project", () => {
  it("the quick start gives the working command under the npm note", () => {
    const pages = [
      { file: "docs/guide/quick-start.md", note: NOTE_EN, open: "Open" },
      { file: "docs/fr/guide/quick-start.md", note: NOTE_FR, open: "Ouvrez" },
    ];
    const gone = ["@gwenjs/create", "install:all", "5173"];
    const claims = ["browser should open", "devrait s'ouvrir"];
    for (const { file, note, open } of pages) {
      const page = textOf(file);
      const { above, code, below } = commandBlock(page);
      expect([file, above, code]).toEqual([file, note, COMMAND]);
      const next = `${open} \`http://localhost:3000\``;
      expect([file, below.startsWith(next)]).toEqual([file, true]);
      for (const word of [...gone, ...claims]) {
        expect([file, word, page.includes(word)]).toEqual([file, word, false]);
      }
    }
  });

  it("the README gives the same command under the note", () => {
    const section = sectionOf(textOf("README.md"), "## Quick Start", "## ");
    const { above, code } = commandBlock(section);
    expect([above, code]).toEqual([NOTE_EN, COMMAND]);
    for (const word of ["@gwenjs/create", "install:all"]) {
      expect([word, section.includes(word)]).toEqual([word, false]);
    }
  });

  it("the home card links to the quick start with no command", () => {
    const pages = [
      { file: "docs/index.md", title: "Zero Config", link: "/guide/quick-start" },
      { file: "docs/fr/index.md", title: "Configuration zéro", link: "/fr/guide/quick-start" },
    ];
    for (const { file, title, link } of pages) {
      const cards = textOf(file).split("\n  - icon:");
      const card =
        cards.find((found) => found.includes(`title: ${title}`))?.split("\n---")[0] ?? "";
      expect([file, /`|pnpm|npm |gwen init/.test(card)]).toEqual([file, false]);
      const lines = card.split("\n").map((line) => line.trim());
      expect([file, lines]).toEqual([file, expect.arrayContaining([`link: ${link}`])]);
      expect([file, /\n {4}linkText: \S/.test(card)]).toEqual([file, true]);
    }
  });

  it("the quick start tree is the one gwen init makes", () => {
    const pages = [
      { file: "docs/guide/quick-start.md", heading: "## Project Layout" },
      { file: "docs/fr/guide/quick-start.md", heading: "## Disposition du projet" },
    ];
    for (const { file, heading } of pages) {
      const section = sectionOf(textOf(file), heading, "## ");
      const tree = /```\n(my-game\/[\s\S]*?)\n```/.exec(section)?.[1] ?? "";
      expect([file, leavesOf(tree)]).toEqual([file, INIT_FILES]);
    }
  });
});
