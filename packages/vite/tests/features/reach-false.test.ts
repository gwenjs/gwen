// gwen:features reach — `features.<name>: false` with a use in an installed package.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildGame, PRELOAD, project, READER, TIMEOUT } from "./reach-helpers.js";
import type { Project } from "./reach-helpers.js";

let game: Project;
beforeEach(() => {
  game = project();
  // Line 2 is a use nobody calls, line 3 the one `hold` holds.
  game.pkg("kit", {
    "index.js": `${PRELOAD}export function lost() { onPreload(() => {}); }\nexport function hold() { onPreload(() => {}); }\nexport const a = 1;\n`,
  });
  // Line 1 is a doubt nobody calls, line 2 the one `load` holds.
  game.pkg("world", {
    "index.js": `export { load } from "./level.js";\nexport const other = 1;\n`,
    "level.js": `function unused(pool, place) { pool.spawn(place); }\nexport function load(pool, place) { pool.spawn(place); }\n`,
  });
  game.write("reader.js", READER);
});
afterEach(() => {
  game.remove();
});

const FEATURES = { scenePreload: false, actorPlace3d: false };

/** A game that imports `name` from `from`. `waits`: with a module that waits for the scan. */
async function build(name: string, from: string, waits: boolean) {
  game.write(
    "main.js",
    `${waits ? `import "./reader.js";\n` : ""}import { ${name} } from "${from}";\nglobalThis.x = ${name};\n`,
  );
  return buildGame(game, { features: FEATURES });
}

describe("gwen:features reach — false features", { timeout: TIMEOUT }, () => {
  it("false is accepted when unreached", async () => {
    const read = async (name: string, from: string, waits: boolean): Promise<unknown> => {
      const built = await build(name, from, waits);
      return [built.errors.map((error) => error.code), built.flag("scenePreload"), built.warnings];
    };
    expect({
      waiting: await read("a", "kit", true),
      none: await read("a", "kit", false),
      doubt: await read("other", "world", true),
    }).toEqual({
      waiting: [[], false, []],
      none: [[], false, []],
      doubt: [[], false, []],
    });
  });

  it("false is refused at the reached use", async () => {
    const refused = {
      code: "VITE:FEATURE_OFF",
      message: expect.stringContaining("node_modules/kit/index.js:3 uses `onPreload()`"),
    };
    const waiting = await build("hold", "kit", true);
    const none = await build("hold", "kit", false);
    // A doubt does not fail: it warns, at the line of the doubt the game reaches.
    const doubt = await build("load", "world", true);
    expect({
      waiting: waiting.errors,
      none: none.errors,
      doubt: [doubt.errors, doubt.warnings],
    }).toEqual({
      waiting: [refused],
      none: [refused],
      doubt: [[], [expect.stringContaining("node_modules/world/level.js:2: ")]],
    });
  });
});
