import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { afterEach, describe, expect, it } from "vitest";
import * as entry from "../src/resolve.js";
import { link, manifest, removeFolders, tempFolder, writeFileIn } from "./package-fixture.js";

afterEach(removeFolders);

/** Globs that do not list the game `games/one`. */
const OTHER_GLOB = "packages/*";

/** A root of a workspace to be, below a folder that holds a `package.json`. */
function belowAManifest(content: object): string {
  return manifest(path.join(manifest(tempFolder(), {}), "repo"), content);
}

/** The game `games/one` of `root`, with a `package.json` in `games` too. */
function member(root: string): string {
  manifest(path.join(root, "games"), {});
  return manifest(path.join(root, "games", "one"), {});
}

function pnpmRoot(): string {
  const root = belowAManifest({});
  return writeFileIn(root, "pnpm-workspace.yaml", `packages:\n  - "${OTHER_GLOB}"\n`);
}

/** The JSDoc of the function `name` of `src/<file>`, on one line. */
function docOf(file: string, name: string): string {
  const where = fileURLToPath(new URL(`../src/${file}`, import.meta.url));
  const source = ts.createSourceFile(
    where,
    readFileSync(where, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  const declaration = source.statements.find(
    (node) => ts.isFunctionDeclaration(node) && node.name?.text === name,
  );
  const docs = declaration ? ts.getJSDocCommentsAndTags(declaration).filter(ts.isJSDoc) : [];
  return docs
    .map((doc) => ts.getTextOfJSDocComment(doc.comment) ?? "")
    .join(" ")
    .replace(/\s+/g, " ");
}

describe("gameFolders", () => {
  it("the public entry has gameFolders", () => {
    expect(entry).toHaveProperty("gameFolders", expect.any(Function));
  });

  it("a pnpm workspace gives the folders up to its root", () => {
    expect(entry).toHaveProperty("gameFolders");
    const root = pnpmRoot();
    const game = member(root);

    expect(entry.gameFolders(game)).toStrictEqual([game, path.join(root, "games"), root]);
  });

  it("a package.json with workspaces gives the folders up to its root", () => {
    expect(entry).toHaveProperty("gameFolders");
    const root = belowAManifest({ workspaces: [OTHER_GLOB] });
    const game = member(root);

    expect(entry.gameFolders(game)).toStrictEqual([game, path.join(root, "games"), root]);
  });

  it("no workspace gives the folder of the game only", () => {
    expect(entry).toHaveProperty("gameFolders");
    const game = manifest(path.join(manifest(tempFolder(), {}), "game"), {});

    expect(entry.gameFolders(game)).toStrictEqual([game]);
  });

  it("the JSDoc of gameFolders says what it answers", () => {
    const doc = docOf("package-issues.ts", "gameFolders");

    expect(doc).toContain(
      "The game first, then each folder above up to the root of its workspace, nearest first",
    );
    expect(doc).toContain("nothing above it");
    expect(doc).toContain("With no workspace, the folder of the game only");
    expect(doc).toContain("A symbolic link is followed");
    expect(doc).toContain("does not check that the workspace lists the game");
  });

  it("a link to the game gives the real folders", () => {
    expect(entry).toHaveProperty("gameFolders");
    const root = pnpmRoot();
    const game = member(root);
    const alias = path.join(tempFolder(), "game");
    link(game, alias);

    expect(entry.gameFolders(alias)).toStrictEqual([game, path.join(root, "games"), root]);
  });

  it("snapshot and README list gameFolders", () => {
    const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
    const snapshot: unknown = JSON.parse(read("public-api.snap.json"));
    const [prose, ...regions] = read("README.md").split("<!-- readme-exports:start ");

    expect(snapshot).toHaveProperty(
      ["./resolve", "values"],
      expect.arrayContaining(["gameFolders"]),
    );
    expect(regions.find((region) => region.startsWith("./resolve "))).toContain("`gameFolders`");
    expect(prose?.split("`gameFolders(root)`")).toHaveLength(2);
  });
});
