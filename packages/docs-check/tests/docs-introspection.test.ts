import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { GWEN_INTROSPECTION_ERROR_CODES } from "@gwenjs/schema";
import { repoRoot } from "../src/deprecated-walker.js";
import { extractFences, type Fence } from "../src/fences.js";
import { runSnippet } from "../src/run.js";
import { checkFence } from "../src/snippets.js";

const DEBUG_PAGES = ["docs/advanced/debug-mode.md", "docs/fr/advanced/debug-mode.md"];
const SCHEMA_PAGES = ["docs/api/schema.md", "docs/fr/api/schema.md"];
const CORE_PAGES = ["docs/api/core.md", "docs/fr/api/core.md"];
const PLUGIN_PAGES = ["docs/kit/custom-plugin.md", "docs/fr/kit/custom-plugin.md"];

function page(relative: string): string {
  return readFileSync(path.join(repoRoot, relative), "utf8");
}

function fences(relative: string): Fence[] {
  return extractFences(page(relative), relative);
}

/** Names exported by `packages/schema/src/introspection.ts`. */
function contractExports(): string[] {
  const source = page("packages/schema/src/introspection.ts");
  return [...source.matchAll(/^export (?:const|interface|type) (\w+)/gm)].flatMap((match) =>
    match[1] === undefined ? [] : [match[1]],
  );
}

describe("introspection docs", () => {
  it.each(DEBUG_PAGES)("%s runs the introspection read on a real engine", async (file) => {
    const fence = fences(file).find(
      (candidate) =>
        candidate.tag === "run" && /tryInject\(["']introspection["']\)/.test(candidate.code),
    );
    expect(fence).toBeDefined();
    if (fence === undefined) return;
    expect(fence.code).toContain(GWEN_INTROSPECTION_ERROR_CODES.PAGE_INVALID);
    expect(checkFence(fence)).toBeNull();
    await runSnippet(fence.code, fence.file, fence.line);
  });

  it.each(DEBUG_PAGES)(
    "%s states the page cap range, the error and that it is a createEngine option",
    (file) => {
      const text = page(file);
      expect(text).toContain("introspection.maxPageSize");
      expect(text).toContain("2_000_000");
      expect(text).toContain("CORE:INVALID_CONFIG");
      expect(text).toContain(GWEN_INTROSPECTION_ERROR_CODES.PAGE_INVALID);
      expect(text).toContain("createEngine");
    },
  );

  it.each(DEBUG_PAGES)("%s links the error code to an anchor of the errors page", (file) => {
    const errors = page(
      file.startsWith("docs/fr/") ? "docs/fr/api/errors.md" : "docs/api/errors.md",
    );
    const links = [...page(file).matchAll(/\]\((?:\/fr)?\/api\/errors#([a-z0-9-]+)\)/g)];
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) expect(errors).toContain(`{#${link[1]}}`);
    expect(links.some((link) => link[1] === "core-introspection-page-invalid")).toBe(true);
  });

  it("the debug mode page no longer says phase timings are not broken down per system", () => {
    const text = page(DEBUG_PAGES[0] ?? "");
    expect(text).not.toContain("not broken down per system");
    expect(text).toContain("frameMs");
  });

  it.each(DEBUG_PAGES)("%s no longer calls members that do not exist", (file) => {
    const text = page(file);
    expect(text).not.toContain("isKeyPressed");
    expect(text).not.toContain("engine.config");
    expect(text).not.toContain("extends defineScene");
    expect(text).not.toContain("defineScene({");
    expect(text).not.toContain("addSystem");
    expect(text).not.toContain("onLoad");
  });

  it("the French debug mode page keeps the getStats run fence", () => {
    const fence = fences("docs/fr/advanced/debug-mode.md").find(
      (candidate) => candidate.tag === "run" && candidate.code.includes("getStats"),
    );
    expect(fence).toBeDefined();
  });

  it.each(SCHEMA_PAGES)("%s documents every export of the introspection contract", (file) => {
    const text = page(file);
    const names = contractExports();
    expect(names.length).toBeGreaterThan(10);
    for (const name of names) {
      const typeName = /^[A-Z][a-z]/.test(name);
      if (typeName) expect(text).toMatch(new RegExp(`^### ${name}$`, "m"));
      else expect(text).toContain(`\`${name}\``);
    }
  });

  it.each([
    [
      "docs/api/schema.md",
      "docs/fr/api/schema.md",
      "## Introspection contract",
      "## Contrat d'introspection",
    ],
    [
      "docs/advanced/debug-mode.md",
      "docs/fr/advanced/debug-mode.md",
      "## Introspection",
      "## Introspection",
    ],
  ])(
    "%s and its French twin give the introspection section the same shape",
    (english, french, enTitle, frTitle) => {
      const shape = (file: string, title: string): number[] => {
        const text = page(file);
        const start = text.indexOf(`\n${title}\n`);
        expect(start).toBeGreaterThanOrEqual(0);
        const rest = text.slice(start + 1);
        const end = rest.slice(title.length).search(/\n## /);
        const section = end < 0 ? rest : rest.slice(0, title.length + end);
        return [...section.matchAll(/^(#{2,6}) /gm)].map((match) => match[1]?.length ?? 0);
      };
      expect(shape(french, frTitle)).toEqual(shape(english, enTitle));
    },
  );

  it.each(PLUGIN_PAGES)("%s lists introspection in every list of engine-owned keys", (file) => {
    const lists = page(file)
      .split("\n")
      .filter((line) => line.includes("`wasm:bridge`") && line.includes("`transform:3d`"));
    expect(lists).toHaveLength(4);
    for (const line of lists) expect(line).toContain("`introspection`");
  });

  it.each(CORE_PAGES)("%s names the introspection engine option", (file) => {
    expect(page(file)).toContain("introspection.maxPageSize");
  });
});
