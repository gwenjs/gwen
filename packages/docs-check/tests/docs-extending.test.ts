import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { extractFences, type Fence } from "../src/fences.js";
import { runSnippet } from "../src/run.js";
import { checkFences } from "../src/snippets.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const EN = "docs/kit/extending-a-plugin.md";
const FR = "docs/fr/kit/extending-a-plugin.md";
const PAGES: readonly string[] = [EN, FR];
const CODES: readonly { code: string; anchor: string; source: string }[] = [
  {
    code: "CORE:PLUGIN_DEPENDENCY_MISSING",
    anchor: "core-plugin-dependency-missing",
    source: "packages/schema/src/core-codes.generated.ts",
  },
  {
    code: "CORE:PLUGIN_EXTENSION_API_MISMATCH",
    anchor: "core-plugin-extension-api-mismatch",
    source: "packages/schema/src/core-codes.generated.ts",
  },
  {
    code: "CORE:PLUGIN_IN_USE",
    anchor: "core-plugin-in-use",
    source: "packages/schema/src/core-codes.generated.ts",
  },
  {
    code: "APP:PLUGIN_REQUIREMENT_ORDER",
    anchor: "app-plugin-requirement-order",
    source: "packages/app/src/errors.generated.ts",
  },
  {
    code: "APP:PLUGIN_REQUIREMENT_MISSING",
    anchor: "app-plugin-requirement-missing",
    source: "packages/app/src/errors.generated.ts",
  },
];

function text(rel: string): string {
  const full = path.join(root, rel);
  return existsSync(full) ? readFileSync(full, "utf8") : "";
}

function runFence(rel: string): Fence | undefined {
  return extractFences(text(rel), rel).find((fence) => fence.tag === "run");
}

function jsonFences(rel: string): unknown[] {
  return extractFences(text(rel), rel)
    .filter((fence) => fence.language === "json")
    .map((fence): unknown => JSON.parse(fence.code));
}

function field(value: unknown, key: string): unknown {
  if (typeof value !== "object" || value === null) return undefined;
  return Object.entries(value).find(([name]) => name === key)?.[1];
}

function prefix(rel: string): string {
  return rel.startsWith("docs/fr/") ? "/fr" : "";
}

/** Heading lines outside fences, and the `{#id}` of each. */
function outline(rel: string): string[] {
  let open = false;
  const lines: string[] = [];
  for (const line of text(rel).split("\n")) {
    if (line.startsWith("```")) open = !open;
    const heading = /^(#{2,4}) .*?(?:\{#([a-z0-9-]+)\})?$/.exec(line);
    if (!open && heading !== null) lines.push(`${heading[1]} ${heading[2] ?? ""}`);
  }
  return lines;
}

/** Names a public-api snapshot lists for `entry`. */
function snapshotNames(pkg: string, entry: string): string[] {
  const snap: unknown = JSON.parse(text(`packages/${pkg}/public-api.snap.json`));
  const own = field(snap, entry);
  const values = field(own, "values");
  const types = field(own, "types");
  return [...(Array.isArray(values) ? values : []), ...(Array.isArray(types) ? types : [])].map(
    String,
  );
}

describe("extending a plugin docs", () => {
  it("the EN and FR pages exist and are in both sidebars, right after Composing Plugins", () => {
    for (const rel of PAGES) expect(existsSync(path.join(root, rel)), rel).toBe(true);
    const config = text("docs/.vitepress/config.ts");
    const composing = "{ text: 'Composing Plugins', link: '/kit/composing' },";
    const composer = "{ text: 'Composer des plugins', link: '/fr/kit/composing' },";
    const en = "{ text: 'Extending a Plugin', link: '/kit/extending-a-plugin' },";
    const fr = "{ text: 'Étendre un plugin', link: '/fr/kit/extending-a-plugin' },";
    expect(config).toMatch(new RegExp(`${escape(composing)}\\s+${escape(en)}`));
    expect(config).toMatch(new RegExp(`${escape(composer)}\\s+${escape(fr)}`));
  });

  it.each(PAGES)("%s has one run fence that type-checks", (rel) => {
    const fences = extractFences(text(rel), rel).filter((fence) => fence.tag === "run");
    expect(fences, rel).toHaveLength(1);
    expect(checkFences(fences)).toEqual([]);
  });

  it("the FR run fence is the EN run fence, character for character", () => {
    const en = runFence(EN);
    const fr = runFence(FR);
    expect(en).toBeDefined();
    expect(fr?.code).toBe(en?.code);
  });

  it.each(PAGES)("%s fence runs on a real engine and asserts the four outcomes", async (rel) => {
    const fence = runFence(rel);
    expect(fence, rel).toBeDefined();
    if (fence === undefined) return;
    for (const code of [
      "CORE:PLUGIN_DEPENDENCY_MISSING",
      "CORE:PLUGIN_EXTENSION_API_MISMATCH",
      "CORE:PLUGIN_IN_USE",
    ]) {
      expect(fence.code, code).toContain(code);
    }
    for (const line of [
      "assert.equal(score.total(), 10);",
      "assert.equal(score.registrations, 1);",
      'dependents: ["score-bonus"]',
      "assert.equal(score.registrations, 0);",
    ]) {
      expect(fence.code, line).toContain(line);
    }
    await runSnippet(fence.code, fence.file, fence.line);
  });

  it.each(PAGES)(
    "%s fence rejects CORE:PLUGIN_EXTENSION_API_MISMATCH when the literal major of the extension is changed",
    async (rel) => {
      const fence = runFence(rel);
      expect(fence, rel).toBeDefined();
      if (fence === undefined) return;
      const literal = 'plugins: [{ name: "score", extensionApi: { major: 1, minor: 0 } }]';
      expect(fence.code).toContain(literal);
      const mutated = fence.code.replace(literal, literal.replace("major: 1", "major: 2"));
      await expect(runSnippet(mutated, fence.file, fence.line)).rejects.toMatchObject({
        code: "CORE:PLUGIN_EXTENSION_API_MISMATCH",
      });
    },
  );

  it.each(PAGES)("%s links each engine and build code to an anchor of its errors page", (rel) => {
    const page = text(rel);
    const errors = text(`docs${prefix(rel)}/api/errors.md`);
    const failed: string[] = [];
    for (const { code, anchor, source } of CODES) {
      if (!page.includes(`[\`${code}\`](${prefix(rel)}/api/errors#${anchor})`)) {
        failed.push(`${code} is not linked`);
      }
      if (!errors.includes(`{#${anchor}}`)) failed.push(`${anchor} has no anchor`);
      if (!text(source).includes(`"${code}"`)) failed.push(`${code} is not in ${source}`);
    }
    expect(failed).toEqual([]);
  });

  it.each(PAGES)("%s names the surface that exists in the public snapshots", (rel) => {
    const page = text(rel);
    const kit = snapshotNames("kit", "./plugin");
    const schema = snapshotNames("schema", ".");
    const core = snapshotNames("core", ".");
    const names: readonly [string, readonly string[]][] = [
      ["createExtensionRegistry", kit],
      ["GwenExtensionService", schema],
      ["GwenPluginRegistry", schema],
      ["onCleanup", core],
    ];
    const failed = names.filter(([name, known]) => !page.includes(name) || !known.includes(name));
    expect(failed.map(([name]) => name)).toEqual([]);
    for (const term of [
      "./extension",
      "gwen.extends",
      "hookNamespace",
      "requires.plugins",
      rel === EN
        ? "https://gwenjs.github.io/renderer-html/guide/extending"
        : "https://gwenjs.github.io/renderer-html/fr/guide/extending",
      `](${prefix(rel)}/kit/custom-module#${
        rel === EN ? "requirements-of-a-declaration" : "prerequis-d-une-declaration"
      })`,
      rel === EN ? "Hot reload in dev" : "Rechargement à chaud en dev",
    ]) {
      expect(page, term).toContain(term);
    }
  });

  it.each(PAGES)("%s shows a base manifest and an extension manifest that follow rule 7", (rel) => {
    const [base, extension] = jsonFences(rel);
    const exportsOf = field(base, "exports");
    expect(
      Object.keys(typeof exportsOf === "object" && exportsOf !== null ? exportsOf : {}),
    ).toEqual([".", "./module", "./extension"]);
    expect(typeof field(field(base, "gwen"), "hookNamespace")).toBe("string");
    const peers = field(extension, "peerDependencies");
    const dev = field(extension, "devDependencies");
    const extended = field(field(extension, "gwen"), "extends");
    expect(extended).toEqual(["score"]);
    expect(field(peers, "score")).toMatch(/^\^\d+\.\d+\.\d+$/);
    expect(field(dev, "score")).toMatch(/^\d+\.\d+\.\d+$/);
    expect(field(extension, "dependencies")).toBeUndefined();
  });

  it("the EN and FR pages have the same headings and anchors, and the FR links stay in /fr", () => {
    const en = outline(EN);
    expect(en).toEqual([
      "## base",
      "## extension",
      "## example",
      "## checks",
      "## conformance",
      "## real",
    ]);
    expect(outline(FR)).toEqual(en);
    expect(text(FR)).not.toMatch(/\]\(\/(?:kit|api|guide|essentials)\//);
  });
});

function escape(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
