import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GWEN_ENGINE_FEATURES } from "@gwenjs/schema";
import { describe, expect, it } from "vitest";
import { extractFences, type Fence } from "../src/fences.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const PAGE = "docs/fr/advanced/build-flags.md";
const EN_PAGE = "docs/advanced/build-flags.md";
const CONFIG = "docs/.vitepress/config.ts";

/** The text of a repo file, or "" when it does not exist, so a missing page fails on an assertion. */
function textOf(file: string): string {
  try {
    return readFileSync(path.join(repoRoot, file), "utf8");
  } catch {
    return "";
  }
}

function fencesOf(file: string): Fence[] {
  return extractFences(textOf(file), file);
}

/** The rows of the table of the section `heading`: each row is its trimmed cells. */
function flagRows(page: string, heading: string): string[][] {
  const start = page.split("\n").indexOf(heading);
  if (start < 0) return [];
  const rest = page.split("\n").slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith("## "));
  return (end < 0 ? rest : rest.slice(0, end))
    .filter((line) => line.startsWith("|"))
    .map((line) =>
      line
        .replace(/^\|/, "")
        .replace(/\|\s*$/, "")
        .split("|")
        .map((cell) => cell.trim()),
    );
}

/** The flag names of the rows, in backticks in the first cell, header and separator left out. */
function flagNames(rows: string[][]): string[] {
  return rows
    .slice(2)
    .map((row) => /^`([^`]+)`$/.exec(row[0] ?? "")?.[1] ?? "")
    .sort();
}

/** True when the rows hold exactly the engine features, zones and the module flag. */
function holdsAllFlags(rows: string[][]): boolean {
  const expected = [...GWEN_ENGINE_FEATURES, "zones", "physics3dMeshWorker", "tweens"].sort();
  const names = flagNames(rows);
  return names.length === expected.length && names.every((name, index) => name === expected[index]);
}

/** The signed numbers of a cell. */
function numbersOf(cell: string): string[] {
  return cell.match(/[+−-]\d+/g) ?? [];
}

describe("French build flags page", () => {
  it("the French build flags page has the same code fences as the English page", () => {
    const english = fencesOf(EN_PAGE);
    const french = fencesOf(PAGE);
    expect(english.length).toBeGreaterThanOrEqual(1);
    expect(french).toHaveLength(english.length);
    const strip = ({ language, tag, code }: Fence) => ({ language, tag, code });
    expect(french.map(strip)).toEqual(english.map(strip));
  });

  it("the French flag table has the same flags as the English table and fails when a row is missing", () => {
    const rows = flagRows(textOf(PAGE), "## Table des flags");
    expect(rows.length).toBeGreaterThan(2);
    expect(holdsAllFlags(flagRows(textOf(EN_PAGE), "## Flag table"))).toBe(true);
    expect(holdsAllFlags(rows)).toBe(true);
    for (let drop = 2; drop < rows.length; drop += 1) {
      expect(holdsAllFlags(rows.filter((_, index) => index !== drop))).toBe(false);
    }
  });

  it("the French build flags page names the five codes with exact /fr/api/errors links and no /api/errors link", () => {
    const page = textOf(PAGE);
    const errors = textOf("docs/fr/api/errors.md");
    const codes: [string, string][] = [
      ["VITE:FEATURE_OFF", "vite-feature-off"],
      ["CORE:FEATURE_DISABLED", "core-feature-disabled"],
      ["APP:CONFIG_INVALID", "app-config-invalid"],
      ["APP:CONFIG_CONFLICT", "app-config-conflict"],
      ["VITE:FEATURE_SCAN_TIMEOUT", "vite-feature-scan-timeout"],
    ];
    for (const [code, anchor] of codes) {
      const link = `[${code}](/fr/api/errors#${anchor})`;
      expect([code, page.includes(link)]).toEqual([code, true]);
      expect([anchor, errors.includes(`{#${anchor}}`)]).toEqual([anchor, true]);
    }
    for (const english of ["](/essentials/", "](/advanced/", "](/api/"]) {
      expect([english, page.includes(english)]).toEqual([english, false]);
    }
    for (const link of ["](/fr/essentials/time-and-pause)", "](/fr/essentials/scene-navigation)"]) {
      expect([link, page.includes(link)]).toEqual([link, true]);
    }
  });

  it("the French build flags page keeps every cost and number of the English page", () => {
    const page = textOf(PAGE);
    const english = flagRows(textOf(EN_PAGE), "## Flag table").slice(2);
    const french = flagRows(page, "## Table des flags").slice(2);
    expect(french).toHaveLength(english.length);
    const costs = (rows: string[][]) => rows.map((row) => [row[0], numbersOf(row[2] ?? "")]);
    expect(costs(french)).toEqual(costs(english));
    expect(english.flatMap((row) => numbersOf(row[2] ?? ""))).toHaveLength(11);
    for (const number of ["+241", "30 s"]) {
      expect([number, page.includes(number)]).toEqual([number, true]);
    }
  });

  it("the scene sub-flag rows quote bytes measured on scene-lean", () => {
    const page = textOf(PAGE);
    const english = flagRows(textOf(EN_PAGE), "## Flag table").slice(2);
    const french = flagRows(page, "## Table des flags").slice(2);
    const names = ["`sceneStack`", "`sceneKeepAlive`", "`sceneGuards`"];
    const cost = (rows: string[][], name: string): string =>
      rows.find((row) => row[0] === name)?.[2] ?? "";
    const costs = names.map((name) => [
      name,
      /^\+\d+ gzip \(scene-lean\)$/.test(cost(french, name)),
      cost(french, name) === cost(english, name),
    ]);
    expect(costs).toEqual(names.map((name) => [name, true, true]));
    const footer =
      page.split("\n").find((line) => line.startsWith("Les coûts sont des octets")) ?? "";
    expect([footer.includes("`hello-light`"), footer.includes("`scene-lean`")]).toEqual([
      true,
      true,
    ]);
  });

  it("says in French a doubt warns", () => {
    const rule = textOf(PAGE)
      .split("\n")
      .find((line) => line.startsWith("2. "));
    expect(rule).toContain(
      "Sous `false`, un usage illisible par le build donne un avertissement avec fichier et ligne : le code est retiré, le build passe.",
    );
  });

  it("FR rule 2 says which plugin use dev tells", () => {
    const rule = textOf(PAGE)
      .split("\n")
      .find((line) => line.startsWith("2. "));
    expect(rule).toContain(
      "Un usage dans un plugin lié est signalé en dev et en build. Un usage dans un plugin pré-bundlé n'est signalé que par le build.",
    );
  });

  it("the French sidebar has one entry per page in the right place", () => {
    const lines = textOf(CONFIG).split("\n");
    const linking = (link: string) => lines.filter((line) => line.includes(`link: '${link}'`));
    expect(linking("/fr/essentials/time-and-pause")).toHaveLength(1);
    expect(linking("/fr/advanced/build-flags")).toHaveLength(1);
    /** The sidebar line right after the line of `previous`. */
    const after = (previous: string): string => {
      const at = lines.findIndex((line) => line.includes(`link: '${previous}'`));
      return at < 0 ? "" : (lines[at + 1] ?? "");
    };
    const entry = (text: string, link: string): string =>
      `      { text: '${text}', link: '${link}' },`;
    expect(after("/fr/essentials/scene-navigation")).toBe(
      entry("Temps et pause", "/fr/essentials/time-and-pause"),
    );
    expect(after("/fr/advanced/build-pipeline")).toBe(
      entry("Flags de build", "/fr/advanced/build-flags"),
    );
  });
});
