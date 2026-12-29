/**
 * @file `range.chosen`: the copy the game named itself, by its spec or an override, is told apart
 * from a wrong version of the registry. Real packages in temp folders.
 */

import path from "node:path";
import { defineGwenModule } from "@gwenjs/kit/module";
import { GwenError } from "@gwenjs/schema";
import { afterEach, describe, expect, it } from "vitest";
import { GwenApp } from "../src/app.js";
import { resolveLoadedConfig } from "../src/config.js";
import { readPackageIssues } from "../src/resolve.js";
import {
  install,
  kit,
  manifest,
  plugin,
  removeFolders,
  tempFolder,
  writeFileIn,
} from "./package-fixture.js";

afterEach(removeFolders);

/** A version of the stack, as the CI of a kit installs it. */
const STACK = "1.0.0-integration.20261228132642.ge28331a";

interface Game {
  readonly spec?: string;
  readonly name?: string;
  readonly installed?: string;
  readonly range?: string;
  /** Other fields of the `package.json` of the game. */
  readonly fields?: object;
}

/** A game `fix-game` that lists a kit and its peer, with `installed` on the disk. */
function game({
  spec = "^2.0.0",
  name = "fix-plugin",
  installed = "2.0.0",
  range = "^1.0.0",
  fields = {},
}: Game): string {
  const root = manifest(tempFolder(), {
    name: "fix-game",
    dependencies: { "fix-kit": "1.0.0", [name]: spec },
    ...fields,
  });
  install(root, kit("fix-kit", { [name]: range }));
  install(root, plugin(name, installed));
  return root;
}

function problem(options: Game) {
  return readPackageIssues(game(options))[0]?.problem;
}

const chosen = (installed = "2.0.0") => ({ kind: "range", installed, chosen: true });
const wrong = (installed = "2.0.0") => ({ kind: "range", installed });

describe("range.chosen", () => {
  it("file, link, workspace", () => {
    for (const spec of ["file:../plugin", "link:../plugin", "portal:../plugin", "workspace:*"]) {
      expect(problem({ spec }), spec).toStrictEqual(chosen());
    }
  });

  it("URLs and dist-tags", () => {
    for (const spec of [
      "git+https://example.com/plugin.git",
      "git://example.com/plugin.git",
      "https://example.com/plugin.tgz",
      "github:owner/plugin",
      "owner/plugin#main",
      "next",
      "beta",
    ]) {
      expect(problem({ spec }), spec).toStrictEqual(chosen());
    }
    for (const spec of ["latest", "catalog:", "catalog:games", "npm:fix-fork@^2.0.0"]) {
      expect(problem({ spec }), spec).toStrictEqual(wrong());
    }
  });

  it("package.json overrides", () => {
    // Each version is in the range of the game: only the override can say the game chose it.
    expect(problem({})).toStrictEqual(wrong());
    const scoped = "@scope/fix-plugin";
    for (const [fields, name] of [
      [{ overrides: { "fix-plugin": "2.0.0" } }],
      [{ overrides: { "fix-plugin@^1": "2.0.0" } }],
      [{ overrides: { "fix-plugin": { ".": "2.0.0" } } }],
      [{ overrides: { "fix-kit": { "fix-plugin": "2.0.0" } } }],
      [{ overrides: { "fix-game": { "fix-plugin": "2.0.0" } } }],
      [{ pnpm: { overrides: { "fix-kit>fix-plugin": "2.0.0" } } }],
      [{ pnpm: { overrides: { "fix-game@1>fix-plugin@>=1": "2.0.0" } } }],
      [{ resolutions: { "**/fix-plugin": "2.0.0" } }],
      [{ resolutions: { "fix-kit/fix-plugin": "2.0.0" } }],
      [{ overrides: { [scoped]: "2.0.0" } }, scoped],
      [{ pnpm: { overrides: { [`fix-kit>${scoped}@1`]: "2.0.0" } } }, scoped],
      [{ resolutions: { [`**/${scoped}`]: "2.0.0" } }, scoped],
    ] as const) {
      const options = name === undefined ? { fields } : { fields, name };
      expect(problem(options), JSON.stringify(fields)).toStrictEqual(chosen());
    }
    for (const fields of [
      { overrides: { "fix-other": { "fix-plugin": "2.0.0" } } },
      { overrides: { "fix-plugin": { "fix-dependency": "2.0.0" } } },
      { pnpm: { overrides: { "fix-other>fix-plugin": "2.0.0" } } },
      { pnpm: { overrides: { "fix-plugin>fix-dependency": "2.0.0" } } },
      { resolutions: { "fix-other/fix-plugin": "2.0.0" } },
    ]) {
      expect(problem({ fields }), JSON.stringify(fields)).toStrictEqual(wrong());
    }

    // The override of the workspace root reaches its games.
    const root = manifest(tempFolder(), {
      workspaces: ["games/*"],
      overrides: { "fix-plugin": "2" },
    });
    const member = manifest(path.join(root, "games", "one"), {
      dependencies: { "fix-kit": "1.0.0", "fix-plugin": "^2.0.0" },
    });
    install(root, kit("fix-kit", { "fix-plugin": "^1.0.0" }));
    install(root, plugin("fix-plugin", "2.0.0"));
    expect(readPackageIssues(member)[0]?.problem).toStrictEqual(chosen());
  });

  it("yaml overrides", () => {
    const names = {
      "@scope/fix-plugin": true,
      "fix-quoted": true,
      "fix-nested": true,
      "fix-late": true,
      "fix-other": false,
      "fix-catalog": false,
      "fix-built": false,
    };
    const yaml = [
      "packages:",
      '  - "games/*"',
      "",
      "catalog:",
      "  fix-catalog: ^2.0.0",
      "",
      "overrides: # pinned until the next release",
      "  # the builds of the stack",
      '  "@scope/fix-plugin": 2.0.0',
      "  'fix-quoted@^1': ^2.0.0",
      "  fix-kit>fix-nested: 2.0.0",
      "  somebody>fix-other: 2.0.0",
      "",
      '  fix-late: "2.0.0" # for the CI',
      "onlyBuiltDependencies:",
      "  - fix-built",
      "fix-built: 2.0.0",
    ];
    for (const end of ["\n", "\r\n"]) {
      const keys = Object.keys(names);
      const listed = Object.fromEntries(keys.map((name) => [name, "^2.0.0"]));
      const root = manifest(tempFolder(), { dependencies: { "fix-kit": "1.0.0", ...listed } });
      writeFileIn(root, "pnpm-workspace.yaml", yaml.join(end));
      install(root, kit("fix-kit", Object.fromEntries(keys.map((name) => [name, "^1.0.0"]))));
      for (const name of keys) install(root, plugin(name, "2.0.0"));

      const found = readPackageIssues(root).map((each) => [each.package, "chosen" in each.problem]);
      expect(Object.fromEntries(found)).toStrictEqual(names);
    }
  });

  it("outside the game range", () => {
    // The range of the game refuses the version: an override installed it.
    expect(problem({ spec: "^1.0.0" })).toStrictEqual(chosen());

    for (const [spec, installed, range] of [
      ["*", STACK, "^2.0.0"],
      ["^1.0.0-integration.0", STACK, "^2.0.0"],
      ["^0.1.0", "0.1.1", "^0.2.0"],
    ] as const) {
      expect(problem({ spec, installed, range }), spec).toStrictEqual(wrong(installed));
    }
  });

  it("setup refuses latest, catalog", async () => {
    let ran = 0;
    const counted = defineGwenModule({
      meta: { name: "fix-counted" },
      setup: () => void (ran += 1),
    });
    for (const spec of ["latest", "^2.0.0", "catalog:"]) {
      const config = resolveLoadedConfig({ modules: [counted] });
      const run = new GwenApp().setupModules(config, { root: game({ spec }) });
      const code = await run.then(
        () => "resolved",
        (error: unknown) => (error instanceof GwenError ? error.code : String(error)),
      );
      expect(code, spec).toBe("APP:PACKAGE_ISSUES");
    }
    expect(ran).toBe(0);
  });
});
