/**
 * @file The real manifests of the two tools of the framework, installed in a game: neither is a
 * genre kit, so their absent peers are not asked of the game.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { readPackageIssues } from "../src/resolve.js";
import { manifest, modules, removeFolders, tempFolder, writeFileIn } from "./package-fixture.js";

afterEach(removeFolders);

const TOOLS = [
  ["@gwenjs/kit", new URL("../../kit/package.json", import.meta.url)],
  ["@gwenjs/plugin-conformance", new URL("../../plugin-conformance/package.json", import.meta.url)],
] as const;

describe("gwen.type of the tools", () => {
  it("the tools of the framework are no genre kit of a game", () => {
    const root = manifest(tempFolder(), {
      name: "fix-game",
      dependencies: { "@gwenjs/kit": "1.0.0", "@gwenjs/plugin-conformance": "1.0.0" },
    });
    // A copy, not a link: a link would find the peers of the workspace.
    for (const [name, url] of TOOLS) {
      const text = readFileSync(fileURLToPath(url), "utf8");
      writeFileIn(modules(root, name), "package.json", text);
    }

    expect(readPackageIssues(root)).toStrictEqual([]);
  });
});
