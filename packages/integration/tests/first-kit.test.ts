/**
 * @file The kit of the page "Writing a kit": the real conformance check, the real modules it brings,
 * and a real strict `pnpm install` of its tarball in a game outside of the workspace.
 * Needs `pnpm build:ts`.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { GwenApp, resolveGwenConfig } from "@gwenjs/app/resolve";
import { afterEach, describe, expect, it } from "vitest";

import {
  builtKit,
  FIXTURE,
  folder,
  hasFixture,
  linkedGame,
  manifestOf,
  MODULES,
  pack,
  packFramework,
  removeFolders,
  run,
  section,
  strictGame,
  write,
  writeRenderer,
} from "./first-kit-setup.ts";

const CLI = path.join(MODULES, "@gwenjs/plugin-conformance/dist/cli.js");
const PHYSICS = "@gwenjs/physics2d";
afterEach(removeFolders);

/** The modules a game installs, in order, and the plugins the kit and its plugin declare. */
async function installed(root: string) {
  const app = new GwenApp();
  await app.setupModules(await resolveGwenConfig(root), { root });
  return {
    modules: app.modules.map((module) => module.name),
    // The framework declares its own beside them when a module implements `visual`.
    plugins: app.pluginDeclarations
      .map((declaration) => declaration.src)
      .filter((src) => src === PHYSICS || src === "coins-kit"),
  };
}

describe("the first kit", { timeout: 240_000 }, () => {
  it("the first kit passes the kit profile", () => {
    expect(existsSync(CLI), "the conformance command").toBe(true);
    expect(hasFixture("kit/package.json"), "the kit of the fixture").toBe(true);
    const kit = builtKit();

    const checked = spawnSync(process.execPath, [CLI, "check", "--profile", "kit"], {
      cwd: kit,
      encoding: "utf8",
    });

    expect({ status: checked.status, report: checked.stdout }, checked.stderr).toEqual({
      status: 0,
      report: expect.stringMatching(/^CONFORMANCE: 0 findings \(\d+ checks\)\n$/),
    });
  });

  it("the first kit brings physics2d and one optional slot", async () => {
    expect(hasFixture("kit/package.json"), "the kit of the fixture").toBe(true);
    const kit = builtKit();
    const manifest = manifestOf(kit);
    const built = (file: string): string => readFileSync(path.join(kit, "dist", file), "utf8");

    expect(manifest.gwen).toEqual({ type: "kit", hookNamespace: "coins" });
    expect(Object.keys(section(manifest, "peerDependencies"))).toContain(PHYSICS);
    expect(Object.keys(section(manifest, "peerDependenciesMeta"))).not.toContain(PHYSICS);
    // The rules are in "." and need no renderer. The ready actor has its own entry, and draws.
    expect(built("index.js")).toContain(`"${PHYSICS}"`);
    expect(built("index.js")).not.toContain("#gwen/visual");
    expect(built("coin.js")).toContain('"#gwen/visual"');

    expect(await installed(linkedGame(kit, true))).toEqual({
      modules: [PHYSICS, "@gwenjs/renderer-html", "coins-kit"],
      plugins: [PHYSICS, "coins-kit"],
    });
    // The slot turned off, in a game that does not have its package: it is never loaded.
    const off = linkedGame(kit, false);
    const config = readFileSync(path.join(off, "gwen.config.ts"), "utf8");
    write(
      off,
      "gwen.config.ts",
      config.replace("coins()", "coins({ modules: { renderer: false } })"),
    );
    expect(await installed(off)).toEqual({
      modules: [PHYSICS, "coins-kit"],
      plugins: [PHYSICS, "coins-kit"],
    });
  });

  it("a strict pnpm game builds with the packed first kit", async () => {
    expect(hasFixture("game/package.json"), "the game of the fixture").toBe(true);
    const out = folder();
    const wanted = Object.keys(section(manifestOf(path.join(FIXTURE, "game")), "dependencies"));
    const names = wanted.filter(
      (name) => name.startsWith("@gwenjs/") && name !== "@gwenjs/renderer-html",
    );
    const framework = await packFramework(names, path.join(out, "framework"));
    expect([...framework.keys()]).toEqual(expect.arrayContaining(names));
    const renderer = path.join(folder(), "renderer-html");
    writeRenderer(renderer);
    framework.set("@gwenjs/renderer-html", await pack(renderer, path.join(out, "renderer")));
    const kit = await pack(builtKit(), path.join(out, "kit"));

    const game = strictGame(FIXTURE, framework, ["coins-kit", kit]);
    const install = await run(game, "pnpm", ["install", "--prefer-offline"]);
    expect(install.status, install.output).toBe(0);
    const build = await run(game, process.execPath, ["build.mjs"]);
    expect(build.status, build.output).toBe(0);
    const files = readdirSync(path.join(game, "dist"), { recursive: true, encoding: "utf8" });
    const bundle = files
      .filter((file) => file.endsWith(".js"))
      .map((file) => readFileSync(path.join(game, "dist", file), "utf8"))
      .join("\n");
    expect(bundle).toContain("coins:coin");
    expect(bundle).toContain("coins:purse");

    // The same game without the required peer of the kit: the install itself refuses it.
    const short = strictGame(FIXTURE, framework, ["coins-kit", kit], PHYSICS);
    const refused = await run(short, "pnpm", ["install", "--prefer-offline"]);
    expect(refused.status, refused.output).not.toBe(0);
    expect(refused.output).toContain("ERR_PNPM_PEER_DEP_ISSUES");
    expect(refused.output).toContain(`missing peer ${PHYSICS}`);
  });
});
