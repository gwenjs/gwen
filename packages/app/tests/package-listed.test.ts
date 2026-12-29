import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import * as entry from "../src/resolve.js";
import { link, manifest, removeFolders, tempFolder, writeFileIn } from "./package-fixture.js";

afterEach(removeFolders);

/** A pnpm workspace whose root manifest lists `dependencies`. */
function workspace(dependencies: Record<string, string>): string {
  return writeFileIn(manifest(tempFolder(), { dependencies }), "pnpm-workspace.yaml", "");
}

/** The game `games/one` of the workspace `root`. */
function member(root: string, content: object = {}): string {
  return manifest(path.join(root, "games", "one"), content);
}

describe("readListedPackages", () => {
  it("the game lists it", () => {
    expect(entry).toHaveProperty("readListedPackages");
    const root = manifest(tempFolder(), { dependencies: { "fix-plugin": "^1.0.0" } });

    expect(entry.readListedPackages(root)).toStrictEqual(new Map([["fix-plugin", "^1.0.0"]]));
  });

  it("only the workspace root lists it", () => {
    expect(entry).toHaveProperty("readListedPackages");
    const game = member(workspace({ "fix-plugin": "~1.4.0" }));

    expect(entry.readListedPackages(game)).toStrictEqual(new Map([["fix-plugin", "~1.4.0"]]));
  });

  it("peer dependency of the game", () => {
    expect(entry).toHaveProperty("readListedPackages");
    const root = manifest(tempFolder(), { peerDependencies: { "fix-peer": ">=1" } });

    expect(entry.readListedPackages(root)).toStrictEqual(new Map([["fix-peer", ">=1"]]));
  });

  it("the nearest manifest wins", () => {
    expect(entry).toHaveProperty("readListedPackages");
    const game = member(workspace({ "fix-plugin": "^1.0.0" }), {
      dependencies: { "fix-plugin": "1.2.0" },
    });

    expect(entry.readListedPackages(game)).toStrictEqual(new Map([["fix-plugin", "1.2.0"]]));
  });

  it("no workspace reads no manifest above", () => {
    expect(entry).toHaveProperty("readListedPackages");
    const parent = manifest(tempFolder(), { dependencies: { "fix-above": "1" } });
    const game = manifest(path.join(parent, "game"), { dependencies: { "fix-own": "2" } });

    expect(entry.readListedPackages(game)).toStrictEqual(new Map([["fix-own", "2"]]));
  });

  it("root through a symbolic link", () => {
    expect(entry).toHaveProperty("readListedPackages");
    const alias = path.join(tempFolder(), "game");
    link(member(workspace({ "fix-plugin": "^1.0.0" })), alias);

    expect(entry.readListedPackages(alias)).toStrictEqual(new Map([["fix-plugin", "^1.0.0"]]));
  });

  it("no package.json gives an empty map", () => {
    expect(entry).toHaveProperty("readListedPackages");

    expect(entry.readListedPackages(tempFolder())).toStrictEqual(new Map());
    expect(entry.readListedPackages(path.join(tempFolder(), "nowhere"))).toStrictEqual(new Map());
  });
});
