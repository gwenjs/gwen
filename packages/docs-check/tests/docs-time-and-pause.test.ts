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
});
