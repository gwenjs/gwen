import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { extractFences, type Fence } from "../src/fences.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

/** The router functions and types, the old call that sent an event, and the French name of the router. */
const ROUTER_NAMES: readonly string[] = [
  "defineSceneRouter",
  "useSceneRouter",
  "SceneRouter",
  "nav.send",
  "scene-router",
];
/** The router file, the name transform and the vite option. */
const ROUTER_PLUMBING: readonly string[] = [
  "src/router.ts",
  "gwen:scene-router-name",
  "sceneRouter",
];
/** The names whose fences must be the same on the English and the French page. */
const NAVIGATION_NAMES: readonly string[] = [
  "useScenes",
  "useOwnerScene",
  "deny(",
  "redirect(",
  "SceneOptions",
  "canEnter",
  "keepAlive",
  "info?.from",
];
/** The pairs checked, with the number of English fences that name one of `NAVIGATION_NAMES`. */
const PAIRS: ReadonlyArray<readonly [string, number]> = [
  ["api/core.md", 10],
  ["essentials/scene-navigation.md", 4],
  ["essentials/scenes.md", 1],
  ["essentials/systems.md", 1],
];
/** The in-scope pages that have no such fence on either side. */
const ZERO_PAGES: readonly string[] = [
  "essentials/actors.md",
  "api/vite.md",
  "advanced/build-pipeline.md",
];

function textOf(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8");
}

/** Every markdown page under `dir`, minus `docs/api/errors.md` of that tree and the `fr` tree of English. */
function pagesUnder(dir: string, skipFr: boolean): string[] {
  const root = path.join(repoRoot, dir);
  const walk = (current: string): string[] =>
    readdirSync(current).flatMap((name) => {
      const full = path.join(current, name);
      if (name === "node_modules") return [];
      if (skipFr && full === path.join(root, "fr")) return [];
      if (full === path.join(root, "api", "errors.md")) return [];
      if (statSync(full).isDirectory()) return walk(full);
      return name.endsWith(".md") ? [full] : [];
    });
  return walk(root);
}

/** The French pages that name at least one of `names`, as `file: name` rows. */
function namingPages(names: readonly string[]): string[] {
  return pagesUnder("docs/fr", false).flatMap((file) => {
    const page = readFileSync(file, "utf8");
    return names
      .filter((name) => page.includes(name))
      .map((name) => `${path.relative(repoRoot, file)}: ${name}`);
  });
}

function hasHeading(page: string, name: string): boolean {
  return new RegExp(`^#{2,6}\\s+\`?${name}\\b`, "m").test(page);
}

/** A line without its `//` comment: the first `//` outside a string cuts it. */
function stripLineComment(line: string): string {
  let quote = "";
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index] ?? "";
    if (quote !== "") {
      if (char === "\\") index += 1;
      else if (char === quote) quote = "";
    } else if (char === '"' || char === "'" || char === "`") {
      quote = char;
    } else if (char === "/" && line[index + 1] === "/") {
      return line.slice(0, index);
    }
  }
  return line;
}

/** The code of a fence without comments, trailing spaces and blank lines. */
function normalized(fence: Fence): string {
  return fence.code
    .split("\n")
    .map((line) => stripLineComment(line).trimEnd())
    .filter((line) => line.trim() !== "")
    .join("\n");
}

function key(fence: Fence): string {
  return JSON.stringify([fence.language, fence.tag, normalized(fence)]);
}

function navigationFences(file: string): Fence[] {
  return extractFences(textOf(file), file).filter((fence) =>
    NAVIGATION_NAMES.some((name) => fence.code.includes(name)),
  );
}

describe("French docs carry no scene router", () => {
  it("no French page names a router function or type", () => {
    const rows = namingPages(ROUTER_NAMES);
    const french = pagesUnder("docs/fr", false).flatMap((file) =>
      readFileSync(file, "utf8").toLowerCase().includes("routeur de scènes")
        ? [`${path.relative(repoRoot, file)}: routeur de scènes`]
        : [],
    );
    expect([...rows, ...french]).toEqual([]);
  });

  it("no French page names the router file, the name transform or the vite option", () => {
    expect(namingPages(ROUTER_PLUMBING)).toEqual([]);
  });

  it("scenes.md has a ts check fence with defineScene, onEnter, onExit and onUpdate call shapes", () => {
    const file = "docs/fr/essentials/scenes.md";
    const fences = extractFences(textOf(file), file).filter(
      (fence) => fence.language === "ts" && fence.tag === "check",
    );
    const shaped = fences.filter(
      (fence) =>
        /defineScene\(\s*["']\w+["']\s*,\s*\(\)\s*=>\s*\{[\s\S]*\},\s*\{/.test(fence.code) &&
        /onEnter\(\(params, info\)\s*=>/.test(fence.code) &&
        fence.code.includes("info?.from") &&
        fence.code.includes("info?.fresh") &&
        /onExit\(\(\{ to, kept \}\)\s*=>/.test(fence.code) &&
        /import \{[^}]*\bonUpdate\b[^}]*\} from ["']@gwenjs\/core\/system["']/.test(fence.code) &&
        /defineScene\([\s\S]*onUpdate\(/.test(fence.code),
    );
    expect(shaped).toHaveLength(1);
  });

  it("api/core.md documents useScenes, useOwnerScene, deny, redirect and SceneOptions", () => {
    const page = textOf("docs/fr/api/core.md");
    const missing = ["useScenes", "useOwnerScene", "deny", "redirect", "SceneOptions"].filter(
      (name) => !hasHeading(page, name),
    );
    expect(missing).toEqual([]);
  });

  it("api/vite.md keeps the VITE:HMR_ROUTER_CHANGED row without a router name", () => {
    const rows = textOf("docs/fr/api/vite.md")
      .split("\n")
      .filter((line) => line.includes("VITE:HMR_ROUTER_CHANGED"));
    expect(rows).toHaveLength(1);
    const row = rows[0] ?? "";
    expect(row).toContain("/api/errors#vite-hmr-router-changed");
    expect(row).toContain("packages/vite/src/transforms/hmr-accept.ts:221");
    const lower = row.toLowerCase();
    expect(
      ["definescenerouter", "scenerouter", "scene router", "scene-router", "routeur"].filter(
        (name) => lower.includes(name),
      ),
    ).toEqual([]);
  });

  it("every English scene navigation fence is in the French page", () => {
    const englishPages = pagesUnder("docs", true).filter((file) =>
      extractFences(readFileSync(file, "utf8"), file).some((fence) =>
        NAVIGATION_NAMES.some((name) => fence.code.includes(name)),
      ),
    );
    expect(
      englishPages.map((file) => path.relative(path.join(repoRoot, "docs"), file)).sort(),
    ).toEqual(PAIRS.map(([page]) => page).sort());
    for (const [page, count] of PAIRS) {
      const english = navigationFences(`docs/${page}`);
      expect([page, english.length]).toEqual([page, count]);
      const french = extractFences(textOf(`docs/fr/${page}`), `docs/fr/${page}`).map(key);
      const missing = english.filter((fence) => !french.includes(key(fence)));
      expect([page, missing.map((fence) => fence.line)]).toEqual([page, []]);
    }
    for (const page of ZERO_PAGES) {
      expect([page, navigationFences(`docs/${page}`).length]).toEqual([page, 0]);
      expect([page, navigationFences(`docs/fr/${page}`).length]).toEqual([page, 0]);
    }
  });

  it("actors.md and systems.md name useScenes", () => {
    for (const page of ["essentials/actors.md", "essentials/systems.md"]) {
      expect([page, textOf(`docs/fr/${page}`).includes("useScenes")]).toEqual([page, true]);
    }
  });
});
