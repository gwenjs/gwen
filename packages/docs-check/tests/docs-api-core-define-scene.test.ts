/** @file The `defineScene` entry of the core API pages says what the function returns and when the factory runs. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const HEADING = "defineScene(name, factory, options?)";

/** The entry: from its heading up to the next `###` or `####` heading outside a fence. */
function entry(file: string): string {
  const lines = readFileSync(path.join(repoRoot, file), "utf8").split(/\r?\n/);
  const taken: string[] = [];
  let fence: string | undefined;
  let inside = false;
  for (const text of lines) {
    const mark = /^\s*(`{3,}|~{3,})/.exec(text)?.[1];
    if (mark !== undefined) {
      if (fence === undefined) fence = mark;
      else if (mark.startsWith(fence)) fence = undefined;
    }
    const title = fence === undefined ? /^#{3,4}\s+(.+?)\s*$/.exec(text)?.[1] : undefined;
    if (title !== undefined) {
      if (inside) break;
      if (title === HEADING) inside = true;
    }
    if (inside) taken.push(text);
  }
  return taken.join("\n");
}

/** What the entry says: each banned phrase it still holds, each required phrase it lacks. */
function verdict(file: string, banned: string[], required: string[]) {
  const text = entry(file);
  return {
    found: text !== "",
    banned: banned.filter((phrase) => text.includes(phrase)),
    missing: required.filter((phrase) => !text.includes(phrase)),
  };
}

describe("the defineScene entry of the core API pages", () => {
  it("the EN defineScene entry says each entry and an object, not cached or callable", () => {
    expect(
      verdict(
        "docs/api/core.md",
        ["cached", "only executed once", "callable", "at bootstrap"],
        ["each entry", "object", "sceneName", "factory", "options"],
      ),
    ).toEqual({ found: true, banned: [], missing: [] });
  });

  it("the FR defineScene entry says each entry and an object, not cached or callable", () => {
    expect(
      verdict(
        "docs/fr/api/core.md",
        ["mis en cache", "une seule fois", "appelable", "au démarrage"],
        ["à chaque entrée", "objet", "sceneName", "factory", "options"],
      ),
    ).toEqual({ found: true, banned: [], missing: [] });
  });
});
