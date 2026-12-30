/** Profile kit: a ready `define*` that stays in a game that does not use it is refused. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { ConformanceFinding, ConformanceReport } from "@gwenjs/plugin-conformance";
import { editManifest, manifestExports, SLOW_TEST_MS, writeDeep } from "./helpers/fixture.js";
import { check, openKit } from "./helpers/kit-fixture.js";

const PACKAGE = "@fixture/good-plugin";
const HINT =
  "Write /* @__PURE__ */ before the call, so a bundler drops it from a game that does not use it.";
const ACTOR_IMPORT = 'import { defineActor } from "#gwen/actor";';

/** The line that declares an actor at the top of a file. */
function actor(name: string): string {
  return `defineActor("platformer:${name}", () => ({}));`;
}

/** The clean kit with `files` written, and `subpaths` added to `exports`. */
async function plant(
  files: Readonly<Record<string, readonly string[]>>,
  subpaths: Readonly<Record<string, string>> = {},
): Promise<string> {
  const root = await openKit();
  await editManifest(root, (manifest) => {
    Object.assign(manifestExports(manifest), subpaths);
  });
  for (const [relative, lines] of Object.entries(files)) {
    await writeDeep(root, relative, `${lines.join("\n")}\n`);
  }
  return root;
}

function sideEffectsOf(report: ConformanceReport): ConformanceFinding[] {
  return report.findings.filter((finding) => {
    const code: string = finding.code;
    return code === "CONFORMANCE:SIDE_EFFECTS";
  });
}

function messagesOf(report: ConformanceReport): string[] {
  return sideEffectsOf(report)
    .map((finding) => finding.message)
    .sort();
}

/** The message of a `call` of `file` that a bundle keeps, for the entry `subpath`. */
function kept(call: string, file = "dist/index.js", subpath = ""): string {
  return `a bundle that only imports "${PACKAGE}${subpath}" keeps ${call} of ${file}`;
}

const keptActor = (name: string, file?: string, subpath?: string): string =>
  kept(`defineActor("platformer:${name}")`, file, subpath);

/** Profile kit ran `side-effects`, and its messages are `expected`. */
async function expectKept(root: string, expected: readonly string[]): Promise<void> {
  const report = await check(root);
  expect(messagesOf(report)).toEqual([...expected].sort());
  expect(report.checks).toContain("side-effects");
}

/** Profile plugin ran `side-effects` on the same root, and trusts `sideEffects`. */
async function expectTrusted(root: string): Promise<void> {
  const report = await check(root, "plugin");
  expect(report.checks).toContain("side-effects");
  expect(messagesOf(report)).toEqual([]);
}

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

/** The part of a page that starts at `start` and ends before `end`. */
function part(relative: string, start: string, end: string): string {
  const text = readFileSync(path.join(repository, relative), "utf8");
  return text.split(start)[1]?.split(end)[0] ?? "";
}

describe("kit ready defines", { timeout: SLOW_TEST_MS * 2 }, () => {
  it("a ready actor that stays is refused", async () => {
    const root = await plant({
      "dist/index.js": [ACTOR_IMPORT, `export const Hero = ${actor("hero")}`],
    });

    const report = await check(root);

    expect(sideEffectsOf(report).map(({ message, hint, file }) => [message, hint, file])).toEqual([
      [keptActor("hero"), HINT, "package.json"],
    ]);
    await expectTrusted(root);
  });

  it("a listed file does not excuse a ready actor", async () => {
    const root = await plant({
      "dist/index.js": [ACTOR_IMPORT, `export const Hero = ${actor("hero")}`],
    });
    await editManifest(root, (manifest) => {
      manifest.sideEffects = ["./dist/index.js"];
    });

    await expectKept(root, [keptActor("hero")]);
    await expectTrusted(root);
  });

  it("every define of the engine is named", async () => {
    const root = await plant({
      "dist/index.js": [
        'import { defineActor as ready } from "#gwen/actor";',
        'import * as core from "@gwenjs/core";',
        'import { definePlugin } from "@gwenjs/kit/plugin";',
        'ready("platformer:alias", () => ({}));',
        'core.defineStore("platformer:space", () => ({}));',
        'core.defineComponent({ name: "platformer:health", schema: {} });',
        'definePlugin(() => ({ name: "platformer", setup() {} }));',
      ],
    });

    await expectKept(root, [
      keptActor("alias"),
      kept('defineStore("platformer:space")'),
      kept('defineComponent("platformer:health")'),
      kept("definePlugin"),
    ]);
  });

  it("one finding for each entry and call", async () => {
    const root = await plant(
      {
        "dist/index.js": ['export * from "./actors.js";'],
        "dist/actors.js": [
          ACTOR_IMPORT,
          `export const Hero = ${actor("hero")}`,
          `export const Slime = ${actor("slime")}`,
        ],
      },
      { "./actors": "./dist/actors.js" },
    );

    await expectKept(root, [
      keptActor("hero", "dist/actors.js"),
      keptActor("slime", "dist/actors.js"),
      keptActor("hero", "dist/actors.js", "/actors"),
      keptActor("slime", "dist/actors.js", "/actors"),
    ]);
  });

  it("only a define that runs on import is refused", async () => {
    const root = await plant({
      "dist/index.js": [
        ACTOR_IMPORT,
        'import { defineThing as external } from "lib-plugin";',
        "function defineThing(name) { globalThis.gwenThing = name; }",
        `export const Pure = /* @__PURE__ */ ${actor("pure")}`,
        'external("platformer:foreign");',
        'defineThing("platformer:local");',
        'console.log("platformer:other");',
        `export function later() { return ${actor("later")} }`,
        `export const make = () => ${actor("make")}`,
        `export class Spawner { hero = ${actor("field")} static boss = ${actor("boss")} }`,
        "globalThis.gwenUses = [later, make, Spawner];",
        actor("planted"),
      ],
    });

    await expectKept(root, [keptActor("boss"), keptActor("planted")]);
  });

  it("the module and a build entry are not refused", async () => {
    const root = await plant(
      {
        "dist/index.js": [ACTOR_IMPORT, actor("planted")],
        "dist/module.js": [ACTOR_IMPORT, actor("module"), "export default function setup() {}"],
        "dist/ldtk.js": [
          'import { defineGwenModule } from "@gwenjs/kit/module";',
          'export default defineGwenModule({ name: "platformer:ldtk", setup() {} });',
        ],
      },
      { "./ldtk": "./dist/ldtk.js" },
    );

    await expectKept(root, [keptActor("planted")]);
  });

  it("the errors pages and the README say what profile kit refuses", () => {
    const EN = [
      "Profile `kit` also refuses a kept `define*`",
      "`/* @__PURE__ */`",
      "inside a function",
    ];
    const FR = [
      "Le profil `kit` refuse aussi un `define*` conservé",
      "`/* @__PURE__ */`",
      "dans une fonction",
    ];
    const entry = (relative: string): string =>
      part(relative, "### CONFORMANCE:SIDE_EFFECTS {#conformance-side-effects}", "\n### ");
    const row = part("packages/plugin-conformance/README.md", "\n- `side-effects`", "\n");
    const places: ReadonlyArray<readonly [string, string, readonly string[]]> = [
      ["docs/api/errors.md", entry("docs/api/errors.md"), EN],
      ["docs/fr/api/errors.md", entry("docs/fr/api/errors.md"), FR],
      ["README", row, [...EN, "The check runs for profiles `plugin` and `kit`"]],
    ];
    for (const [place, body, expected] of places) {
      expect(
        expected.filter((phrase) => !body.includes(phrase)),
        place,
      ).toEqual([]);
    }
  });
});
