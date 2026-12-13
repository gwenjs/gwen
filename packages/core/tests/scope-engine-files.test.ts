/**
 * `ScopeEngine` is the whole engine under the kernel's name. A file may name it when it declares
 * a kernel sink type, or hands the engine to a named sink (`pushEngine`, `popEngine`,
 * `GwenScope`, `reportRejectedHook`, a dev seam), directly or through a helper that does.
 * Every other file takes a facet. The source tree is read as text.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src");

/** Files that declare the engine slot, the scope, the engine type or a dev seam. */
const KERNEL = [
  "actor/runtime/dev-seam.ts",
  "context/scope.ts",
  "engine/context.ts",
  "engine/dev-seam.ts",
  "engine/engine-local.ts",
  "engine/types/engine.ts",
  "scene/runtime/dev-seam.ts",
  "system/runtime/dev-seam.ts",
];

/** Files that hand the engine to a sink, and the call that does it. */
const HANDS: Record<string, RegExp> = {
  "actor/runtime/define-actor.ts": /new GwenScope\(/,
  "actor/runtime/pool/define-actor-pool.ts": /emitActorDisable\(/,
  "engine/engine-collaborators.ts": /engineDev\(\)\.attach\(/,
  "engine/engine-loop.ts": /pushEngine\(/,
  "engine/gwen-engine.ts": /pushEngine\(/,
  "engine/hook-dispatch.ts": /pushEngine\(/,
  "engine/plugin-registry.ts": /new GwenScope\(/,
  "engine/service-change.ts": /pushEngine\(/,
  "hmr/hot-replace-plugin.ts": /retireReaders\(/,
  "hmr/hot-replace-scene.ts": /emitHookFailure\(/,
  "hmr/layout-installs.ts": /\.engines\.add\(/,
  "hmr/readers.ts": /\.retire\(/,
  "hmr/scene-installs.ts": /\.engines\.add\(/,
  "scene/engine-plugin.ts": /pushEngine\(/,
};

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return entry.name.endsWith(".ts") ? [full] : [];
  });
}

function read(relative: string): string {
  return readFileSync(path.join(src, relative), "utf8");
}

describe("ScopeEngine in core sources", () => {
  it("is named only by the kernel files and the files that hand the engine to a sink", () => {
    const naming = sourceFiles(src)
      .filter((file) => /\bScopeEngine\b/.test(readFileSync(file, "utf8")))
      .map((file) => path.relative(src, file).split(path.sep).join("/"))
      .sort();
    expect(naming).toEqual([...KERNEL, ...Object.keys(HANDS)].sort());
  });

  it("is named by each handing file together with the sink call it hands the engine to", () => {
    const missing = Object.entries(HANDS)
      .filter(([file, call]) => !call.test(read(file)))
      .map(([file]) => file);
    expect(missing).toEqual([]);
  });
});
