import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import * as entry from "../src/resolve.js";
import {
  install,
  installBesideKit,
  kit,
  library,
  link,
  manifest,
  modules,
  plugin,
  removeFolders,
  tempFolder,
  writeFileIn,
} from "./package-fixture.js";

afterEach(removeFolders);

/** The entry a peer of `askedBy` gives for `problem`, mandatory and on `^1.0.0`. */
function issue(name: string, problem: object, askedBy = "fix-kit") {
  return { package: name, askedBy, range: "^1.0.0", optional: false, problem };
}

const MISSING = { kind: "missing" };

function listedAs(spec: string) {
  return { kind: "not-installed", listed: spec };
}

/** A game that lists `fix-kit`, installed flat, with one peer `fix-plugin`. */
function game(range = "^1.0.0", dependencies: Record<string, string> = {}): string {
  const root = manifest(tempFolder(), { dependencies: { "fix-kit": "^1.0.0", ...dependencies } });
  install(root, kit("fix-kit", { "fix-plugin": range }));
  return root;
}

describe("readPackageIssues", () => {
  it("manifests", () => {
    expect(entry).toHaveProperty("readPackageIssues");
    const root = game();
    writeFileIn(modules(root, "fix-kit"), "index.js", 'throw new Error("kit entry");');

    expect(entry.readPackageIssues(root)).toStrictEqual([issue("fix-plugin", MISSING)]);
  });

  it("unlisted", () => {
    expect(entry).toHaveProperty("readPackageIssues");
    const root = game();
    install(root, plugin("fix-plugin", "2.0.0"));

    expect(entry.readPackageIssues(root)).toStrictEqual([issue("fix-plugin", MISSING)]);

    // pnpm: the plugin is on the disk beside the kit, not at the game.
    const pnpm = manifest(tempFolder(), { dependencies: { "fix-kit": "^1.0.0" } });
    const peers = { "fix-plugin": "^1.0.0" };
    installBesideKit(pnpm, kit("fix-kit", peers), plugin("fix-plugin", "1.0.0"));
    expect(entry.readPackageIssues(pnpm)).toStrictEqual([issue("fix-plugin", MISSING)]);
  });

  it("root lists", () => {
    expect(entry).toHaveProperty("readPackageIssues");
    const peers = { "fix-dev": "^1.0.0", "fix-peer": "^1.0.0", "fix-opt": "^1.0.0" };
    const listed = {
      devDependencies: { "fix-kit": "^1.0.0", "fix-dev": "^1.0.0" },
      peerDependencies: { "fix-peer": "^1.0.0" },
      optionalDependencies: { "fix-opt": "^1.0.0" },
    };
    const fill = (workspace: string) => {
      install(workspace, kit("fix-kit", peers));
      for (const name of Object.keys(peers)) install(workspace, plugin(name, "1.0.0"));
      return manifest(path.join(workspace, "games", "one"), { name: "one" });
    };

    const pnpm = writeFileIn(manifest(tempFolder(), listed), "pnpm-workspace.yaml", "");
    expect(entry.readPackageIssues(fill(pnpm))).toStrictEqual([]);
    const npm = manifest(tempFolder(), { workspaces: ["games/*"], ...listed });
    expect(entry.readPackageIssues(fill(npm))).toStrictEqual([]);

    // A game folder with no package.json.
    const bare = path.join(pnpm, "games", "bare");
    expect(entry.readPackageIssues(bare)).toStrictEqual([]);
    manifest(pnpm, { dependencies: { "fix-kit": "^1.0.0" } });
    expect(entry.readPackageIssues(bare)).toStrictEqual(
      Object.keys(peers).map((name) => issue(name, MISSING)),
    );
  });

  it("nobody lists", () => {
    expect(entry).toHaveProperty("readPackageIssues");
    const expected = [issue("fix-plugin", MISSING)];
    const fill = (folder: string) => {
      install(folder, kit("fix-kit", { "fix-plugin": "^1.0.0" }));
      install(folder, plugin("fix-plugin", "1.0.0"));
    };
    const listsKit = { dependencies: { "fix-kit": "^1.0.0" } };
    const listsBoth = { dependencies: { "fix-kit": "^1.0.0", "fix-plugin": "^1.0.0" } };

    const workspace = writeFileIn(manifest(tempFolder(), listsKit), "pnpm-workspace.yaml", "");
    fill(workspace);
    const member = manifest(path.join(workspace, "games", "one"), {});
    expect(entry.readPackageIssues(member)).toStrictEqual(expected);

    // A game that is a workspace root ignores the outer one.
    const outer = writeFileIn(manifest(tempFolder(), listsBoth), "pnpm-workspace.yaml", "");
    const inner = manifest(path.join(outer, "inner"), { workspaces: [], ...listsKit });
    fill(inner);
    expect(entry.readPackageIssues(inner)).toStrictEqual(expected);

    // No workspace above: a parent package.json does not count.
    const parent = manifest(tempFolder(), listsBoth);
    const alone = manifest(path.join(parent, "game"), listsKit);
    fill(alone);
    expect(entry.readPackageIssues(alone)).toStrictEqual(expected);
  });

  it("copies", () => {
    expect(entry).toHaveProperty("readPackageIssues");
    // A linked kit with its own node_modules.
    const base = tempFolder();
    const root = manifest(path.join(base, "game"), {
      dependencies: { "fix-kit": "link:../kit", "fix-plugin": "^2.0.0" },
    });
    const source = manifest(path.join(base, "kit"), kit("fix-kit", { "fix-plugin": "^1.0.0" }));
    install(source, plugin("fix-plugin", "1.5.0"));
    install(root, plugin("fix-plugin", "2.0.0"));
    link(source, modules(root, "fix-kit"));

    expect(entry.readPackageIssues(root)).toStrictEqual([
      issue("fix-plugin", {
        kind: "copies",
        copies: [
          { version: "2.0.0", dir: modules(root, "fix-plugin") },
          { version: "1.5.0", dir: modules(source, "fix-plugin") },
        ],
      }),
    ]);

    // A pnpm layout: the game and the kit reach one real folder.
    const pnpm = manifest(tempFolder(), {
      dependencies: { "fix-kit": "^1.0.0", "fix-plugin": "^1.0.0" },
    });
    const store = path.join(pnpm, "node_modules", ".pnpm");
    const kitStore = path.join(store, "fix-kit@1.0.0");
    const pluginStore = path.join(store, "fix-plugin@1.0.0");
    install(kitStore, kit("fix-kit", { "fix-plugin": "^1.0.0" }));
    install(pluginStore, plugin("fix-plugin", "1.0.0"));
    link(modules(pluginStore, "fix-plugin"), modules(kitStore, "fix-plugin"));
    link(modules(pluginStore, "fix-plugin"), modules(pnpm, "fix-plugin"));
    link(modules(kitStore, "fix-kit"), modules(pnpm, "fix-kit"));

    expect(entry.readPackageIssues(pnpm)).toStrictEqual([]);
  });

  it("not installed", () => {
    expect(entry).toHaveProperty("readPackageIssues");
    const workspace = writeFileIn(
      manifest(tempFolder(), {
        dependencies: { "fix-plugin": "^1.0.0", "fix-other": "~1.4.0" },
      }),
      "pnpm-workspace.yaml",
      "",
    );
    const root = manifest(path.join(workspace, "game"), {
      dependencies: { "fix-kit": "^1.0.0", "fix-plugin": "1.2.0" },
    });
    install(root, kit("fix-kit", { "fix-plugin": "^1.0.0", "fix-other": "^1.0.0" }));

    expect(entry.readPackageIssues(root)).toStrictEqual([
      issue("fix-plugin", listedAs("1.2.0")),
      issue("fix-other", listedAs("~1.4.0")),
    ]);

    install(root, plugin("fix-plugin", "1.2.0"));
    install(root, plugin("fix-other", "1.4.0"));
    expect(entry.readPackageIssues(root)).toStrictEqual([]);

    // Listed, and found by the kit only: pnpm put it beside the kit.
    const pnpm = manifest(tempFolder(), {
      dependencies: { "fix-kit": "^1.0.0", "fix-plugin": "1.2.0" },
    });
    const peers = { "fix-plugin": "^1.0.0" };
    installBesideKit(pnpm, kit("fix-kit", peers), plugin("fix-plugin", "1.2.0"));
    expect(entry.readPackageIssues(pnpm)).toStrictEqual([issue("fix-plugin", listedAs("1.2.0"))]);
  });

  it("which kits", () => {
    expect(entry).toHaveProperty("readPackageIssues");
    const root = manifest(tempFolder(), {
      dependencies: { "fix-kit": "1", "fix-second": "1", "fix-lib": "1" },
    });
    const peers = { "fix-plugin": "^1.0.0" };
    install(root, kit("fix-kit", peers));
    install(root, kit("fix-second", peers));
    install(root, kit("fix-unlisted", peers));
    install(root, { ...kit("fix-lib", peers), gwen: { type: "plugin" } });

    expect(entry.readPackageIssues(root)).toStrictEqual([
      issue("fix-plugin", MISSING),
      issue("fix-plugin", MISSING, "fix-second"),
    ]);
    expect(entry.readPackageIssues(root, [])).toStrictEqual([]);
    expect(entry.readPackageIssues(root, ["fix-unlisted"])).toStrictEqual([
      issue("fix-plugin", MISSING, "fix-unlisted"),
    ]);
  });

  it("range", () => {
    expect(entry).toHaveProperty("readPackageIssues");
    const root = game("^1.2.0", { "fix-plugin": "*" });
    const read = (version: string) => {
      install(root, plugin("fix-plugin", version));
      return entry.readPackageIssues(root);
    };
    const out = (installed: string) => [
      { ...issue("fix-plugin", { kind: "range", installed }), range: "^1.2.0" },
    ];

    expect(read("1.2.0")).toStrictEqual([]);
    expect(read("1.1.9")).toStrictEqual(out("1.1.9"));
    expect(read("2.0.0")).toStrictEqual(out("2.0.0"));

    install(root, kit("fix-kit", { "fix-plugin": "workspace:^" }));
    expect(read("9.9.9")).toStrictEqual([]);
  });

  it("prereleases", () => {
    expect(entry).toHaveProperty("readPackageIssues");
    const root = game("^1.0.0-alpha.0", { "fix-plugin": "*" });
    const read = (version: string) => {
      install(root, plugin("fix-plugin", version));
      return entry.readPackageIssues(root);
    };

    expect(read("1.0.0-integration.20261228132642.ge28331a")).toStrictEqual([]);
    expect(read("1.1.0-beta.0")).toStrictEqual([]);
  });

  it("non-plugin", () => {
    expect(entry).toHaveProperty("readPackageIssues");
    const base = tempFolder();
    const root = path.join(base, "game");
    const source = path.join(base, "kit");
    manifest(
      source,
      kit("fix-kit", {
        // Found by the kit.
        "@gwenjs/kit": "^1.0.0",
        "fix-shared": "^1.0.0",
        // Not found by the kit.
        "@gwenjs/schema": "^1.0.0",
        "@gwenjs/core": "^1.0.0",
        "fix-game-only": "^1.0.0",
        "fix-game-listed": "^1.0.0",
        "fix-nowhere": "^1.0.0",
        "fix-nowhere-listed": "^1.0.0",
      }),
    );
    install(source, plugin("@gwenjs/kit", "1.0.0"));
    install(source, library("fix-shared", "9.0.0"));
    manifest(root, {
      dependencies: {
        "fix-kit": "link:../kit",
        "@gwenjs/core": "^1.0.0",
        "fix-game-listed": "2",
        "fix-nowhere-listed": "3",
      },
    });
    install(root, plugin("@gwenjs/core", "1.0.0"));
    install(root, library("@gwenjs/schema", "1.0.0"));
    install(root, library("fix-game-only", "1.0.0"));
    install(root, library("fix-game-listed", "1.0.0"));
    link(source, modules(root, "fix-kit"));

    expect(entry.readPackageIssues(root)).toStrictEqual([
      issue("@gwenjs/schema", MISSING),
      issue("@gwenjs/core", listedAs("^1.0.0")),
      issue("fix-game-only", MISSING),
      issue("fix-game-listed", listedAs("2")),
      issue("fix-nowhere", MISSING),
      issue("fix-nowhere-listed", listedAs("3")),
    ]);
  });

  it("optional", () => {
    expect(entry).toHaveProperty("readPackageIssues");
    const root = game();
    install(
      root,
      kit(
        "fix-kit",
        { "fix-plugin": "^1.0.0" },
        { peerDependenciesMeta: { "fix-plugin": { optional: true } } },
      ),
    );

    expect(entry.readPackageIssues(root)).toStrictEqual([
      { ...issue("fix-plugin", MISSING), optional: true },
    ]);
  });

  it("never throws", () => {
    expect(entry).toHaveProperty("readPackageIssues");
    const missing = [issue("fix-plugin", MISSING)];
    const notJsonObjects = ["{", "null", "[]"];

    expect(entry.readPackageIssues(game(), ["fix-unknown"])).toStrictEqual([]);
    expect(entry.readPackageIssues(path.join(tempFolder(), "nowhere"))).toStrictEqual([]);

    for (const text of notJsonObjects) {
      const brokenKit = game();
      manifest(modules(brokenKit, "fix-kit"), text);
      expect(entry.readPackageIssues(brokenKit, ["fix-kit"])).toStrictEqual([]);

      const unlisted = game();
      manifest(modules(unlisted, "fix-plugin"), text);
      expect(entry.readPackageIssues(unlisted)).toStrictEqual(missing);

      const listed = game("^1.0.0", { "fix-plugin": "1" });
      manifest(modules(listed, "fix-plugin"), text);
      expect(entry.readPackageIssues(listed)).toStrictEqual([issue("fix-plugin", listedAs("1"))]);

      const brokenGame = game();
      manifest(brokenGame, text);
      expect(entry.readPackageIssues(brokenGame)).toStrictEqual([]);
      expect(entry.readPackageIssues(brokenGame, ["fix-kit"])).toStrictEqual(missing);

      const workspace = writeFileIn(manifest(tempFolder(), text), "pnpm-workspace.yaml", "");
      install(workspace, kit("fix-kit", { "fix-plugin": "^1.0.0" }));
      const member = path.join(workspace, "game");
      expect(entry.readPackageIssues(member)).toStrictEqual([]);
      expect(entry.readPackageIssues(member, ["fix-kit"])).toStrictEqual(missing);
    }

    for (const field of [null, []]) {
      const root = manifest(tempFolder(), {
        dependencies: field,
        devDependencies: { "fix-kit": "1", "fix-empty": "1" },
      });
      install(root, kit("fix-kit", { "fix-plugin": "^1.0.0" }, { peerDependenciesMeta: field }));
      install(root, { ...kit("fix-empty", {}), peerDependencies: field });
      expect(entry.readPackageIssues(root)).toStrictEqual(missing);
    }

    const bare = tempFolder();
    install(bare, kit("fix-kit", { "fix-plugin": "^1.0.0" }));
    expect(entry.readPackageIssues(bare)).toStrictEqual([]);
    expect(entry.readPackageIssues(bare, ["fix-kit"])).toStrictEqual(missing);
  });
});
