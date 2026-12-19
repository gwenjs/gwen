/**
 * @file The old scene install path is gone: no source names it and `@gwenjs/core/bootstrap`
 * no longer exports its entry point. A scene swaps through the scene runtime only.
 */

import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import * as bootstrap from "../../src/bootstrap.js";

/** Built from two literals, so no file of the repo names it. */
const BRIDGE_PLUGIN = `${"Scene"}${"EnginePlugin"}`;
const HANDLE_REGISTRAR = `${"register"}${"SceneHandles"}`;
const OLD_PATH = new RegExp(`\\b(${HANDLE_REGISTRAR}|scene-installs|scene-handles)\\b`);
const DEAD_HELPERS =
  /\b(linkSceneHeir|sceneHeirOwned|recordSceneOwned|devNoteScenePresence|sceneIsEntered)\b/;

function here(relative: string): string {
  return fileURLToPath(new URL(relative, import.meta.url));
}

/** Every `.ts` file under `dir`, as a path. */
function sourcesOf(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...sourcesOf(path));
    else if (entry.name.endsWith(".ts")) found.push(path);
  }
  return found;
}

describe("the old scene install path", () => {
  it("no source of core or vite names the old scene install path", () => {
    const named = [here("../../src"), here("../../../vite/src")]
      .flatMap(sourcesOf)
      .filter((path) => OLD_PATH.test(readFileSync(path, "utf8")))
      .map((path) => relative(here("../../../"), path));

    expect(named).toEqual([]);
  });

  it("no source of core keeps a helper only the old swap called", () => {
    const named = sourcesOf(here("../../src"))
      .filter((path) => DEAD_HELPERS.test(readFileSync(path, "utf8")))
      .map((path) => relative(here("../../../"), path));

    expect(named).toEqual([]);
  });

  it("bootstrap exports no scene bridge plugin and no scene handle registrar", () => {
    expect({
      registrar: HANDLE_REGISTRAR in bootstrap,
      bridgePlugin: BRIDGE_PLUGIN in bootstrap,
    }).toEqual({ registrar: false, bridgePlugin: false });
  });
});
