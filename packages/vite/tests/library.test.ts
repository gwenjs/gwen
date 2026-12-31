/**
 * `gwenLibrary()`: a kit built by a real `vite build` in lib mode, then run by Node, installed in a
 * game, and read again by the units of `gwen()`.
 */

import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { BUILT_IN_UNITS, OPTIMIZER_UNITS } from "../src/pipeline/registry.js";
import {
  AGAIN,
  BUILT,
  buildGame,
  buildKit,
  KIT,
  removeTemps,
  writeTemp,
} from "./library-support.js";
import { runPipeline } from "./transform-pipeline/helpers.js";

/** Builds of a kit and of a game: far over the default of a unit test on a busy machine. */
const BUILDS = { timeout: 60_000 };

const GUARD_HEAD = /typeof __GWEN_DEV__ !== "undefined" \? __GWEN_DEV__ :/g;
const DEV_TEXT = "kit dev check: negative value";

afterEach(removeTemps);

/** What the units of `gwen()` make of `code`: `code` itself when they make no edit. */
async function readAgain(id: string, code: string): Promise<string> {
  const read = await runPipeline(code, { id, units: [...BUILT_IN_UNITS, ...OPTIMIZER_UNITS] });
  return read === null ? code : read.code;
}

/** Each chunk loop of the fixture `loop.ts` in a build, to the end of its callback, no indent. */
function rowLoops(code: string): string[] {
  const loops: string[] = [];
  const head = "for (const chunk of kitSpots)";
  for (let from = code.indexOf(head); from >= 0; from = code.indexOf(head, from + 1)) {
    const lines = code.slice(from, code.indexOf("});", from)).split("\n");
    loops.push(lines.map((line) => line.trim()).join("\n"));
  }
  return loops;
}

/** What a Node script that imports the built kit prints, with no define. */
function runInNode(kit: string, nodeEnv: string | undefined): string {
  const script = `
import { checkKit, Room } from "./kit.js";
console.warn = (message) => process.stdout.write(message + "\\n");
checkKit(-1);
process.stdout.write("layout " + Room.__layoutName__ + "\\n");
`;
  const root = writeTemp({
    "package.json": JSON.stringify({ type: "module" }),
    "kit.js": kit,
    "run.js": script,
  });
  const env = { ...process.env };
  delete env["NODE_ENV"];
  if (nodeEnv !== undefined) env["NODE_ENV"] = nodeEnv;
  try {
    return execFileSync(process.execPath, [join(root, "run.js")], {
      env,
      stdio: "pipe",
    }).toString();
  } catch (failed) {
    return String(failed);
  }
}

describe("a kit built with gwenLibrary()", BUILDS, () => {
  it("a kit holds names, deps and await context", async () => {
    const { code } = await buildKit();
    expect(code).toContain('defineActor("Bullet",');
    expect(code).toContain('defineSystem("Mover",');
    expect(code).toContain('name: "Card"');
    expect(code).toContain('__layoutName__: "Room"');
    expect(code).toContain("deps: [Bullet]");
    expect(code).toMatch(
      /onEnter\(async \(\) => \{\s*const \[__wait, __resume, __leave\] = (?:__)?asyncContext\(\);/,
    );
    expect(code).toContain("__resume(await __wait(() => Promise.resolve()));");
    // The array of the query is read by the module, not built at each run of the system.
    const hoisted = /^(?:const|var) (_gwen_q\d+) = \[Spot\];/m.exec(code)?.[1];
    expect(hoisted).toBeDefined();
    expect(code).toContain(`useQuery(${hoisted})`);
  });

  it("a kit runs in plain Node", async () => {
    const { code } = await buildKit();
    expect(runInNode(code, undefined)).toBe("kit dev check: negative value\nlayout Room\n");
    expect(runInNode(code, "production")).toBe("layout anonymous\n");
  });

  it("the build mode does not change the kit", async () => {
    const development = await buildKit({ mode: "development" });
    const production = await buildKit({ mode: "production" });
    expect(development.code).toBe(production.code);
    // The check of the author and the name of the layout: both still ask at run time.
    expect(production.code.match(GUARD_HEAD) ?? []).toHaveLength(2);
  });

  it("a game build drops kit dev checks", async () => {
    const { code } = await buildKit();
    const main = `
import { checkKit, Room } from "demo-kit";
Object.assign(globalThis, { game: [Room, checkKit(Number(location.hash))] });
`;
    const development = await buildGame(code, main, "development");
    expect(development).toContain(DEV_TEXT);
    expect(development).toMatch(/__layoutName__:\s*["'`]Room/);
    const production = await buildGame(code, main, "production");
    expect(production).not.toContain(DEV_TEXT);
    expect(production).not.toMatch(/__layoutName__:\s*["'`]Room/);
  });

  it("an unused kit actor leaves the bundle", async () => {
    const { code } = await buildKit();
    const main = `
import { Bullet } from "demo-kit";
Object.assign(globalThis, { game: Bullet });
`;
    const bundle = await buildGame(code, main, "production");
    expect(bundle).toMatch(/["'`]Bullet["'`]/);
    // `Gun` needs `Bullet` by its `deps`, `Room` is a layout that uses `Lamp`.
    expect(bundle).not.toMatch(/["'`](?:Gun|Lamp|Room)["'`]/);

    const { code: again } = await buildKit({ root: AGAIN });
    const other = `
import { OneMover } from "demo-kit";
Object.assign(globalThis, { game: OneMover });
`;
    // A default export and two wrapped actors, unused too.
    const rest = await buildGame(again, other, "production");
    expect(rest).not.toMatch(/["'`](?:three-|Wrapped["'`]|Cast["'`])/);
  });

  it("gwen units leave a compiled kit as is", async () => {
    for (const minify of [undefined, false]) {
      const { code } = await buildKit({
        root: AGAIN,
        ...(minify === undefined ? {} : { minify }),
      });
      // The shape that the second read is for: two names of the same kind, one renamed.
      expect(code).toContain('defineActor("OneTower",');
      expect(code).toContain('defineActor("TwoTower",');
      expect(code).toMatch(/__gwenDeps\$1\(/);
      expect(code).toContain('defineSystem("TwoMover",');
      expect(code).toContain('__layoutName__: "TwoRoom"');
      expect(code).toMatch(/_gwen_q0/);
      // The default exports and the wrapped calls, a bare `var` once bundled.
      expect(code).toContain('defineActor("three-');
      expect(code).toContain('defineActor("Wrapped",');
      expect(code).toContain('defineActor("Cast",');
      expect(code).toContain("definePrefab([])");
      expect(code).toContain("const Hall = ");
      expect(code).toContain("const Nook = ");
      await expect(readAgain(join(AGAIN, "dist/index.js"), code)).resolves.toBe(code);
    }
  });

  it("a kit file that ends on its default export builds", async () => {
    // No final newline and no `;`: the call ends where a unit appends its `deps` helper.
    const root = writeTemp({
      "src/index.ts": `import { defineActor, definePrefab, useActor } from "@gwenjs/core/actor";

const Card = definePrefab([]);
const Shot = defineActor(Card, () => ({}));
const tuning = {};

export const Tuned = defineActor(Card, () => ({ shot: useActor(Shot) }), { ...tuning });
export default defineActor(Card, () => ({}))`,
    });
    const built = await buildKit({ root }).then(
      (chunk) => chunk.code,
      (error: unknown) => String(error),
    );
    expect(built).toMatch(/__gwenKept\(defineActor\("[^"]+", Card, \(\) => \(\{\}\)\)\)/);
    expect(built).toContain("__gwenDeps(");
    expect(await readAgain(join(root, "dist/index.js"), built)).toBe(built);
  });

  it("gwen units leave older built code as is", async () => {
    const files = readdirSync(BUILT);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const id = join(BUILT, file);
      const code = readFileSync(id, "utf8");
      expect(await readAgain(id, code), file).toBe(code);
    }
  });

  it("a kit reads its chunk columns as a game build does", async () => {
    const { code } = await buildKit({ entry: "src/loop.ts" });
    const source = readFileSync(join(KIT, "src/loop.ts"), "utf8");
    const main = `${source}\nObject.assign(globalThis, { game: [Walk, Tell] });\n`;
    const game = await buildGame("export {};", main, "production", false);
    // The loop with no call, then the loop with a call.
    expect(rowLoops(code)).toHaveLength(2);
    expect(rowLoops(code)).toEqual(rowLoops(game));
  });

  it("gwen units leave a hoisted kit loop as is", async () => {
    const { code } = await buildKit({ entry: "src/loop.ts" });
    expect(code).toContain("const _gwen_c0 = chunk.get(LoopSpot);");
    expect(code).toContain("_gwen_c1 ??= chunk.get(LoopSpot)");
    expect(code).toContain("seen.push(i), _gwen_c1 = undefined;");
    await expect(readAgain(join(KIT, "dist/index.js"), code)).resolves.toBe(code);
  });

  it("a refused kit stops at the place", async () => {
    const failed: unknown = await buildKit({ entry: "src/refused.ts" }).then(
      () => undefined,
      (error: unknown) => error,
    );
    const message = failed instanceof Error ? failed.message : "built";
    expect(message).toContain("VITE:TRANSFORM_UNSUPPORTED");
    expect(message).toContain(`${join(KIT, "src/refused.ts")}:10:10`);
  });

  it("gwenLibrary does not mangle the kit", async () => {
    for (const minify of [undefined, true]) {
      const { code } = await buildKit(minify === undefined ? {} : { minify });
      expect(code).toContain("function checkKit(kitValue)");
      expect(code).toContain("const bulletHandle = useActor(Bullet);");
    }
  });
});
