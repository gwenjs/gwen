/**
 * @file `GwenPackageError`: what `setupModules` and `loadRawGwenConfig` say when a kit misses a
 * peer or gets it wrong. Real packages in temp folders.
 */

import path from "node:path";
import {
  defineGwenModule,
  optionalModule,
  type GwenModuleBare,
  type GwenModuleCall,
} from "@gwenjs/kit/module";
import { GwenError } from "@gwenjs/schema";
import { afterEach, describe, expect, it } from "vitest";
import { GwenApp } from "../src/app.js";
import { loadRawGwenConfig } from "../src/config-loader.js";
import { resolveLoadedConfig } from "../src/config.js";
import {
  install,
  installBesideKit,
  kit,
  link,
  manifest,
  modules,
  plugin,
  removeFolders,
  tempFolder,
  writeFileIn,
} from "./package-fixture.js";

afterEach(removeFolders);

const CODE = "APP:PACKAGE_ISSUES";
const LOAD = "APP:CONFIG_LOAD_FAILED";
const PEERS = { "fix-plugin": "^1.0.0" };
const ADD = 'run "gwen add fix-kit"';
const LINE = `"fix-kit" needs "fix-plugin", which your package.json does not list: ${ADD}.`;

/** What `run` rejects with, or the code `resolved`. */
async function outcome(run: Promise<unknown>) {
  try {
    await run;
    return { code: "resolved", lines: [], packages: [], cause: "" };
  } catch (error) {
    const known = error instanceof Error ? error : new Error(String(error));
    return {
      code: known instanceof GwenError ? known.code : known.message,
      lines: known.message.split("\n"),
      packages: "packages" in known ? known.packages : [],
      cause: known.cause instanceof Error ? known.cause.message : "",
    };
  }
}

/** The issue of a mandatory peer on `^1.0.0` that the game does not list. */
function missing(name = "fix-plugin", askedBy = "fix-kit") {
  const problem = { kind: "missing" };
  return { package: name, askedBy, range: "^1.0.0", optional: false, problem };
}

/** A game that lists the kit `fix-kit`, installed with `peers`, and `dependencies`. */
function game(dependencies: object = {}, peers: Record<string, string> = PEERS, extra = {}) {
  const root = manifest(tempFolder(), { dependencies: { "fix-kit": "1.0.0", ...dependencies } });
  install(root, kit("fix-kit", peers, extra));
  return root;
}

/** A game that lists nothing, with the package `name` installed: peers, and no `gwen.type`. */
function unlisted(name: string): string {
  const root = manifest(tempFolder(), {});
  install(root, { name, version: "1.0.0", peerDependencies: PEERS });
  return root;
}

function setup(root: string, list: readonly (GwenModuleBare | GwenModuleCall)[] = []) {
  const config = resolveLoadedConfig({ modules: [...list] });
  return new GwenApp().setupModules(config, { root });
}

/** Counts the calls of `setup` of the modules it makes. */
function counter() {
  const ran: string[] = [];
  const leaf = (name: string) =>
    defineGwenModule({ meta: { name }, setup: () => void ran.push(name) });
  const bringing = (name: string, child: GwenModuleBare) =>
    defineGwenModule({
      meta: { name },
      modules: () => ({ child }),
      setup: () => void ran.push(name),
    });
  return { ran, leaf, bringing };
}

/** A game whose kit imports `fix-plugin` at the top of its `./module`, as `config` does it. */
function importing(config: string, dependencies: object = {}, extra: object = {}): string {
  const root = game(dependencies, PEERS, {
    type: "module",
    exports: { "./module": "./module.js" },
    ...extra,
  });
  writeFileIn(modules(root, "fix-kit"), "module.js", 'import "fix-plugin";\nexport default {};\n');
  return writeFileIn(root, "gwen.config.ts", config);
}

const IMPORTS_KIT = 'import "fix-kit/module";\nexport default {};\n';

describe("GwenPackageError", () => {
  it("each line names its cure", async () => {
    const base = tempFolder();
    const root = manifest(path.join(base, "game"), {
      dependencies: {
        "fix-kit": "link:../kit",
        "fix-late": "^1.0.0",
        "fix-old": "^1.0.0",
        "fix-twice": "^1.0.0",
      },
    });
    writeFileIn(root, "pnpm-lock.yaml", "");
    const peers = {
      "fix-plugin": "^1.0.0",
      "fix-late": "^1.0.0",
      "fix-old": "^2.0.0",
      "fix-twice": "^1.0.0",
    };
    const source = manifest(path.join(base, "kit"), kit("fix-kit", peers));
    link(source, modules(root, "fix-kit"));
    install(source, plugin("fix-twice", "1.5.0"));
    install(root, plugin("fix-twice", "1.0.0"));
    install(root, plugin("fix-old", "1.0.0"));
    const copies = `1.0.0 in ${modules(root, "fix-twice")} and 1.5.0 in ${modules(source, "fix-twice")}`;

    const found = await outcome(setup(root));
    expect(found.code).toBe(CODE);
    expect(found.lines).toStrictEqual([
      `[GWEN] ${LINE}`,
      '"fix-kit" needs "fix-late", which is listed but not installed: run "pnpm install".',
      '"fix-kit" asks for "fix-old" ^2.0.0, and 1.0.0 is installed: install a version in this range.',
      `"fix-kit" and your game load two copies of "fix-twice", ${copies}: keep only one.`,
      expect.stringContaining(`(${CODE})`),
    ]);
    expect(found.packages).toHaveLength(4);
    expect(found.packages).toStrictEqual(expect.arrayContaining([missing()]));

    // The lock file of the workspace root names the package manager.
    for (const [lock, command] of [
      ["pnpm-lock.yaml", "pnpm install"],
      ["yarn.lock", "yarn install"],
      ["bun.lock", "bun install"],
      ["bun.lockb", "bun install"],
      ["package-lock.json", "npm install"],
    ] as const) {
      const workspace = writeFileIn(manifest(tempFolder(), {}), "pnpm-workspace.yaml", "");
      writeFileIn(workspace, lock, "");
      const member = manifest(path.join(workspace, "games", "one"), {
        dependencies: { "fix-kit": "1.0.0", "fix-plugin": "^1.0.0" },
      });
      install(member, kit("fix-kit", PEERS));
      expect((await outcome(setup(member))).lines[0]).toContain(`run "${command}".`);
    }
  });

  it("listed, local, nested stop", async () => {
    const { ran, leaf, bringing } = counter();
    // A kit used as a library. Its local module and a slot fail to load too.
    const library = game();
    writeFileIn(path.join(library, "src", "modules"), "broken.ts", 'import "fix-plugin";\n');
    const slot = defineGwenModule({
      meta: { name: "fix-slot" },
      modules: () => ({
        camera: optionalModule(() => Promise.reject(new Error("no camera")), {
          package: "fix-kit",
        }),
      }),
      setup() {},
    });
    const listed = await outcome(setup(library, [leaf("fix-counted"), slot]));
    expect(listed).toMatchObject({ code: CODE, packages: [missing()] });

    // A kit brought by a kit, listed nowhere, with no `gwen.type`.
    const inner = bringing("fix-inner", leaf("fix-leaf"));
    const nested = await outcome(
      setup(unlisted("fix-inner"), [bringing("fix-outer", inner), leaf("fix-counted")]),
    );
    expect(nested).toMatchObject({ code: CODE, packages: [missing("fix-plugin", "fix-inner")] });

    // pnpm: each kit of a kit is a dependency, only beside the module that brings it.
    const pnpm = manifest(tempFolder(), { dependencies: { "fix-outer": "1.0.0" } });
    installBesideKit(pnpm, kit("fix-outer", {}), { name: "fix-mid" });
    const store = (name: string) => path.join(pnpm, "node_modules", ".pnpm", `${name}@1.0.0`);
    install(store("fix-inner"), { name: "fix-inner", peerDependencies: PEERS });
    link(modules(store("fix-inner"), "fix-inner"), modules(store("fix-mid"), "fix-inner"));
    const chain = bringing("fix-outer", bringing("fix-mid", inner));
    const deep = await outcome(setup(pnpm, [chain]));
    expect(deep).toMatchObject({ code: CODE, packages: [missing("fix-plugin", "fix-inner")] });

    // A linked kit sits outside the game: what it brings is then looked for from the game.
    const aside = unlisted("fix-inner");
    const linked = manifest(path.join(tempFolder(), "outer"), kit("fix-outer", {}));
    link(linked, modules(aside, "fix-outer"));
    const outside = await outcome(setup(aside, [bringing("fix-outer", inner)]));
    expect(outside).toMatchObject({ code: CODE, packages: [missing("fix-plugin", "fix-inner")] });
    expect(ran).toStrictEqual([]);
  });

  it("beats the config error", async () => {
    const { leaf, bringing } = counter();
    const wrong = () => Object.assign(resolveLoadedConfig({}), { nonsense: 1 });

    const listed = new GwenApp().setupModules(wrong(), { root: game() });
    expect((await outcome(listed)).code).toBe(CODE);

    const config = Object.assign(wrong(), { modules: [bringing("fix-inner", leaf("fix-leaf"))] });
    const nested = new GwenApp().setupModules(config, { root: unlisted("fix-inner") });
    expect((await outcome(nested)).code).toBe(CODE);
  });

  it("linked kit and monorepo", async () => {
    // A linked kit with its own copy: the `link:` of the kit softens nothing.
    const base = tempFolder();
    const root = manifest(path.join(base, "game"), {
      dependencies: { "fix-kit": "link:../kit", "fix-plugin": "^1.0.0" },
    });
    const source = manifest(path.join(base, "kit"), kit("fix-kit", PEERS));
    install(source, plugin("fix-plugin", "1.0.0"));
    install(root, plugin("fix-plugin", "1.0.0"));
    link(source, modules(root, "fix-kit"));
    expect(await outcome(setup(root))).toMatchObject({
      code: CODE,
      packages: [{ package: "fix-plugin", problem: { kind: "copies" } }],
    });

    const member = (dependencies: object) => {
      const workspace = manifest(tempFolder(), { dependencies });
      writeFileIn(workspace, "pnpm-workspace.yaml", "");
      install(workspace, kit("fix-kit", PEERS));
      install(workspace, plugin("fix-plugin", "1.0.0"));
      return manifest(path.join(workspace, "games", "one"), {});
    };
    const both = member({ "fix-kit": "1.0.0", "fix-plugin": "^1.0.0" });
    expect((await outcome(setup(both))).code).toBe("resolved");
    const nobody = member({ "fix-kit": "1.0.0" });
    expect(await outcome(setup(nobody))).toMatchObject({ code: CODE, packages: [missing()] });
  });

  it("absent package explains load", async () => {
    for (const options of [{}, { fresh: true }]) {
      const found = await outcome(loadRawGwenConfig(importing(IMPORTS_KIT), options));
      expect(found).toMatchObject({ code: CODE, packages: [missing()] });
      expect(found.lines[0]).toBe(`[GWEN] ${LINE}`);
      expect(found.lines.join("\n")).not.toContain("Cannot find");
      expect(found.cause).toContain("fix-plugin");
    }

    const late = importing(IMPORTS_KIT, { "fix-plugin": "^1.0.0" });
    expect(await outcome(loadRawGwenConfig(late))).toMatchObject({
      code: CODE,
      packages: [{ problem: { kind: "not-installed", listed: "^1.0.0" } }],
    });
  });

  it("other failures stay", async () => {
    const throwing = `throw new Error("Cannot find module 'fix-plugin'");\nexport default {};\n`;
    const unexported = "export const speed = 1;\n";
    for (const config of [
      "export default {{;\n",
      'import "fix-plugin-x";\n',
      throwing,
      unexported,
    ]) {
      const found = await outcome(loadRawGwenConfig(importing(config)));
      expect(found.code).toBe(LOAD);
      expect(found.lines).toContain(LINE);
    }

    const optional = { peerDependenciesMeta: { "fix-plugin": { optional: true } } };
    const absent = await outcome(loadRawGwenConfig(importing(IMPORTS_KIT, {}, optional)));
    expect(absent.code).toBe(LOAD);
    expect(absent.lines.join("\n")).not.toContain("gwen add");

    const chosen = importing("export default {{;\n", { "fix-plugin": "file:../plugin" });
    install(chosen, plugin("fix-plugin", "2.0.0"));
    const tolerated = await outcome(loadRawGwenConfig(chosen));
    expect(tolerated.code).toBe(LOAD);
    expect(tolerated.lines.join("\n")).not.toContain('"fix-kit"');
  });

  it("optional peers", async () => {
    const optional = { peerDependenciesMeta: { "fix-plugin": { optional: true } } };
    const code = async (root: string) => (await outcome(setup(root))).code;

    expect(await code(game({}, PEERS, optional))).toBe("resolved");
    expect(await code(game({ "fix-plugin": "^1.0.0" }, PEERS, optional))).toBe("resolved");

    const old = game({ "fix-plugin": "*" }, PEERS, optional);
    install(old, plugin("fix-plugin", "2.0.0"));
    expect(await code(old)).toBe(CODE);

    const twice = game({ "fix-plugin": "^1.0.0" }, PEERS, optional);
    install(twice, plugin("fix-plugin", "1.0.0"));
    install(modules(twice, "fix-kit"), plugin("fix-plugin", "1.0.0"));
    expect(await code(twice)).toBe(CODE);
  });

  it("packageIssues lists the chosen", async () => {
    const { leaf, bringing } = counter();
    const root = game(
      { "fix-chosen": "file:../chosen" },
      { "fix-chosen": "^1.0.0", "fix-plugin": "^1.0.0" },
      { peerDependenciesMeta: { "fix-plugin": { optional: true } } },
    );
    install(root, {
      name: "fix-inner",
      version: "1.0.0",
      peerDependencies: { "fix-chosen": "^3.0.0" },
    });
    install(root, plugin("fix-chosen", "2.0.0"));
    const app = new GwenApp();
    expect(app.packageIssues).toStrictEqual([]);

    // `fix-kit` is found both ways: the game lists it, and it brings a module.
    const list = [bringing("fix-kit", leaf("fix-leaf")), bringing("fix-inner", leaf("fix-other"))];
    await app.setupModules(resolveLoadedConfig({ modules: list }), { root });

    const chosen = (askedBy: string, range: string) => ({
      package: "fix-chosen",
      askedBy,
      range,
      optional: false,
      problem: { kind: "range", installed: "2.0.0", chosen: true },
    });
    const expected = [chosen("fix-kit", "^1.0.0"), chosen("fix-inner", "^3.0.0")];
    expect(app.packageIssues).toStrictEqual(expected);
    app.packageIssues.pop();
    expect(app.packageIssues).toStrictEqual(expected);
  });

  it("kit found by npm name", async () => {
    const { leaf, bringing } = counter();
    const root = unlisted("fix-inner");
    const run = async (name: string) =>
      (await outcome(setup(root, [bringing(name, leaf("fix-leaf"))]))).code;

    expect([await run("fix-inner"), await run("fix-other-name")]).toStrictEqual([CODE, "resolved"]);
  });
});
