import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { extractFences, type Fence } from "../src/fences.js";
import { checkFences } from "../src/snippets.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const PAGE = "docs/essentials/time-and-pause.md";

/** The text of the page, or "" when it does not exist, so a missing page fails on an assertion. */
function pageText(): string {
  try {
    return readFileSync(path.join(repoRoot, PAGE), "utf8");
  } catch {
    return "";
  }
}

function checkedFences(): Fence[] {
  return extractFences(pageText(), PAGE).filter((fence) => fence.tag === "check");
}

describe("time and pause page", () => {
  it("the time page states the hold reasons, no step under a hold, timeScale untouched and covered scopes still render", () => {
    const page = pageText();
    for (const reason of ["game", "navigation", "overlay", "hidden", "hmr"]) {
      expect([reason, page.includes(`\`${reason}\``)]).toEqual([reason, true]);
    }
    const lower = page.toLowerCase();
    for (const sentence of [
      "a custom string",
      "under a hold there is no simulation step",
      "a pause never writes `timescale`",
      "a covered or sleeping scope skips its update phases and still renders",
    ]) {
      expect([sentence, lower.includes(sentence)]).toEqual([sentence, true]);
    }
  });

  it("the time page says onUpdate still runs with dt 0 under a hold", () => {
    const page = pageText();
    expect(page.toLowerCase()).toContain("there is no simulation step");
    expect(page).toContain("`onUpdate` callbacks still run each frame");
    expect(page).not.toContain("no system update runs");
  });

  it("the time page fences type-check with useTimer from @gwenjs/core/system and a released holdSimulation", () => {
    const fences = checkedFences();
    expect(fences.length).toBeGreaterThan(0);
    expect(checkFences(fences)).toEqual([]);
    const timer = fences.filter(
      (fence) =>
        fence.code.includes("useTimer(") &&
        /import \{[^}]*\buseTimer\b[^}]*\} from "@gwenjs\/core\/system"/.test(fence.code),
    );
    expect(timer).toHaveLength(1);
    const hold = fences.filter((fence) => /const (\w+) = [\w.]*holdSimulation\(/.test(fence.code));
    expect(hold).toHaveLength(1);
    const name = /const (\w+) = [\w.]*holdSimulation\(/.exec(hold[0]?.code ?? "")?.[1] ?? "";
    expect(hold[0]?.code).toContain(`${name}();`);
    const bare = extractFences(pageText(), PAGE).filter((fence) =>
      /import \{[^}]*\buseTimer\b[^}]*\} from ["']@gwenjs\/core["']/.test(fence.code),
    );
    expect(bare).toEqual([]);
  });

  it("the time page names features.hiddenHold and pausable", () => {
    const page = pageText();
    expect(page).toContain("features.hiddenHold: false");
    expect(page.toLowerCase()).toContain(
      "holds are a no-op when `engine.time.pausable` is `false`",
    );
  });

  it("release rule EN FR", () => {
    const read = (file: string): string => readFileSync(path.join(repoRoot, file), "utf8");
    const english = ["goes back to its pool", "delay in each life", "`useTimer`", "`useSequence`"];
    const french = ["retourne dans son pool", "délai à chaque vie", "`useTimer`", "`useSequence`"];
    const comment = ["goes back to its pool", "delay in each life"];
    const sources: [string, string, string[]][] = [
      [PAGE, read(PAGE).split("\n## A delay in each life\n")[1]?.split("\n## ")[0] ?? "", english],
      [
        "docs/fr",
        read("docs/fr/essentials/time-and-pause.md")
          .split("\n## Un délai à chaque vie\n")[1]
          ?.split("\n## ")[0] ?? "",
        french,
      ],
      ["useTimer TSDoc", read("packages/core/src/hooks/use-timer.ts"), comment],
      ["useSequence TSDoc", read("packages/core/src/tween/runtime/use-sequence.ts"), comment],
    ];
    const missing = sources.flatMap(([name, text, says]) =>
      says.filter((words) => !text.includes(words)).map((words) => `${name}: ${words}`),
    );
    expect(missing).toEqual([]);
    const fences = extractFences(sources[0]?.[1] ?? "", PAGE).filter(
      (fence) => fence.tag === "check",
    );
    expect(fences).toHaveLength(1);
    expect(checkFences(fences)).toEqual([]);
  });

  it("steps in order EN FR", () => {
    const pages = [
      {
        file: PAGE,
        heading: "## Steps in order",
        says: ["stands still", "`reset()` stops", "`play()` restarts"],
      },
      {
        file: "docs/fr/essentials/time-and-pause.md",
        heading: "## Des étapes dans l'ordre",
        says: ["reste immobile", "`reset()` arrête", "`play()` relance"],
      },
    ];
    for (const { file, heading, says } of pages) {
      const text = readFileSync(path.join(repoRoot, file), "utf8");
      const section = text.split(`\n${heading}\n`)[1]?.split("\n## ")[0] ?? "";
      expect([file, says.filter((words) => !section.includes(words))]).toEqual([file, []]);
      const fences = extractFences(section, file).filter((fence) => fence.tag === "check");
      expect([file, fences.length]).toEqual([file, 1]);
      expect(checkFences(fences)).toEqual([]);
      for (const part of ["() => fire(3)", "{ wait: ", "{ repeat: true }"]) {
        expect(fences[0]?.code).toContain(part);
      }
    }
  });
});
