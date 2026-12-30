import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GWEN_ENGINE_FEATURES } from "@gwenjs/schema";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const PAGE = "docs/advanced/build-flags.md";

/** The text of a repo file, or "" when it does not exist, so a missing page fails on an assertion. */
function textOf(file: string): string {
  try {
    return readFileSync(path.join(repoRoot, file), "utf8");
  } catch {
    return "";
  }
}

/** The rows of the section `heading`, the flag table: each row is its trimmed cells. */
function flagRows(page: string, heading = "## Flag table"): string[][] {
  const start = page.indexOf(`\n${heading}\n`);
  if (start < 0) return [];
  const rest = page.slice(start + heading.length + 1);
  const end = rest.search(/^## /m);
  const section = end < 0 ? rest : rest.slice(0, end);
  return section
    .split("\n")
    .filter((line) => line.startsWith("|"))
    .map((line) =>
      line
        .replace(/^\|/, "")
        .replace(/\|\s*$/, "")
        .split("|")
        .map((cell) => cell.trim()),
    );
}

/** The lines of one block of `enSidebar`, from its `text:` line to the next block. */
function sidebarBlock(config: string, title: string): string[] {
  const lines = config.split("\n");
  const first = lines.findIndex((line) => line === "const enSidebar = [");
  const last = lines.findIndex((line, index) => index > first && line === "]");
  const english = first < 0 || last < 0 ? [] : lines.slice(first, last);
  const from = english.findIndex((line) => line === `    text: '${title}',`);
  if (from < 0) return [];
  const next = english.findIndex((line, index) => index > from && /^ {4}text: '/.test(line));
  return english.slice(from, next < 0 ? undefined : next);
}

describe("build flags page", () => {
  it("the flag table has one row per engine feature, zones and the module flag, each with a turned-on-by cell, and no estimated cost", () => {
    const page = textOf(PAGE);
    const [header, , ...rows] = flagRows(page);
    expect(header).toEqual(["Flag", "Turned on by", "Cost"]);
    const names = rows.map((row) => /^`([^`]+)`$/.exec(row[0] ?? "")?.[1] ?? "");
    const expected = [...GWEN_ENGINE_FEATURES, "zones", "physics3dMeshWorker", "tweens"];
    expect([...names].sort()).toEqual(expected.sort());
    for (const row of rows) {
      expect([row[0], (row[1] ?? "").length > 0]).toEqual([row[0], true]);
    }
    const preload = rows.find((row) => row[0] === "`scenePreload`");
    expect(preload?.[1]).not.toContain("useAsset");
    for (const estimated of ["-1500", "-800", "−1500", "−800"]) {
      expect([estimated, page.includes(estimated)]).toEqual([estimated, false]);
    }
  });

  it("mesh worker flag row", () => {
    const pages = [
      {
        file: PAGE,
        heading: "## Flag table",
        cost: /^[+−]\d+ gzip when off/,
        start: "With `physics3dMeshWorker` off",
        off: "built at once",
        preload: "A game that imports `preloadMeshCollider` keeps the worker file.",
      },
      {
        file: "docs/fr/advanced/build-flags.md",
        heading: "## Table des flags",
        cost: /^[+−]\d+ gzip quand désactivé/,
        start: "Quand `physics3dMeshWorker` est désactivé",
        off: "construit tout de suite",
        preload: "Un jeu qui importe `preloadMeshCollider` garde le fichier du worker.",
      },
    ];
    for (const { file, heading, cost, start, off, preload } of pages) {
      const page = textOf(file);
      const row = flagRows(page, heading).find((cells) => cells[0] === "`physics3dMeshWorker`");
      expect([file, row?.[1] ?? ""]).toEqual([file, expect.stringContaining("`useMeshCollider`")]);
      expect([file, row?.[2] ?? ""]).toEqual([file, expect.stringMatching(cost)]);
      const paragraph = page.split("\n").find((line) => line.startsWith(start)) ?? "";
      expect([file, paragraph]).toEqual([file, expect.stringContaining(off)]);
      expect([file, paragraph]).toEqual([file, expect.stringContaining(preload)]);
    }
  });

  it("tweens flag row", () => {
    const pages = [
      {
        file: PAGE,
        heading: "## Flag table",
        cost: /^−\d+ gzip when off$/,
        measured: "`tweens`, a flag of the tween module, is measured on the `hello-3d` example",
      },
      {
        file: "docs/fr/advanced/build-flags.md",
        heading: "## Table des flags",
        cost: /^−\d+ gzip quand désactivé$/,
        measured: "`tweens`, un flag du module tween, est mesurée sur l'exemple `hello-3d`",
      },
    ];
    for (const { file, heading, cost, measured } of pages) {
      const page = textOf(file);
      const row = flagRows(page, heading).find((cells) => cells[0] === "`tweens`");
      for (const name of ["`useTween`", "`useSequence`", '`"tween:manager"`']) {
        expect([file, row?.[1] ?? ""]).toEqual([file, expect.stringContaining(name)]);
      }
      expect([file, row?.[2] ?? ""]).toEqual([file, expect.stringMatching(cost)]);
      expect([file, page.includes(measured)]).toEqual([file, true]);
    }
  });

  it("actorWithoutPrefab cost row", () => {
    const pages = [
      {
        file: PAGE,
        heading: "## Flag table",
        cost: "+455 gzip (a game that uses the form)",
        measured: "`actorWithoutPrefab` is measured on the `hello-3d` example",
      },
      {
        file: "docs/fr/advanced/build-flags.md",
        heading: "## Table des flags",
        cost: "+455 gzip (un jeu qui utilise cette forme)",
        measured: "`actorWithoutPrefab` est mesurée sur l'exemple `hello-3d`",
      },
    ];
    for (const { file, heading, cost, measured } of pages) {
      const page = textOf(file);
      const row = flagRows(page, heading).find((cells) => cells[0] === "`actorWithoutPrefab`");
      expect([file, row?.[2]]).toEqual([file, cost]);
      expect([file, page.includes(measured)]).toEqual([file, true]);
    }
  });

  it("actorPlace3d cost row", () => {
    const pages = [
      {
        file: PAGE,
        heading: "## Flag table",
        cost: "+590 gzip (a game that uses the form)",
        measured:
          "The row `actorPlace3d` is measured on the `hello-3d` example with its one actor written with no prefab: the build with `features: { actorPlace3d: true }` minus the default build.",
      },
      {
        file: "docs/fr/advanced/build-flags.md",
        heading: "## Table des flags",
        cost: "+590 gzip (un jeu qui utilise cette forme)",
        measured:
          "La ligne `actorPlace3d` est mesurée sur l'exemple `hello-3d` avec son seul acteur écrit sans prefab : le build avec `features: { actorPlace3d: true }` moins le build par défaut.",
      },
    ];
    for (const { file, heading, cost, measured } of pages) {
      const page = textOf(file);
      const row = flagRows(page, heading).find((cells) => cells[0] === "`actorPlace3d`");
      expect([file, row?.[2]]).toEqual([file, cost]);
      expect([file, page.includes(measured)]).toEqual([file, true]);
    }
  });

  it("scenePreload cost row", () => {
    const pages = [
      { file: PAGE, heading: "## Flag table", cost: "+646 gzip" },
      { file: "docs/fr/advanced/build-flags.md", heading: "## Table des flags", cost: "+646 gzip" },
    ];
    for (const { file, heading, cost } of pages) {
      const row = flagRows(textOf(file), heading).find((cells) => cells[0] === "`scenePreload`");
      expect([file, row?.[2]]).toEqual([file, cost]);
    }
  });

  it("the scene sub-flag rows quote bytes measured on scene-lean", () => {
    const page = textOf(PAGE);
    const rows = flagRows(page).slice(2);
    const costs = ["`sceneStack`", "`sceneKeepAlive`", "`sceneGuards`"].map((name) => [
      name,
      /^\+\d+ gzip \(scene-lean\)$/.test(rows.find((row) => row[0] === name)?.[2] ?? ""),
    ]);
    expect(costs).toEqual([
      ["`sceneStack`", true],
      ["`sceneKeepAlive`", true],
      ["`sceneGuards`", true],
    ]);
    const footer = page.split("\n").find((line) => line.startsWith("Costs are gzip bytes")) ?? "";
    expect([footer.includes("`hello-light`"), footer.includes("`scene-lean`")]).toEqual([
      true,
      true,
    ]);
  });

  it("the build flags page states the three rules, names the codes and says there is no scope flag", () => {
    const page = textOf(PAGE);
    const lower = page.toLowerCase();
    for (const sentence of [
      "a doubtful use turns the flag on, with a build note",
      "`features.x: false` with a use is a build error with the file and line",
      "a disabled path reached at run time throws in dev and in prod",
      "there is no scope flag",
    ]) {
      expect([sentence, lower.includes(sentence)]).toEqual([sentence, true]);
    }
    for (const code of [
      "VITE:FEATURE_OFF",
      "CORE:FEATURE_DISABLED",
      "APP:CONFIG_INVALID",
      "APP:CONFIG_CONFLICT",
      "VITE:FEATURE_SCAN_TIMEOUT",
    ]) {
      expect([code, page.includes(code)]).toEqual([code, true]);
    }
  });

  it("says a doubt under false warns", () => {
    const rule = textOf(PAGE)
      .split("\n")
      .find((line) => line.startsWith("2. "));
    expect(rule).toContain(
      "Under `false`, a use the build cannot read is a warning with file and line: the code is left out, the build passes.",
    );
  });

  it("rule 2 says which plugin use dev tells", () => {
    const rule = textOf(PAGE)
      .split("\n")
      .find((line) => line.startsWith("2. "));
    expect(rule).toContain(
      "A use in a linked plugin is told in dev and in build. A use in a pre-bundled plugin is told by the build only.",
    );
  });

  it("both pages have one entry in their block of the English sidebar", () => {
    const config = textOf("docs/.vitepress/config.ts");
    const essentials = sidebarBlock(config, "Essentials");
    const further = sidebarBlock(config, "Going Further");
    const time = (line: string): boolean =>
      line.includes("text: 'Time and Pause'") &&
      line.includes("link: '/essentials/time-and-pause'");
    const flags = (line: string): boolean =>
      line.includes("text: 'Build Flags'") && line.includes("link: '/advanced/build-flags'");
    expect(essentials.filter(time)).toHaveLength(1);
    expect(further.filter(flags)).toHaveLength(1);
    expect(config.split("\n").filter(time)).toHaveLength(1);
    expect(config.split("\n").filter(flags)).toHaveLength(1);
  });
});
