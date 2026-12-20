import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

/** The text of a repo file, or "" when it does not exist, so a missing page fails on an assertion. */
function textOf(file: string): string {
  try {
    return readFileSync(path.join(repoRoot, file), "utf8");
  } catch {
    return "";
  }
}

const NOTIFY_EN =
  "`scene:enter`, `scene:leave`, `scene:stack` and `scene:error` notify: the runtime calls each listener and does not wait for it.";
const GATES_EN =
  "The gates are awaited: `scene:preload`, `scene:beforeLeave`, `scene:transition:leave` and `scene:transition:enter`.";
const NOTIFY_FR =
  "`scene:enter`, `scene:leave`, `scene:stack` et `scene:error` notifient : le runtime appelle chaque écouteur et ne l'attend pas.";
const GATES_FR =
  "Les gates sont attendues : `scene:preload`, `scene:beforeLeave`, `scene:transition:leave` et `scene:transition:enter`.";
const SCENES_EN = "`scene:enter` and `scene:leave` notify: the runtime does not wait for them.";
const SCENES_FR = "`scene:enter` et `scene:leave` notifient : le runtime ne les attend pas.";

/** What each page must say. */
const MUST_SAY: Readonly<Record<string, readonly string[]>> = {
  "docs/essentials/hooks.md": [NOTIFY_EN, GATES_EN],
  "docs/advanced/hooks.md": [NOTIFY_EN, GATES_EN],
  "docs/fr/essentials/hooks.md": [NOTIFY_FR, GATES_FR],
  "docs/fr/advanced/hooks.md": [NOTIFY_FR, GATES_FR],
  "docs/essentials/scenes.md": [SCENES_EN],
  "docs/fr/essentials/scenes.md": [SCENES_FR],
};

const NOTIFY_HOOKS = ["scene:enter", "scene:leave", "scene:stack", "scene:error"] as const;

describe("the scene hooks docs", () => {
  it("docs name notify and gate", () => {
    const missing = Object.fromEntries(
      Object.entries(MUST_SAY).map(([file, claims]) => {
        const text = textOf(file);
        return [file, claims.filter((claim) => !text.includes(claim))];
      }),
    );
    const schema = textOf("packages/schema/src/runtime-hooks.ts");
    const silent = NOTIFY_HOOKS.filter((hook) => {
      const at = schema.indexOf(`"${hook}":`);
      return !schema.slice(schema.lastIndexOf("/**", at), at).includes("notifies; not awaited");
    });

    expect({ missing, silent }).toEqual({
      missing: Object.fromEntries(Object.keys(MUST_SAY).map((file) => [file, []])),
      silent: [],
    });
  });
});
