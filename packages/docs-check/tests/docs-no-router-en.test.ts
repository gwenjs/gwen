import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { extractFences } from "../src/fences.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

/** The router functions and types, and the old call that sent an event to the router. */
const ROUTER_NAMES: readonly string[] = [
  "defineSceneRouter",
  "useSceneRouter",
  "SceneRouter",
  "nav.send",
];
/** The router file, the name transform, the vite option and the subpath of the router module. */
const ROUTER_PLUMBING: readonly string[] = [
  "src/router.ts",
  "gwen:scene-router-name",
  "sceneRouter",
  "@gwenjs/core/router/module",
];

function textOf(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8");
}

/** Every English page: `docs/` without `docs/fr/` and without `docs/api/errors.md`. */
function englishPages(dir = path.join(repoRoot, "docs")): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (full === path.join(repoRoot, "docs", "fr") || name === "node_modules") return [];
    if (full === path.join(repoRoot, "docs", "api", "errors.md")) return [];
    if (statSync(full).isDirectory()) return englishPages(full);
    return name.endsWith(".md") ? [full] : [];
  });
}

/** The pages that name at least one of `names`, as `file: name` rows. */
function namingPages(names: readonly string[]): string[] {
  return englishPages().flatMap((file) => {
    const page = readFileSync(file, "utf8");
    return names
      .filter((name) => page.includes(name))
      .map((name) => `${path.relative(repoRoot, file)}: ${name}`);
  });
}

/** The README text outside the generated `readme-exports:start` ... `readme-exports:end` blocks. */
function handWrittenReadme(): string {
  return textOf("packages/core/README.md").replace(
    /<!-- readme-exports:start[\s\S]*?<!-- readme-exports:end -->/g,
    "",
  );
}

function hasHeading(page: string, name: string): boolean {
  return new RegExp(`^#{2,6}\\s+\`?${name}\\b`, "m").test(page);
}

describe("English docs carry no scene router", () => {
  it("no English page names a router function or type", () => {
    expect(namingPages(ROUTER_NAMES)).toEqual([]);
  });

  it("the hand-written README text names no router function or type", () => {
    const text = handWrittenReadme();
    expect(text).toContain("## Scenes");
    expect(ROUTER_NAMES.filter((name) => text.includes(name))).toEqual([]);
  });

  it("no English page names the router file, the name transform, the vite option or the subpath", () => {
    expect(namingPages(ROUTER_PLUMBING)).toEqual([]);
  });

  it("scenes.md has a ts check fence with defineScene, onEnter, onExit and onUpdate call shapes", () => {
    const file = "docs/essentials/scenes.md";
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
    const page = textOf("docs/api/core.md");
    const missing = ["useScenes", "useOwnerScene", "deny", "redirect", "SceneOptions"].filter(
      (name) => !hasHeading(page, name),
    );
    expect(missing).toEqual([]);
  });

  it("api/vite.md keeps the VITE:HMR_ROUTER_CHANGED row without a router name", () => {
    const rows = textOf("docs/api/vite.md")
      .split("\n")
      .filter((line) => line.includes("VITE:HMR_ROUTER_CHANGED"));
    expect(rows).toHaveLength(1);
    const row = rows[0] ?? "";
    expect(row).toContain("/api/errors#vite-hmr-router-changed");
    expect(row).toContain("packages/vite/src/transforms/hmr-accept.ts:221");
    const lower = row.toLowerCase();
    expect(
      ["definescenerouter", "scenerouter", "scene router", "scene-router"].filter((name) =>
        lower.includes(name),
      ),
    ).toEqual([]);
  });

  it("architecture.md does not name defineSceneRouter", () => {
    const text = textOf("internals-docs/architecture.md");
    expect(text).toContain("defineActor()");
    expect(text).not.toContain("defineSceneRouter");
  });
});
