/**
 * @file The loop defaults of a game: what the resolver gives for the keys a config leaves out.
 * With the internal loop a game draws at the rate of the screen and runs 60 steps a second.
 */

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { resolveGwenConfig, resolveLoadedConfig } from "../src/config.js";
import type { GwenUserConfig, ResolvedGwenConfig } from "../src/types.js";

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** Resolves `engine` written as source in a `gwen.config.ts`: values a typed config cannot hold. */
function fromFile(engine: string): Promise<ResolvedGwenConfig> {
  const dir = mkdtempSync(join(tmpdir(), "gwen-screen-rate-"));
  dirs.push(dir);
  writeFileSync(join(dir, "gwen.config.ts"), `export default { engine: ${engine} };\n`);
  return resolveGwenConfig(dir);
}

/** The three keys that set the pace of a game. */
function paceOf({ engine }: ResolvedGwenConfig) {
  const { targetFPS, physicsHz, maxCatchupSteps } = engine;
  return { targetFPS, physicsHz, maxCatchupSteps };
}

const resolved = (engine: GwenUserConfig["engine"]) =>
  paceOf(resolveLoadedConfig(engine === undefined ? {} : { engine }));

const GAME = { targetFPS: 0, physicsHz: 60, maxCatchupSteps: 4 };

describe("the loop defaults of a game", () => {
  it("unwritten keys", async () => {
    for (const engine of [undefined, {}, { loop: "internal" }, { maxEntities: 100 }] as const) {
      expect(resolved(engine), JSON.stringify(engine)).toEqual(GAME);
    }
    const unset = "{ targetFPS: undefined, physicsHz: undefined, maxCatchupSteps: undefined }";
    expect(paceOf(await fromFile(unset))).toEqual(GAME);
  });

  it("written keys win", () => {
    expect(resolved({ targetFPS: 30 })).toEqual({ ...GAME, targetFPS: 30 });
    expect(resolved({ targetFPS: 60 })).toEqual({ ...GAME, targetFPS: 60 });
    expect(resolved({ physicsHz: 0 })).toEqual({
      targetFPS: 0,
      physicsHz: 0,
      maxCatchupSteps: 2,
    });
    expect(resolved({ maxCatchupSteps: 0 })).toEqual({ ...GAME, maxCatchupSteps: 0 });
    expect(resolved({ maxCatchupSteps: 2 })).toEqual({ ...GAME, maxCatchupSteps: 2 });
    expect(resolved({ maxCatchupSteps: 6 })).toEqual({ ...GAME, maxCatchupSteps: 6 });
    // The way back to one update per picture, 60 a second.
    expect(resolved({ targetFPS: 60, physicsHz: 0 })).toEqual({
      targetFPS: 60,
      physicsHz: 0,
      maxCatchupSteps: 2,
    });
  });

  it("catch-up cap", async () => {
    const caps = [0, 15, 30, 31, 60, 120].map(
      (physicsHz) => resolved({ physicsHz }).maxCatchupSteps,
    );
    expect(caps).toEqual([2, 2, 2, 3, 4, 8]);

    // A wrong rate is one issue: the cap derived from it is never a second one.
    for (const written of ['"60"', "NaN", "-1", "Infinity"]) {
      await expect(fromFile(`{ physicsHz: ${written} }`), written).rejects.toMatchObject({
        code: "APP:CONFIG_INVALID",
        issues: [{ path: "engine.physicsHz" }],
      });
    }
  });

  it("external loop unchanged", () => {
    const external = { targetFPS: 60, physicsHz: 0, maxCatchupSteps: 2 };
    expect(resolved({ loop: "external" })).toEqual(external);
    for (const physicsHz of [60, 120]) {
      expect(resolved({ loop: "external", physicsHz })).toEqual({ ...external, physicsHz });
    }
    // The same rate with the internal loop takes the defaults of a game.
    expect(resolved({ physicsHz: 120 })).toEqual({
      targetFPS: 0,
      physicsHz: 120,
      maxCatchupSteps: 8,
    });
  });
});
