import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

interface SnapEntry {
  values?: string[];
  types?: string[];
}

interface TableRow {
  names: string[];
  from: string;
}

const read = (rel: string): string => readFileSync(path.join(repoRoot, rel), "utf8");

const exportsByPackage = new Map<string, Record<string, SnapEntry>>();
const readmes: string[] = ["CLAUDE.md", "README.md"];

for (const dir of readdirSync(path.join(repoRoot, "packages"))) {
  const pkgDir = path.join("packages", dir);
  try {
    const snap: Record<string, SnapEntry> = JSON.parse(
      read(path.join(pkgDir, "public-api.snap.json")),
    );
    const manifest: { name: string } = JSON.parse(read(path.join(pkgDir, "package.json")));
    exportsByPackage.set(manifest.name, snap);
  } catch {
    // Packages without a snapshot export nothing to check.
  }
  try {
    read(path.join(pkgDir, "README.md"));
    readmes.push(path.join(pkgDir, "README.md"));
  } catch {
    // No package README.
  }
}

/** The `## Subpath imports` section of a markdown file, up to the next heading. */
function subpathSection(markdown: string): string {
  const start = markdown.indexOf("## Subpath imports");
  const rest = markdown.slice(start);
  const end = rest.indexOf("\n## ", 1);
  return end === -1 ? rest : rest.slice(0, end);
}

/** Rows of every table of `text`: backticked names of the first cell, specifier of the second. */
function tableRows(text: string): TableRow[] {
  const rows: TableRow[] = [];
  for (const line of text.split("\n")) {
    const cells = line.split("|").map((cell) => cell.trim());
    const first = cells[1];
    const second = cells[2];
    if (!first || !second || !second.startsWith("`@gwenjs/")) continue;
    const withoutNotes = first.replace(/\([^)]*\)/g, "");
    const names = [...withoutNotes.matchAll(/`([^`]+)`/g)].map((match) => match[1] ?? "");
    rows.push({ names, from: second.replaceAll("`", "") });
  }
  return rows;
}

/** Exports of a specifier per the snapshots; empty for an unknown package or subpath. */
function exportedBy(specifier: string): Set<string> {
  const packages = [...exportsByPackage.keys()].sort((a, b) => b.length - a.length);
  const pkg = packages.find((name) => specifier === name || specifier.startsWith(`${name}/`));
  if (!pkg) return new Set();
  const subpath = specifier === pkg ? "." : `.${specifier.slice(pkg.length)}`;
  const entry = exportsByPackage.get(pkg)?.[subpath];
  return new Set([...(entry?.values ?? []), ...(entry?.types ?? [])]);
}

/** Every `name from specifier` of the tables of `text` that its subpath does not export. */
function missingNames(text: string): string[] {
  const missing: string[] = [];
  for (const row of tableRows(text)) {
    const exported = exportedBy(row.from);
    for (const name of row.names) {
      if (!exported.has(name)) missing.push(`${name} from ${row.from}`);
    }
  }
  return missing;
}

describe("agent-facing files name real exports", () => {
  it("every name of the CLAUDE.md subpath table is exported by its subpath", () => {
    expect(missingNames(subpathSection(read("CLAUDE.md")))).toEqual([]);
  });

  it("a table row with an unknown package or subpath counts every name as missing", () => {
    const inline = [
      "",
      "| What | From |",
      "|---|---|",
      "| `ghostA` `ghostB` | `@gwenjs/core/nowhere` |",
      "| `ghostC` | `@gwenjs/nowhere` |",
      "| `defineScene` … (`ghostD` is skipped) | `@gwenjs/core/scene` |",
      "| `useStaticBody` … | `@gwenjs/physics2d` |",
      "",
    ].join("\n");
    expect(missingNames(subpathSection(read("CLAUDE.md")) + inline)).toEqual([
      "ghostA from @gwenjs/core/nowhere",
      "ghostB from @gwenjs/core/nowhere",
      "ghostC from @gwenjs/nowhere",
    ]);
  });

  it("the subpath table lists the scene, zone and bootstrap entries", () => {
    const rows = tableRows(subpathSection(read("CLAUDE.md")));
    const namesOf = (from: string) => rows.find((row) => row.from === from)?.names;
    expect(namesOf("@gwenjs/core/scene")).toEqual([
      "defineScene",
      "useScenes",
      "useOwnerScene",
      "useSystem",
      "onEnter",
      "onExit",
      "onPreload",
      "onTransitionExit",
      "onTransitionEnter",
      "deny",
      "redirect",
    ]);
    expect(namesOf("@gwenjs/core/zone")).toEqual(["defineZone", "useZones"]);
    expect(namesOf("@gwenjs/core/bootstrap")).toEqual(["startScenes"]);
    expect(subpathSection(read("CLAUDE.md"))).toContain(
      "(generated entry only, no semver guarantee)",
    );
  });

  it("CLAUDE.md, README.md and package READMEs name no scene router", () => {
    const banned =
      /defineSceneRouter|useSceneRouter|SceneRouter|nav\.send|src\/router\.ts|sceneRouter|scene router/i;
    const found = readmes.filter((file) => banned.test(read(file)));
    expect(found).toEqual([]);
    expect(read("CLAUDE.md")).not.toContain("Router");
  });

  it("the app README describes the build-time package with real hooks only", () => {
    const readme = read("packages/app/README.md");
    const intro = readme.slice(0, readme.indexOf("## Public exports"));
    for (const needle of [
      "new GwenApp()",
      "setupModules",
      "@gwenjs/vite",
      "startScenes",
      ".gwen/types",
      "build:before",
      "build:done",
      "module:before",
      "module:done",
      "@gwenjs/kit/module",
    ]) {
      expect(intro, needle).toContain(needle);
    }
    for (const needle of [
      "createApp",
      "app:before-init",
      "app:ready",
      "app:error",
      "WASM",
      "Resolves and registers",
    ]) {
      expect(intro, needle).not.toContain(needle);
    }
    const hooksTable = intro.slice(intro.indexOf("## Hooks"));
    const hookRows = hooksTable.split("\n").filter((line) => /^\| `/.test(line));
    expect(hookRows).toHaveLength(4);
  });

  it("the app README gets the types from prepare() after setupModules", () => {
    const readme = read("packages/app/README.md");
    const intro = readme.slice(0, readme.indexOf("## Public exports"));
    const usage = intro.slice(
      intro.indexOf("## Build-time use"),
      intro.indexOf("## Configuration"),
    );
    const setup = usage.indexOf("await app.setupModules(");
    const prepare = usage.indexOf("await app.prepare(");
    expect(setup).toBeGreaterThan(-1);
    expect(prepare).toBeGreaterThan(setup);
    expect(usage).not.toContain("whole flow");
    expect(usage).toContain("`prepare()`");
  });

  it("two source comments name no scene router", () => {
    for (const file of ["packages/schema/src/plugin.ts", "packages/app/src/default-modules.ts"]) {
      expect(read(file), file).not.toMatch(/scene router|router modules/i);
    }
  });
});
