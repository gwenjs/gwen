/**
 * @file The scene bridge plugin and the scene dev seam are deleted. No tracked file names the
 * bridge plugin or the scene handle registrar. The names are built from split literals, so this
 * file does not name them either.
 */

import { existsSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));
const coreSrc = join(repoRoot, "packages/core/src");

const OLD_PLUGIN = `${"Scene"}${"EnginePlugin"}`;
const OLD_REGISTRAR = `${"register"}${"SceneHandles"}`;
const OLD_NAMES = new RegExp(`${OLD_PLUGIN}|${OLD_REGISTRAR}`);
const OLD_FLAGS = new RegExp(`${"pause"}${"Underlying"}|${"overlay"}\\?: boolean`);
const BINARY = /\.(png|jpe?g|gif|webp|ico|woff2?|ttf|wasm|zip|gz|mp3|ogg|wav|mp4|webm)$/i;

/** Tracked files under `roots`, listed by git with every `GIT_*` variable scrubbed. */
function trackedFiles(roots: readonly string[]): string[] {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")),
  );
  const listed = execFileSync("git", ["ls-files", "-z", "--", ...roots], {
    cwd: repoRoot,
    env,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return listed.split("\0").filter((file) => file !== "" && !BINARY.test(file));
}

describe("scene bridge deleted", () => {
  it("the scene bridge plugin and the scene dev seam are gone and the other dev seams and the tween plugin stay", () => {
    const present = (file: string): boolean => existsSync(join(coreSrc, file));
    expect({
      sceneBridge: present("scene/engine-plugin.ts"),
      sceneDevSeam: present("scene/runtime/dev-seam.ts"),
      actorDevSeam: present("actor/runtime/dev-seam.ts"),
      engineDevSeam: present("engine/dev-seam.ts"),
      systemDevSeam: present("system/runtime/dev-seam.ts"),
      tweenPlugin: present("tween/engine-plugin.ts"),
    }).toEqual({
      sceneBridge: false,
      sceneDevSeam: false,
      actorDevSeam: true,
      engineDevSeam: true,
      systemDevSeam: true,
      tweenPlugin: true,
    });
  });

  it("no tracked file names the old bridge plugin or the scene handle registrar", () => {
    const named = trackedFiles(["packages", "examples", "scripts", "architecture", "docs"]).filter(
      (file) => OLD_NAMES.test(readFileSync(join(repoRoot, file), "utf8")),
    );
    const flags = trackedFiles(["packages/core/src"]).filter((file) =>
      OLD_FLAGS.test(readFileSync(join(repoRoot, file), "utf8")),
    );
    expect({ named, flags }).toEqual({ named: [], flags: [] });
  });
});
