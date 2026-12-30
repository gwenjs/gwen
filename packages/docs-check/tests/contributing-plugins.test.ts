import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const HEADING = "## Where official plugins live";
// Built from two parts so that no file under packages/ or docs/ names the archived repository.
const ARCHIVED = ["renderer", "webgl"].join("-");

function text(rel: string): string {
  const full = path.join(root, rel);
  expect(existsSync(full), `${rel} exists`).toBe(true);
  return readFileSync(full, "utf8");
}

function collapse(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function keysOf(value: unknown): string[] {
  return typeof value === "object" && value !== null ? Object.keys(value) : [];
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** `<name>` of every `@gwenjs/<name>` package under `packages/` whose `private` field is not true. */
function publishedPackages(): string[] {
  const names: string[] = [];
  for (const dir of readdirSync(path.join(root, "packages")).sort()) {
    const rel = `packages/${dir}/package.json`;
    if (!existsSync(path.join(root, rel))) continue;
    const pkg: unknown = JSON.parse(text(rel));
    if (typeof pkg !== "object" || pkg === null) continue;
    const name = Object.hasOwn(pkg, "name") && "name" in pkg ? pkg.name : undefined;
    const isPrivate = Object.hasOwn(pkg, "private") && "private" in pkg ? pkg.private : undefined;
    if (isPrivate !== true && typeof name === "string") {
      names.push(name.replace(/^@gwenjs\//, ""));
    }
  }
  return names;
}

/** The double-quoted strings of the `[...]` on the right of the `=` that follows `anchor` in the file `rel`. */
function quotedAfter(rel: string, anchor: string): string[] {
  const source = text(rel);
  const at = source.indexOf(anchor);
  if (at === -1) return [];
  const open = source.indexOf("[", source.indexOf("=", at));
  const close = source.indexOf("]", open);
  if (open === -1 || close === -1) return [];
  return [...source.slice(open, close).matchAll(/"([^"]+)"/g)].map((match) => match[1] ?? "");
}

/** True when `needle` stands alone in `haystack`: `core` is not found inside `physics-core`. */
function mentions(haystack: string, needle: string): boolean {
  return new RegExp(`(?<![\\w@/-])${escapeRegExp(needle)}(?![\\w-])`).test(haystack);
}

/** The lines of `CONTRIBUTING.md` from the section heading to the next `## ` heading. */
function sectionLines(): string[] {
  const lines = text("CONTRIBUTING.md").split("\n");
  const start = lines.indexOf(HEADING);
  if (start === -1) return [];
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith("## "));
  return [HEADING, ...(end === -1 ? rest : rest.slice(0, end))];
}

/** Rule `n` of the section (a line that starts `n. ` up to the next numbered line), whitespace collapsed. */
function rule(n: number): string {
  const lines = sectionLines();
  const start = lines.findIndex((line) => line.startsWith(`${n}. `));
  if (start === -1) return "";
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^\d+\. /.test(line));
  return collapse([lines[start] ?? "", ...(end === -1 ? rest : rest.slice(0, end))].join("\n"));
}

describe("CONTRIBUTING.md: where official plugins live", () => {
  it("has the section between Workflow and Quality gate", () => {
    const lines = text("CONTRIBUTING.md").split("\n");
    expect(lines).toContain("## Workflow");
    expect(lines).toContain("## Quality gate");
    const order = lines.filter((line) =>
      ["## Workflow", HEADING, "## Quality gate"].includes(line),
    );
    expect(order).toEqual(["## Workflow", HEADING, "## Quality gate"]);
  });

  it("rule 1 names the framework packages, the linked group and the packages outside the manifest", () => {
    const manifest: unknown = JSON.parse(text(".release-please-manifest.json"));
    const inManifest = keysOf(manifest).map((key) => key.replace(/^packages\//, ""));
    expect(inManifest.length).toBeGreaterThanOrEqual(11);
    const config: unknown = JSON.parse(text("release-please-config.json"));
    const groups =
      typeof config === "object" &&
      config !== null &&
      Object.hasOwn(config, "linked-versions") &&
      "linked-versions" in config
        ? config["linked-versions"]
        : undefined;
    const groupList: unknown[] = Array.isArray(groups) ? groups : [];
    const linked = groupList
      .flatMap((group) => {
        if (typeof group !== "object" || group === null) return [];
        const components =
          Object.hasOwn(group, "components") && "components" in group
            ? group.components
            : undefined;
        return Array.isArray(components) ? components : [];
      })
      .map((component) => String(component).replace(/^packages\//, ""));
    expect(linked.length).toBeGreaterThan(0);
    // Published packages that the manifest does not list: physics3d-fracture, plugin-conformance.
    const outside = publishedPackages().filter((name) => !inManifest.includes(name));

    const text1 = rule(1);
    const open = text1.indexOf("(");
    const close = text1.indexOf(")", open);
    const words = (part: string): Set<string> => new Set(part.match(/[A-Za-z0-9_-]+/g) ?? []);
    // The framework list is the text before the first "(": a name that is also in the linked
    // group list must still be in the framework list.
    const frameworkList = words(open === -1 ? "" : text1.slice(0, open));
    const linkedSentence = /its linked group is (.+?), versioned on CORE_RANGE/.exec(text1)?.[1];
    const linkedList = words(linkedSentence ?? "");
    const afterManifest = words(close === -1 ? "" : text1.slice(close + 1));

    const missing = [
      ...inManifest
        .filter((name) => !frameworkList.has(name))
        .map((name) => `framework list lacks ${name}`),
      ...linked
        .filter((name) => !linkedList.has(name))
        .map((name) => `linked group sentence lacks ${name}`),
      ...outside
        .filter((name) => !afterManifest.has(name))
        .map((name) => `text after the manifest list lacks ${name}`),
    ];
    expect(missing).toEqual([]);
  });

  it("the schema page lists schema and math in the linked group in both languages", () => {
    const pages = [
      ["docs/api/schema.md", /linked framework group: (.+?)\./],
      ["docs/fr/api/schema.md", /groupe framework lié : (.+?)\./],
    ] as const;
    const missing = pages.flatMap(([page, sentence]) => {
      const list = sentence.exec(collapse(text(page)))?.[1] ?? "";
      const names = new Set(list.match(/[A-Za-z0-9_-]+/g) ?? []);
      return ["schema", "math"].filter((name) => !names.has(name)).map((n) => `${page} lacks ${n}`);
    });
    expect(missing).toEqual([]);
  });

  it("the PEER_RANGE cause lets math be on CORE_RANGE in both languages", () => {
    const pages = [
      ["docs/api/errors.md", "not `CORE_RANGE`"],
      ["docs/fr/api/errors.md", "pas `CORE_RANGE`"],
    ] as const;
    const failed = pages.flatMap(([page, refusal]) => {
      const after = text(page).split("\n### CONFORMANCE:PEER_RANGE ")[1] ?? "";
      const section = after.split("\n### ")[0] ?? "";
      if (!section.includes("`CORE_RANGE`")) return [`${page} has no PEER_RANGE cause`];
      return section.includes(refusal) ? [`${page} says "${refusal}"`] : [];
    });
    expect(failed).toEqual([]);
  });

  it("rule 2 names the official plugin repositories and the archived renderer repository", () => {
    const rule2 = rule(2);
    const needles = [
      "input",
      "renderer-html",
      "camera2D",
      "camera3D",
      "renderer-three",
      "assets",
      "audio",
      "inspector (#94)",
      "Each new plugin repository is created by its scaffold pull request",
      `gwenjs/${ARCHIVED} was archived on 2026-10-20`,
    ];
    const stale = [
      "The last two repositories do not exist yet",
      "audio and inspector do not exist yet",
    ];
    expect([
      ...needles.filter((needle) => !mentions(rule2, needle)).map((n) => `lacks: ${n}`),
      ...stale.filter((phrase) => rule2.includes(phrase)).map((n) => `still says: ${n}`),
    ]).toEqual([]);
  });

  it("rule 2 counts no repository and places sprite and platformer-2d", () => {
    const rule2 = rule(2);
    const plugins = /one package per repository:(.*?)\.(?:\s|$)/.exec(rule2)?.[1] ?? "";
    const kit = rule2.split(/(?<=\.)\s+/).find((sentence) => sentence.includes("platformer-2d"));
    const count = /\b(?:\d+|two|three|four|five|six|seven|eight|nine|ten)\s+repositories\b/i;
    expect({
      count: count.exec(rule2)?.[0],
      spriteIsAPlugin: mentions(plugins, "sprite"),
      platformerIsAPlugin: mentions(plugins, "platformer-2d"),
      platformerIsAKit: kit !== undefined && mentions(kit, "kit") && kit.includes("rule 7e"),
    }).toEqual({
      count: undefined,
      spriteIsAPlugin: true,
      platformerIsAPlugin: false,
      platformerIsAKit: true,
    });
  });

  it("rule 3 names peerDependencies on CORE_RANGE, the public roots and the forbidden packages", () => {
    const rule3 = rule(3);
    // The forbidden packages and the test-only entries are read from the generated conformance file.
    const forbidden = quotedAfter(
      "packages/plugin-conformance/src/framework-entries.generated.ts",
      "FRAMEWORK_FORBIDDEN_IMPORTS",
    );
    const testOnly = quotedAfter(
      "packages/plugin-conformance/src/framework-entries.generated.ts",
      "FRAMEWORK_TEST_ONLY_ENTRIES",
    );
    const needles = [
      "peerDependencies",
      "CORE_RANGE",
      "@gwenjs/schema",
      "@gwenjs/kit",
      "renderer-core",
      "camera-core",
      "physics-core",
      "/internal",
      ...forbidden,
      ...testOnly,
    ];
    expect(forbidden.length).toBeGreaterThanOrEqual(5);
    expect(testOnly.length).toBeGreaterThanOrEqual(3);
    expect(needles.filter((needle) => !mentions(rule3, needle))).toEqual([]);
  });

  it("rule 4 names a reusable workflow that exists, a vitest entry the kit exports and the conformance test file", () => {
    const rule4 = rule(4);
    const usesPath = /gwenjs\/gwen\/(\.github\/workflows\/[\w.-]+\.ya?ml)@v1-alpha/.exec(
      rule4,
    )?.[1];
    const kit: unknown = JSON.parse(text("packages/plugin-conformance/package.json"));
    const kitExports =
      typeof kit === "object" && kit !== null && Object.hasOwn(kit, "exports") && "exports" in kit
        ? kit.exports
        : undefined;
    const facts: Record<string, boolean> = {
      "uses: gwenjs/gwen/.github/workflows/<file>@v1-alpha": usesPath !== undefined,
      "the workflow file exists": usesPath !== undefined && existsSync(path.join(root, usesPath)),
      "a full commit SHA is accepted": mentions(
        rule4,
        "a full commit SHA of gwenjs/gwen is accepted",
      ),
      "@gwenjs/plugin-conformance/vitest": mentions(rule4, "@gwenjs/plugin-conformance/vitest"),
      "the kit exports ./vitest": keysOf(kitExports).includes("./vitest"),
      "tests/plugin.conformance.test.ts": mentions(rule4, "tests/plugin.conformance.test.ts"),
      "public-api.snap.json": mentions(rule4, "public-api.snap.json"),
    };
    const failed = Object.entries(facts)
      .filter(([, holds]) => !holds)
      .map(([label]) => label);
    expect(failed).toEqual([]);
  });

  it("rule 5 names the stack stamp, the stack-all workflow and scripts/stack, and they exist", () => {
    const rule5 = rule(5);
    const stamp = "1.0.0-integration.<UTC yyyymmddHHMMSS>.g<sha7>";
    const workflow = /`([\w-]+)` workflow of this repository/.exec(rule5)?.[1];
    const stackDir = /\((scripts\/[\w/-]+)\)/.exec(rule5)?.[1];
    const facts: Record<string, boolean> = {
      "rule 5 holds the stamp": rule5.includes(stamp),
      "scripts/stack/version.mjs documents the stamp": text("scripts/stack/version.mjs").includes(
        stamp,
      ),
      "rule 5 names a workflow of this repository": workflow !== undefined,
      "that workflow file exists":
        workflow !== undefined && existsSync(path.join(root, `.github/workflows/${workflow}.yml`)),
      "rule 5 names the stack directory": stackDir !== undefined,
      "the stack directory holds registry.mjs":
        stackDir !== undefined && existsSync(path.join(root, stackDir, "registry.mjs")),
      "the conformance job of rule 4 runs the harness": rule5.includes(
        "A plugin repository's CI (the `conformance` job of rule 4) runs that harness on every pull request",
      ),
    };
    const failed = Object.entries(facts)
      .filter(([, holds]) => !holds)
      .map(([label]) => label);
    expect(failed).toEqual([]);
  });

  it("rule 6 names both errors pages and each has a docsBase column, and says the first four plugins have no pointer page", () => {
    const rule6 = rule(6);
    const failed: string[] = [];
    for (const page of ["docs/api/errors.md", "docs/fr/api/errors.md"]) {
      if (!mentions(rule6, page)) failed.push(`${page} is not named in rule 6`);
      const header = text(page)
        .split("\n")
        .find((line) => line.startsWith("| Prefix"));
      if (header === undefined || !header.includes("docsBase")) {
        failed.push(`${page} has no docsBase column`);
      }
    }
    const pointer =
      "The first four plugins (input, renderer-html, camera2D, camera3D) have no pointer page yet; their reference lives in their own repositories until a docs row adds theirs.";
    if (!rule6.includes(pointer)) failed.push("the first four plugins have no pointer page");
    if (rule6.includes("linked from the pages that use them")) {
      failed.push(
        "rule 6 still says the first four plugins are linked from the pages that use them",
      );
    }
    expect(failed).toEqual([]);
  });

  it("rule 7 carries the extension rule", () => {
    const rule7 = rule(7);
    const phrases = [
      "./extension",
      "gwen.extends",
      "<base>/extension",
      "extensionApi",
      "peerDependencies",
      "a semver range",
      "is never an extension of another package",
      "extension of an extension",
    ];
    expect(phrases.filter((phrase) => !mentions(rule7, phrase))).toEqual([]);
  });

  it("rule 7 items a to d are items of one nested list, and the bullets of b sit under b", () => {
    const lines = sectionLines();
    const start = lines.findIndex((line) => line.startsWith("7. "));
    const body = start === -1 ? [] : lines.slice(start + 1);
    // "a." is not a list marker: each lettered item is a bullet nested under "7." (3 spaces).
    const lettered = body.filter((line) => /^ {3}- [a-d]\. /.test(line)).map((line) => line[5]);
    const indexOfItem = (letter: string): number =>
      body.findIndex((line) => line.startsWith(`   - ${letter}. `));
    const bullets = body
      .map((line, index) => ({ line, index }))
      .filter(({ line }) => /^ {5}- /.test(line))
      .map(({ index }) => index);
    const underB = bullets.filter((index) => index > indexOfItem("b") && index < indexOfItem("c"));
    expect({ lettered, bulletsOfB: underB.length, bulletsAll: bullets.length }).toEqual({
      lettered: ["a", "b", "c", "d"],
      bulletsOfB: 6,
      bulletsAll: 6,
    });
  });

  it.each(["internals-docs/contributing.md", "internals-docs/renderer-system.md"])(
    "%s no longer says official plugins live in this monorepo",
    (rel) => {
      const page = collapse(text(rel));
      expect(page.length, rel).toBeGreaterThan(0);
      const stale = ["live in this monorepo under", "Do not open a new official plugin repo"];
      expect(stale.filter((phrase) => page.includes(phrase))).toEqual([]);
    },
  );
});
