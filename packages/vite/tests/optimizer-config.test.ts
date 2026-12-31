/**
 * Tests @gwenjs/vite
 * `optimizer` of `gwen.config.ts` on a real `vite build` and dev server, with `plugins: [gwen()]`.
 */

import { afterEach, describe, expect, it } from "vitest";
import {
  BOTH,
  built,
  DIRECTIVE,
  game,
  hoisted,
  release,
  SKIP,
  start,
  type Dev,
} from "./optimizer-game.js";

afterEach(release);

/** Without its comment lines: the directive itself, and the folder of each module. */
const uncommented = (code: string): string =>
  code
    .split("\n")
    .filter((line) => !line.trim().startsWith("//"))
    .join("\n");

/** The dev entry of the game, or why there is none. */
async function entryOf(dev: Dev): Promise<string> {
  const result = await dev.server?.pluginContainer.load("\0/@gwenjs/gwen-entry");
  if (typeof result === "string") return result;
  if (typeof result === "object" && result !== null) return result.code;
  return dev.error;
}

describe("optimizer in gwen.config.ts", { timeout: 120_000 }, () => {
  it("optimizer false in gwen.config.ts builds with nothing hoisted", async () => {
    const control = await built(game("{}"));
    const off = await built(game("{ optimizer: false }"));
    const directive = await built(game("{ optimizer: false }", DIRECTIVE));

    expect(control.hoisted).toEqual(BOTH);
    expect(off.hoisted).toEqual([]);
    expect(directive.hoisted).toEqual([]);
    expect(uncommented(directive.code)).toBe(uncommented(off.code));
  });

  it("dev on false hoists nothing", async () => {
    const control = await start(game("{}"), undefined, { watch: null });
    const off = await start(game("{ optimizer: false }"), undefined, { watch: null });

    expect(await hoisted(control)).toEqual(BOTH);
    expect(await hoisted(off)).toEqual([]);
  });

  it("gwen() optimizer wins whole", async () => {
    const trueOverFalse = await built(game("{ optimizer: false }"), { optimizer: true });
    const falseOverTrue = await built(game("{ optimizer: true }"), { optimizer: false });
    const logged = await built(game("{ optimizer: { debug: true } }"));
    const replaced = await built(game("{ optimizer: { debug: true } }"), { optimizer: {} });

    expect(trueOverFalse.hoisted).toEqual(BOTH);
    expect(falseOverTrue.hoisted).toEqual([]);
    expect(logged.skips).toEqual(SKIP);
    // Not merged: `{}` leaves no `debug` of the config behind.
    expect(replaced.hoisted).toEqual(BOTH);
    expect(replaced.skips).toEqual([]);
  });

  it("the entry ignores optimizer", async () => {
    const entry = async (config: string): Promise<string> =>
      entryOf(await start(game(config), undefined, { watch: null }));
    const without = await entry("{}");

    expect(without).toContain("createEngine");
    for (const config of ["{ optimizer: false }", "{ optimizer: { debug: true } }"]) {
      expect(await entry(config), config).toBe(without);
    }
  });
});
