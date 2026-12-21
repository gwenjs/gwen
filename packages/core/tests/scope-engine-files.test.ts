/**
 * `ScopeEngine` is the whole engine under the kernel's name. A file may name it when it declares
 * a kernel sink type, or hands the engine to a named sink (`pushEngine`, `popEngine`,
 * `GwenScope`, `reportRejectedHook`, a dev seam), directly or through a helper that does.
 * Every other file takes a facet. The source tree is read as text.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src");
const repoRoot = path.resolve(src, "../../..");
const POOL = "actor/runtime/pool/define-actor-pool.ts";
const RELEASE_CALLBACKS = "actor/runtime/pool/release-callbacks.ts";
const POOL_CEILING = 400;
const DEFINE_ACTOR = "actor/runtime/define-actor.ts";
const DEFINE_ACTOR_CEILING = 170;

/** Files that declare the engine slot, the scope, the engine type or a dev seam. */
const KERNEL = [
  "actor/runtime/dev-seam.ts",
  "context/scope.ts",
  "engine/context.ts",
  "engine/dev-seam.ts",
  "engine/engine-local.ts",
  "engine/types/engine.ts",
  "system/runtime/dev-seam.ts",
];

/** Files that hand the engine to a sink, and the call that does it. */
const HANDS: Record<string, RegExp> = {
  "actor/runtime/actor-hot.ts": /new GwenScope\(/,
  "actor/runtime/actor-spawn.ts": /new GwenScope\(/,
  "actor/runtime/actor-teardown.ts": /pushEngine\(/,
  "actor/runtime/define-actor.ts": /createActorSpawn\(/,
  "actor/runtime/pool/define-actor-pool.ts": /emitActorEnable\(/,
  "actor/runtime/pool/pool-engines.ts": /pushEngine\(/,
  "actor/runtime/pool/release-callbacks.ts": /emitActorDisable\(/,
  "engine/engine-collaborators.ts": /engineDev\(\)\.attach\(/,
  "engine/engine-loop.ts": /pushEngine\(/,
  "engine/gwen-engine.ts": /pushEngine\(/,
  "engine/hook-dispatch.ts": /pushEngine\(/,
  "engine/plugin-registry.ts": /new GwenScope\(/,
  "engine/service-change.ts": /pushEngine\(/,
  "hmr/hot-replace-plugin.ts": /retireReaders\(/,
  "hmr/layout-installs.ts": /\.engines\.add\(/,
  "hmr/readers.ts": /\.retire\(/,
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

/** The source text, or an empty string when the file is missing, so a missing file fails an `expect`. */
function readOrEmpty(relative: string): string {
  const full = path.join(src, relative);
  return existsSync(full) ? readFileSync(full, "utf8") : "";
}

async function loadCodeLines(): Promise<(text: string, rust: boolean) => number> {
  const url = pathToFileURL(path.join(repoRoot, "scripts/arch-size.mjs")).href;
  const mod: unknown = await import(url);
  if (typeof mod !== "object" || mod === null || !("codeLines" in mod)) {
    throw new Error("scripts/arch-size.mjs: no codeLines");
  }
  const fn = mod.codeLines;
  if (typeof fn !== "function") throw new Error("scripts/arch-size.mjs: no codeLines");
  return (text, rust) => {
    const count: unknown = fn(text, rust);
    if (typeof count !== "number") throw new Error("scripts/arch-size.mjs: codeLines is no number");
    return count;
  };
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
      .filter(([file, call]) => !call.test(readOrEmpty(file)))
      .map(([file]) => file);
    expect(missing).toEqual([]);
  });

  it("declares the release callbacks once in their own file and not in the pool", () => {
    const callbacks = readOrEmpty(RELEASE_CALLBACKS);
    const pool = readOrEmpty(POOL);
    const declared = (text: string): number =>
      (text.match(/\bfunction createReleaseCallbacks\b/g) ?? []).length;
    const exported = (text: string): boolean => /\bexport interface ReleaseFailure\b/.test(text);

    expect({
      callbacksDeclare: declared(callbacks),
      callbacksExport: exported(callbacks),
      poolDeclares: declared(pool),
      poolDeclaresFailure: /\binterface ReleaseFailure\b/.test(pool),
    }).toEqual({
      callbacksDeclare: 1,
      callbacksExport: true,
      poolDeclares: 0,
      poolDeclaresFailure: false,
    });
  });

  it("moves the disable hook call to the release callbacks file and keeps the enable call in the pool", () => {
    const callbacks = readOrEmpty(RELEASE_CALLBACKS);
    const pool = readOrEmpty(POOL);

    expect({
      callbacksNameScopeEngine: /\bScopeEngine\b/.test(callbacks),
      callbacksCallDisable: /emitActorDisable\(/.test(callbacks),
      poolCallsDisable: /emitActorDisable\(/.test(pool),
      poolCallsEnable: /emitActorEnable\(/.test(pool),
    }).toEqual({
      callbacksNameScopeEngine: true,
      callbacksCallDisable: true,
      poolCallsDisable: false,
      poolCallsEnable: true,
    });
  });

  it("keeps the pool file at 400 code lines or fewer", async () => {
    const codeLines = await loadCodeLines();

    expect(codeLines(read(POOL), false)).toBeLessThanOrEqual(POOL_CEILING);
  });

  it("names actor-teardown.ts with its pushEngine call", () => {
    const source = (() => {
      try {
        return read("actor/runtime/actor-teardown.ts");
      } catch {
        return "";
      }
    })();
    expect(source).toMatch(/\bScopeEngine\b[\s\S]*pushEngine\(/);
  });

  it("names actor-spawn.ts with its new GwenScope call", () => {
    const source = (() => {
      try {
        return read("actor/runtime/actor-spawn.ts");
      } catch {
        return "";
      }
    })();
    expect(source).toMatch(/\bScopeEngine\b[\s\S]*new GwenScope\(/);
  });

  it("names actor-hot.ts with its new GwenScope call", () => {
    expect(readOrEmpty("actor/runtime/actor-hot.ts")).toMatch(
      /\bScopeEngine\b[\s\S]*new GwenScope\(/,
    );
  });

  it("define-actor.ts no longer builds a GwenScope", () => {
    const source = readOrEmpty(DEFINE_ACTOR);
    expect({
      buildsScope: /new GwenScope\(/.test(source),
      callsSpawn: /createActorSpawn\(/.test(source),
    }).toEqual({ buildsScope: false, callsSpawn: true });
  });

  it("keeps define-actor.ts at 170 code lines or fewer", async () => {
    const codeLines = await loadCodeLines();

    expect(codeLines(read(DEFINE_ACTOR), false)).toBeLessThanOrEqual(DEFINE_ACTOR_CEILING);
  });
});
