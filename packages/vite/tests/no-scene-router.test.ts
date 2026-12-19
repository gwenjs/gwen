/** The scene router is gone from `@gwenjs/vite`: no source name, no table row, no page row. */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repo = fileURLToPath(new URL("../../..", import.meta.url));
const SRC = path.join(repo, "packages/vite/src");
const ROUTER_NAME = /defineSceneRouter|scene-router|sceneRouter|HMR_ROUTER_CHANGED|router-changed/;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    return entry.isDirectory() ? sourceFiles(file) : [file];
  });
}

function textOf(file: string): string {
  return readFileSync(path.join(repo, file), "utf8");
}

describe("the scene router is gone from the vite package", () => {
  it("the vite sources hold no scene router name", () => {
    const hits = sourceFiles(SRC)
      .filter((file) => ROUTER_NAME.test(readFileSync(file, "utf8")))
      .map((file) => path.relative(repo, file));
    expect(hits).toEqual([]);
  });

  it("the error table, both error pages and both vite pages hold no HMR_ROUTER_CHANGED row", () => {
    const hits = [
      "packages/vite/errors.table.json",
      "docs/api/errors.md",
      "docs/fr/api/errors.md",
      "docs/api/vite.md",
      "docs/fr/api/vite.md",
    ].filter((file) => /HMR_ROUTER_CHANGED|vite-hmr-router-changed/.test(textOf(file)));
    expect(hits).toEqual([]);
  });
});
