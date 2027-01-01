/**
 * A game that calls the functions of a built kit under `node_modules` (#2068): the public `gwen()`,
 * a real `gwen.config.ts`, a real `vite build`, and the built game run by `node` on the real core.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { gwen } from "../src/index.js";
import { built, INSTALLED, lines, openGame, removeGames } from "./definer-helpers.js";
import { kitFiles } from "./definer-kit.js";

const TIMEOUT = 120_000;
const tsc = fileURLToPath(new URL("../node_modules/typescript/bin/tsc", import.meta.url));
const CONFIG = 'import kit from "acme-kit/module";\nexport default { modules: [kit] };\n';
const KIT = { ...kitFiles(INSTALLED), "gwen.config.ts": CONFIG };

/** A scene file that `defineLevel` of the kit declares, with `rest` after its factory. */
function cave(rest = ""): string {
  return lines(
    'import { onEnter } from "@gwenjs/core/scene";',
    'import { defineLevel } from "acme-kit";',
    'export const Cave = defineLevel("Cave", () => {',
    "  onEnter(() => {",
    '    (globalThis.__entered ??= []).push("Cave");',
    "  });",
    `}${rest});`,
  );
}

const PLAY = lines(
  'import { createEngine } from "@gwenjs/core/node";',
  'import { startScenes } from "@gwenjs/core/bootstrap";',
  'import { mainScene, registerScenes } from "/@gwenjs/gwen-scenes";',
  "const engine = await createEngine({ maxEntities: 32 });",
  "try {",
  "  await startScenes(engine, registerScenes, mainScene);",
  "  console.log(JSON.stringify(globalThis.__entered ?? []));",
  "} finally {",
  "  await engine.stop();",
  "}",
);

afterEach(removeGames);

/** A production build of `entry` for `node`: the kit bundled, the framework read when it runs. */
function buildForNode(root: string, entry: string) {
  return built({
    root,
    plugins: [gwen({ root })],
    ssr: { noExternal: ["acme-kit"] },
    build: {
      ssr: entry,
      outDir: "dist",
      minify: false,
      rolldownOptions: { external: [/^@gwenjs\//] },
    },
  });
}

/** What the built `dist/play.js` prints, read as JSON, or what it dies of. */
function run(root: string): unknown {
  try {
    const out = execFileSync(process.execPath, ["dist/play.js"], {
      cwd: root,
      encoding: "utf8",
      stdio: "pipe",
    });
    return JSON.parse(out.trim().split("\n").at(-1) ?? "");
  } catch (error) {
    return String(error);
  }
}

/** What `tsc` says of `check.ts` with the types of the scenes of the game: "" when it passes. */
function typecheck(root: string): string {
  const args = ["--noEmit", "--strict", "--skipLibCheck", "--target", "es2022"];
  const modules = ["--module", "esnext", "--moduleResolution", "bundler"];
  const files = [".gwen/types/scenes.d.ts", "check.ts"];
  try {
    execFileSync(process.execPath, [tsc, ...args, ...modules, ...files], {
      cwd: root,
      encoding: "utf8",
      stdio: "pipe",
    });
    return "";
  } catch (error) {
    return typeof error === "object" && error !== null && "stdout" in error
      ? String(error.stdout)
      : String(error);
  }
}

describe("a game that calls the functions of a kit", { timeout: TIMEOUT }, () => {
  it("built kit scene typed and played", async () => {
    const root = openGame({
      ...KIT,
      "src/scenes/cave.ts": cave(),
      "src/play.ts": PLAY,
      "check.ts": lines(
        'import type { GwenSceneRegistry } from "@gwenjs/schema";',
        'export const cave: keyof GwenSceneRegistry = "Cave";',
      ),
    });

    const build = await buildForNode(root, "src/play.ts");

    expect(build.message).toBe("");
    expect(run(root)).toEqual(["Cave"]);
    expect(typecheck(root)).toBe("");
  });

  it("built kit actor named", async () => {
    const root = openGame({
      ...KIT,
      "src/actors.ts": lines(
        'import { defineEnemy } from "acme-kit";',
        "export const Slime = defineEnemy({ hp: 3 });",
      ),
      "src/play.ts": lines(
        'import { Slime } from "./actors";',
        "console.log(JSON.stringify(Slime.__actorName__));",
      ),
    });

    const build = await buildForNode(root, "src/play.ts");

    expect(build.message).toBe("");
    expect(run(root)).toBe("Slime");
  });

  it("built kit query hoisted", async () => {
    const root = openGame({
      ...KIT,
      "src/play.ts": lines(
        'import { defineSystem } from "@gwenjs/core/system";',
        'import { useNear } from "acme-kit";',
        'const Pos = { name: "pos" };',
        'export const Move = defineSystem("Move", () => {',
        "  const near = useNear([Pos]);",
        "  console.log(near);",
        "});",
      ),
    });

    const build = await buildForNode(root, "src/play.ts");

    expect(build.message).toBe("");
    const emitted = readFileSync(join(root, "dist/play.js"), "utf8");
    // At the top level of the module: the query is no longer written inside the factory.
    expect(emitted).toMatch(/^(?:const|var) _gwen_q0 = \[/m);
    expect(emitted).toContain("useNear(_gwen_q0)");
  });

  it("overlay turns the stack on", async () => {
    /** Whether the build of a game whose scene is written with `rest` keeps the scene stack. */
    const stack = async (rest: string) => {
      const root = openGame({
        ...KIT,
        "src/scenes/cave.ts": cave(rest),
        "src/main.ts": 'import "/@gwenjs/gwen-scenes";\n',
      });
      const plugins = gwen({ root });
      const { message } = await built({
        root,
        plugins: [plugins],
        build: { write: false, rolldownOptions: { input: join(root, "src/main.ts") } },
      });
      const features = plugins.find((plugin) => plugin.name === "gwen:features");
      const flags: unknown = features?.api?.flags();
      return { message, sceneStack: flags instanceof Map ? flags.get("sceneStack") : undefined };
    };

    expect(await stack(', { overlay: "modal" }')).toEqual({ message: "", sceneStack: true });
    expect(await stack("")).toEqual({ message: "", sceneStack: false });
  });
});
