import { existsSync, readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it, vi } from "vitest";
import { createEngine } from "@gwenjs/core/node";
import { startScenes } from "@gwenjs/core/testing";
import { getCurrentScope } from "@gwenjs/kit";
import { defineScene } from "#gwen/scene";
import { checkPluginPackage } from "@gwenjs/plugin-conformance";
import { STEPS } from "../src/hud/steps.js";
import {
  editManifest,
  fixtureOpener,
  SLOW_TEST_MS,
  writeDeep,
  writeSource,
} from "./helpers/fixture.js";
import { importSpecifiers } from "./helpers/import-scan.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file: string): string => readFileSync(path.join(root, file), "utf8");
const openFixture = fixtureOpener();

/** A module of `src`, or `{}` when it is absent: the test then fails on its assertion. */
const src = async <T>(name: string): Promise<Partial<T>> => {
  const file = `../src/${name}.js`;
  return import(/* @vite-ignore */ file).catch(() => ({}));
};

it("hud entry exported", async () => {
  const manifest: unknown = JSON.parse(read("package.json"));
  const snapshot: unknown = JSON.parse(read("public-api.snap.json"));
  expect(manifest).toHaveProperty(["exports", "./hud-page"], {
    types: "./dist/hud-page.d.ts",
    import: "./dist/hud-page.js",
  });
  expect(read("vite.config.ts")).toContain("src/hud-page.ts");
  expect(snapshot).toHaveProperty(["./hud-page", "values"], ["hudPage"]);
  expect(read("README.md")).toContain("`@gwenjs/plugin-conformance/hud-page`");
  expect(read("README.md")).toContain("### `./hud-page`");
  const page = await src<typeof import("../src/hud-page.js")>("hud-page");
  expect(Object.keys(page)).toEqual(["hudPage"]);
});

it(
  "hud entry imported",
  async () => {
    const fixture = await openFixture();
    await editManifest(fixture.root, (manifest) => {
      manifest.devDependencies = { "@gwenjs/plugin-conformance": "*" };
    });
    const lines = [
      'import { hudPage } from "@gwenjs/plugin-conformance/hud-page";',
      "export { hudPage };",
      "",
    ].join("\n");
    await writeSource(fixture.root, "src/a.ts", lines);
    await writeDeep(fixture.root, "tests/hud.test.ts", lines);
    const report = await checkPluginPackage({ root: fixture.root, profile: "plugin" });
    const imports = report.findings
      .filter((finding) => finding.code.startsWith("CONFORMANCE:IMPORT_"))
      .map((finding) => `${finding.code} ${finding.file}:${finding.line}`);
    // The entry is for tests: `src` may not import it.
    expect(imports).toEqual(["CONFORMANCE:IMPORT_FOREIGN_PLUGIN src/a.ts:1"]);
  },
  SLOW_TEST_MS,
);

/** `entry` and every file of `src` it reaches by a relative import. */
function reached(entry: string, seen = new Set<string>()): Set<string> {
  const file = `src/${entry}`;
  expect(existsSync(path.join(root, file)), `${file} exists`).toBe(true);
  if (seen.has(file)) return seen;
  seen.add(file);
  for (const specifier of importSpecifiers(read(file))) {
    if (!specifier.startsWith(".")) continue;
    reached(path.join(path.dirname(entry), specifier.replace(/\.js$/, ".ts")), seen);
  }
  return seen;
}

const RENDERER_OR_ELEMENT =
  /renderer-(html|canvas|three)|\b(pixi|three)\b|querySelector|getElements?By|textContent|innerHTML|shadowRoot|\bdocument\b/i;

it("hud platforms", () => {
  const files = [...reached("hud-page.ts")];
  const nodeImports = files
    .flatMap((file) => importSpecifiers(read(file)))
    .filter((each) => each.startsWith("node:") || builtinModules.includes(each));
  expect(nodeImports).toEqual([]);
  for (const file of files) expect(read(file), file).not.toMatch(RENDERER_OR_ELEMENT);
});

/** The `en` and `fr` lines of code `name` in the table that generates the errors pages. */
const texts = (name: string): string[] =>
  read("errors.table.json").split(`"name": "${name}",`)[1]?.split("\n").slice(1, 3) ?? [];

it("hud error texts", () => {
  const imports = texts("IMPORT_FOREIGN_PLUGIN");
  expect(imports).toHaveLength(2);
  for (const text of imports) expect(text).toContain("`@gwenjs/plugin-conformance/hud-page`");
});

declare global {
  var __gwenHud: ((step: string) => Promise<boolean>) | undefined;
}

interface Game {
  readonly show: (step: string) => Promise<boolean>;
  /** Each `set` call: its text, and the display frames passed when it is made. */
  readonly sets: readonly (readonly [text: string, frame: number])[];
  /** The text of each caller that is still there, in the order they were made. */
  readonly shown: () => string[];
  /** The renderer throws for the next caller. */
  readonly refuse: () => void;
}

/** Runs `body` on `hudPage` in a real engine, over a renderer that records. */
async function onHudPage(body: (game: Game) => Promise<void>): Promise<void> {
  const { hudPage } = await src<typeof import("../src/hud-page.js")>("hud-page");
  if (!hudPage) throw new Error("hudPage");
  let frame = 0;
  const waiting: (() => void)[] = [];
  vi.stubGlobal("requestAnimationFrame", (next: () => void) => {
    if (waiting.push(next) > 1) return;
    setImmediate(() => {
      frame++;
      for (const each of waiting.splice(0)) each();
    });
  });
  vi.stubGlobal("__gwenHud", undefined);
  const callers = new Set<{ text: string }>();
  const sets: [string, number][] = [];
  let refused = false;
  const useHudText = () => {
    if (refused) {
      refused = false;
      throw new Error("no HUD");
    }
    const caller = { text: "" };
    callers.add(caller);
    getCurrentScope()?.onCleanup(() => callers.delete(caller));
    return {
      set(text: string): void {
        caller.text = text;
        sets.push([text, frame]);
      },
    };
  };
  const engine = await createEngine({ maxEntities: 64 });
  try {
    const Main = defineScene("hud-main", hudPage({ useHudText }));
    await startScenes(engine, (registry) => registry.register(Main), Main.sceneName);
    const show = globalThis.__gwenHud;
    expect(show, "the page takes steps").toBeDefined();
    if (!show) throw new Error("__gwenHud");
    await body({
      show,
      sets,
      shown: () => [...callers].map(({ text }) => text),
      refuse: () => {
        refused = true;
      },
    });
  } finally {
    await engine.stop();
    vi.unstubAllGlobals();
  }
}

it(
  "hud page keeps each value two frames",
  () =>
    onHudPage(async ({ show, sets }) => {
      // No step has three values yet: one is given three for this test.
      const kept = STEPS.emptied;
      STEPS.emptied = [{ corner: "top-left", sets: ["a", "b", "c"] }];
      try {
        expect(await show("emptied")).toBe(true);
      } finally {
        STEPS.emptied = kept;
      }
      expect(sets).toEqual([
        ["a", 0],
        ["b", 2],
        ["c", 4],
      ]);
    }),
  SLOW_TEST_MS,
);

it(
  "hud steps run one after the other",
  () =>
    onHudPage(async ({ show, shown, refuse }) => {
      const answers: unknown[] = [];
      const ask = (step: string) =>
        show(step).then((known) => answers.push([step, known, shown()]));
      await Promise.all([ask("emptied"), ask("set-again")]);
      // Each answers while its own step is shown, its own later `set` calls made.
      expect(answers).toEqual([
        ["emptied", true, ["", "HHHH"]],
        ["set-again", true, ["HHHH"]],
      ]);
      // A step that fails does not hold the next one.
      refuse();
      const failed = show("left");
      const next = show("right");
      await expect(failed).rejects.toThrow("no HUD");
      expect(await next).toBe(true);
      expect(shown()).toEqual(["HHHH"]);
    }),
  SLOW_TEST_MS,
);
