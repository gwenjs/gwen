/**
 * @file `GwenApp.inspect`: a project read with no `setup` and no throw. Real packages and local
 * files in temp folders.
 */

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { inspect } from "node:util";
import {
  defineGwenModule,
  optionalModule,
  type GwenBroughtModules,
  type GwenModuleBare,
  type GwenModuleCall,
} from "@gwenjs/kit/module";
import { GwenError, type GwenSlotOverrides } from "@gwenjs/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GwenApp } from "../src/app.js";
import { GwenAppConfigError } from "../src/config-error.js";
import { resolveLoadedConfig } from "../src/config.js";
import { causeText } from "../src/error-codes.js";
import { GwenPackageError } from "../src/package-error.js";
import {
  install,
  kit as kitManifest,
  link,
  manifest,
  plugin,
  removeFolders,
  tempFolder,
  writeFileIn,
} from "./package-fixture.js";
import { configWithModulesUnchecked } from "./support/bad-input.js";

/** The calls of `load`, `setup` and the build hooks. */
let calls: string[] = [];

beforeEach(() => {
  calls = [];
});
afterEach(removeFolders);

/** A game that lists `dependencies`, name to spec, with each of `installed`. */
function game(
  dependencies: Record<string, string>,
  installed: readonly { name: string; [key: string]: unknown }[] = [],
): string {
  const root = manifest(tempFolder(), { dependencies });
  for (const content of installed) install(root, content);
  return root;
}

/** `names` as plugins at 1.0.0, listed and installed. */
function having(...names: string[]): string {
  const listed = Object.fromEntries(names.map((name) => [name, "^1.0.0"]));
  return game(
    listed,
    names.map((name) => plugin(name, "1.0.0")),
  );
}

function leaf(name: string) {
  return defineGwenModule({ meta: { name }, setup: () => void calls.push(`setup:${name}`) });
}

function kit(name: string, brings: () => GwenBroughtModules) {
  return defineGwenModule({
    meta: { name },
    modules: brings,
    setup: () => void calls.push(`setup:${name}`),
  });
}

/** An optional slot of the package `fix-<from>`. `failure` makes its `load` throw it. */
function slot(name: string, failure?: Error, from = name) {
  return optionalModule(
    async () => {
      calls.push(`load:${name}`);
      if (failure) throw failure;
      return leaf(name);
    },
    { package: `fix-${from}` },
  );
}

/** The call of `module` with the key `modules`. */
function changed(module: GwenModuleBare, modules: GwenSlotOverrides): GwenModuleCall {
  return { ...module(), modules };
}

function config(modules: readonly (GwenModuleBare | GwenModuleCall)[], extra: object = {}) {
  return resolveLoadedConfig({ modules: [...modules], ...extra });
}

/** Every getter of the app. */
function views(app: GwenApp) {
  return {
    modules: app.modules,
    plugins: app.pluginDeclarations,
    bootstrap: app.bootstrapDeclarations,
    sources: [...app.frameworkProviderSources],
    autoImports: app.autoImports,
    coreBuild: app.coreBuild,
    features: app.features.list(),
    links: [...app.contractLinks],
    clashes: [...app.contractClashes],
    packageIssues: app.packageIssues,
    replaced: app.replacedLists,
  };
}

/** What `setupModules` throws, `undefined` when it resolves. */
async function thrown(root: string, resolved: ReturnType<typeof config>): Promise<unknown> {
  return new GwenApp().setupModules(resolved, { root }).then(
    () => undefined,
    (error: unknown) => error,
  );
}

/** The entry of the slot at `at` whose package is not listed. */
function absent(name: string, askedBy: string, at: string) {
  return { package: name, askedBy, optional: true, at, problem: { kind: "missing" } };
}

/** The issue of a `load` or of a local file that throws. */
function failedIssue(at: string, owner: string, message: string) {
  const received = expect.stringContaining(message);
  return { path: at, expected: "a module that loads", received, owner };
}

describe("app.inspect", () => {
  it("inspect runs nothing and changes nothing", async () => {
    const root = game({ "fix-kit": "^1.0.0", "fix-tool": "file:./tool" }, [
      kitManifest("fix-kit", { "fix-tool": "^2.0.0" }),
      plugin("fix-tool", "1.0.0"),
    ]);
    writeFileIn(
      path.join(root, "src", "modules"),
      "score.ts",
      "export default { meta: {}, setup() {} };",
    );
    const physics = defineGwenModule({
      meta: { name: "physics", coreBuild: { id: "physics2d" } },
      setup: () => void calls.push("setup:physics"),
    });
    const platformer = kit("fix-kit", () => ({ physics }));
    const app = new GwenApp();
    expect(app).toHaveProperty("inspect", expect.any(Function));
    for (const hook of ["build:before", "module:before", "module:done", "build:done"] as const) {
      app.buildHooks.hook(hook, () => void calls.push(hook));
    }
    const resolved = config([platformer()]);
    const seen = () => ({
      config: inspect(resolved, { depth: null, showHidden: true }),
      app: views(app),
      files: readdirSync(root, { recursive: true }).map(String).sort(),
    });
    const before = seen();

    const first = await app.inspect(resolved, { root });
    const second = await app.inspect(resolved, { root });

    expect(calls).toStrictEqual([]);
    expect(seen()).toStrictEqual(before);
    expect(resolved.engine.variant).toBe("light");
    expect(second).toStrictEqual(first);
    expect(first.modules.map((each) => each.name)).toEqual(
      expect.arrayContaining(["physics", "fix-kit", "local:score"]),
    );

    const fresh = new GwenApp();
    await fresh.setupModules(config([platformer()]), { root });
    await app.setupModules(resolved, { root });
    expect(views(app)).toStrictEqual(views(fresh));
    expect(app.modules).toStrictEqual(first.modules);
    expect(app.packageIssues).toStrictEqual(first.packages);

    const held = views(app);
    await app.inspect(config([]), { root: having() });
    expect(views(app)).toStrictEqual(held);
  });

  it("setupModules throws what inspect lists", async () => {
    const app = new GwenApp();
    expect(app).toHaveProperty("inspect", expect.any(Function));
    const platformer = kit("fix-kit", () => ({ camera: slot("camera"), audio: slot("audio") }));
    const bare = having();
    const wrong = config([], { features: { nope: true } });
    const installed = having("fix-camera", "fix-audio");
    const failure = new Error("bad camera");
    const broken = kit("fix-kit", () => ({ camera: slot("camera", failure) }));

    const listed = await app.inspect(wrong, { root: bare });
    const refused = await thrown(bare, wrong);
    const missing = await app.inspect(config([platformer()]), { root: bare });
    const unpackaged = await thrown(bare, config([platformer()]));
    const failed = await app.inspect(config([broken()]), { root: installed });
    const error = await thrown(installed, config([broken()]));

    expect(refused).toBeInstanceOf(GwenAppConfigError);
    expect(refused).toHaveProperty("issues", listed.issues);
    expect(unpackaged).toBeInstanceOf(GwenPackageError);
    expect(unpackaged).toHaveProperty("packages", missing.packages);
    expect(error).toBeInstanceOf(GwenError);
    expect(error).toHaveProperty("code", "APP:MODULE_LOAD_FAILED");
    expect(error).toHaveProperty("cause", failure);
    expect(failed.issues).toStrictEqual([
      {
        path: "modules.0.modules.camera",
        expected: "a module that loads",
        received: causeText(error),
        owner: "fix-kit",
      },
    ]);
  });

  it("four kinds of problem are given at once", async () => {
    const app = new GwenApp();
    expect(app).toHaveProperty("inspect", expect.any(Function));
    const root = having("fix-audio");
    const folder = path.join(root, "src", "modules");
    writeFileIn(folder, "broken.ts", 'throw new Error("bad local");\nexport default {};\n');
    const platformer = kit("fix-kit", () => ({
      camera: slot("camera"),
      audio: slot("audio", new Error("bad load")),
    }));

    const found = await app.inspect(config([platformer()], { features: { nope: true } }), { root });

    expect(found.packages).toStrictEqual([
      absent("fix-camera", "fix-kit", "modules.0.modules.camera"),
    ]);
    expect(found.issues).toStrictEqual([
      failedIssue(path.join(folder, "broken.ts"), "local:broken", "bad local"),
      failedIssue("modules.0.modules.audio", "fix-kit", "bad load"),
      {
        path: "features.nope",
        expected: expect.any(String),
        received: "true",
        owner: "@gwenjs/app",
      },
    ]);
  });

  it("an unreadable folder of local modules is an issue among the others", async () => {
    const app = new GwenApp();
    expect(app).toHaveProperty("inspect", expect.any(Function));
    const wrong = { features: { nope: true } };
    const other = expect.objectContaining({ path: "features.nope" });
    const file = writeFileIn(having(), "file.ts", "export default {};\n");
    const dangling = having();
    const folder = writeFileIn(path.join(dangling, "src", "modules"), "kept.ts", "");
    link(path.join(dangling, "nowhere.ts"), path.join(folder, "gone.ts"));
    // A package error that waits does not take over the error of the folder.
    const optional = { peerDependenciesMeta: { "fix-old": { optional: true } } };
    const stale = game({ "fix-kit": "^1.0.0", "fix-old": "^1.0.0" }, [
      kitManifest("fix-kit", { "fix-old": "^2.0.0" }, optional),
      plugin("fix-old", "1.0.0"),
    ]);
    writeFileIn(stale, "file.ts", "export default {};\n");

    for (const [root, dir, localModulesDir, code] of [
      [file, path.join(file, "file.ts"), "file.ts", "ENOTDIR"],
      [dangling, folder, undefined, "ENOENT"],
      [stale, path.join(stale, "file.ts"), "file.ts", "ENOTDIR"],
    ] as const) {
      const resolved = config([], { ...wrong, ...(localModulesDir ? { localModulesDir } : {}) });

      await expect(app.inspect(resolved, { root })).resolves.toHaveProperty("issues", [
        failedIssue(dir, "@gwenjs/app", code),
        other,
      ]);
      expect(await thrown(root, resolved)).toHaveProperty("code", code);
    }
  });

  it("a validate that throws rejects, as the docs say", async () => {
    const app = new GwenApp();
    expect(app).toHaveProperty("inspect", expect.any(Function));
    const strict = defineGwenModule({
      meta: { name: "strict" },
      validate: () => {
        throw new Error("bad validate");
      },
      setup() {},
    });
    const root = having();
    const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

    await expect(app.inspect(config([strict]), { root })).rejects.toThrow("bad validate");
    expect(await thrown(root, config([strict]))).toHaveProperty("message", "bad validate");
    expect(read("README.md")).toContain("does not throw, except for a `validate` that throws");
    expect(read("src/app.ts")).toContain("no throw but the one of a module's `validate`");
  });

  it("packages holds errors and tolerated versions", async () => {
    const app = new GwenApp();
    expect(app).toHaveProperty("inspect", expect.any(Function));
    const optional = { optional: true };
    const peers = {
      "fix-need": "^1.0.0",
      "fix-tool": "^2.0.0",
      "fix-camera": "^1.0.0",
      "fix-off": "^1.0.0",
      "fix-old": "^2.0.0",
      "fix-none": "^1.0.0",
    };
    const meta = {
      "fix-camera": optional,
      "fix-off": optional,
      "fix-old": optional,
      "fix-none": optional,
    };
    const root = game({ "fix-kit": "^1.0.0", "fix-tool": "file:./tool", "fix-old": "^1.0.0" }, [
      kitManifest("fix-kit", peers, { peerDependenciesMeta: meta }),
      plugin("fix-tool", "1.0.0"),
      plugin("fix-old", "1.0.0"),
    ]);
    const platformer = kit("fix-kit", () => ({
      camera: slot("camera"),
      second: slot("second", undefined, "camera"),
      off: slot("off"),
      old: slot("old"),
    }));

    const found = await app.inspect(config([changed(platformer, { off: false })]), { root });

    const byName = [...found.packages].sort((a, b) => a.package.localeCompare(b.package));
    const base = { askedBy: "fix-kit", range: "^1.0.0", problem: { kind: "missing" } };
    const out = { kind: "range", installed: "1.0.0" };
    expect(byName).toStrictEqual([
      { ...base, package: "fix-camera", optional: true, at: "modules.0.modules.camera" },
      { ...base, package: "fix-need", optional: false },
      {
        package: "fix-old",
        askedBy: "fix-kit",
        range: "^2.0.0",
        optional: true,
        problem: out,
        at: "modules.0.modules.old",
      },
      {
        package: "fix-tool",
        askedBy: "fix-kit",
        range: "^2.0.0",
        optional: false,
        problem: { ...out, chosen: true },
      },
    ]);
    expect(found.optionalSlots.map(({ state }) => state)).toStrictEqual([
      "missing",
      "missing",
      "off",
      "missing",
    ]);

    // Two slots of one package: one entry here, two in the error of `setupModules`.
    const twice = kit("fix-two", () => ({
      camera: slot("camera"),
      second: slot("second", undefined, "camera"),
    }));
    const bare = having();
    const one = await app.inspect(config([twice()]), { root: bare });
    const first = absent("fix-camera", "fix-two", "modules.0.modules.camera");
    expect(one.packages).toStrictEqual([first]);
    expect(await thrown(bare, config([twice()]))).toHaveProperty("packages", [
      first,
      absent("fix-camera", "fix-two", "modules.0.modules.second"),
    ]);
  });

  it("each optional slot has its state", async () => {
    const app = new GwenApp();
    expect(app).toHaveProperty("inspect", expect.any(Function));
    const names = ["on", "off", "muted", "broken"];
    const root = game(Object.fromEntries(names.map((name) => [`fix-${name}`, "^1.0.0"])), [
      ...names.map((name) => plugin(`fix-${name}`, "1.0.0")),
      kitManifest("fix-platformer", { "fix-need": "^1.0.0" }),
    ]);
    const unnamed: GwenBroughtModules = {};
    Object.assign(unnamed, { old: { kind: "gwen:optional-slot", load: async () => leaf("old") } });
    const platformer = kit("fix-platformer", () => ({
      on: slot("on"),
      off: slot("off"),
      muted: slot("muted"),
      gone: slot("gone"),
      swapped: slot("swapped"),
      broken: slot("broken", new Error("broken")),
      need: slot("need"),
      ...unnamed,
    }));
    const world = kit("fix-world", () => ({
      platformer: changed(platformer, { muted: false }),
    }));
    const writes = { platformer: { modules: { off: false, swapped: leaf("other") } } };

    const found = await app.inspect(config([changed(world, writes)]), { root });

    const entry = (name: string, state: string) => ({
      at: `modules.0.modules.platformer.modules.${name}`,
      package: `fix-${name}`,
      askedBy: "fix-platformer",
      state,
    });
    const off = (name: string, by: object) => {
      const slot = entry(name, "off");
      return { ...slot, offBy: { ...by, at: slot.at } };
    };
    expect(found.optionalSlots).toStrictEqual([
      entry("on", "on"),
      off("off", { from: "game" }),
      off("muted", { from: "module", module: "fix-world" }),
      entry("gone", "missing"),
      entry("swapped", "on"),
      entry("broken", "on"),
      entry("need", "missing"),
    ]);
    expect(calls).toStrictEqual(["load:on", "load:broken"]);
    expect(found.packages.map((each) => each.package).sort()).toStrictEqual([
      "fix-gone",
      "fix-need",
    ]);
  });

  it("extra reads as listed last", async () => {
    const app = new GwenApp();
    expect(app).toHaveProperty("inspect", expect.any(Function));
    const root = having();
    const platformer = kit("fix-kit", () => ({ camera: slot("camera") }));
    const resolved = config([leaf("first")]);
    const listed = [...(resolved.modules ?? [])];
    const bad = configWithModulesUnchecked(["fix-name"]).modules ?? [];

    const found = await app.inspect(resolved, { root, extra: [platformer()] });
    const none = await app.inspect(resolved, { root });
    const empty = await app.inspect(resolved, { root, extra: [] });
    const mixed = await app.inspect(resolved, { root, extra: [...bad, platformer()] });

    expect(found.optionalSlots.map(({ at }) => at)).toStrictEqual(["modules.1.modules.camera"]);
    expect(resolved.modules).toStrictEqual(listed);
    expect(empty).toStrictEqual(none);
    expect(none.optionalSlots).toStrictEqual([]);
    const refused: unknown = await Promise.resolve()
      .then(() => resolveLoadedConfig(configWithModulesUnchecked([leaf("first"), "fix-name"])))
      .catch((error: unknown) => error);
    expect(mixed.issues).toHaveLength(1);
    expect(refused).toHaveProperty("issues", mixed.issues);
    expect(mixed.optionalSlots.map(({ at }) => at)).toStrictEqual(["modules.2.modules.camera"]);
    expect(mixed.modules.map((each) => each.name)).toEqual(
      expect.arrayContaining(["first", "fix-kit"]),
    );
  });

  it("a failed load of a slot turned off later", async () => {
    const app = new GwenApp();
    expect(app).toHaveProperty("inspect", expect.any(Function));
    const root = having("fix-camera", "fix-input");
    const platformer = kit("fix-platformer", () => ({
      camera: slot("camera", new Error("bad camera")),
    }));
    const writer = kit("writer", () => ({
      platformer: changed(platformer, { camera: false }),
    }));
    const late = kit("late", () => ({
      writer: optionalModule(async () => writer, { package: "fix-input" }),
    }));
    const issue = failedIssue("modules.0.modules.camera", "fix-platformer", "bad camera");

    const on = await app.inspect(config([platformer()]), { root });
    expect(on.issues).toStrictEqual([issue]);
    expect(calls).toStrictEqual(["load:camera"]);

    calls = [];
    const off = await app.inspect(config([platformer(), late()]), { root });

    expect(off.issues).toStrictEqual([issue]);
    expect(calls).toStrictEqual(["load:camera"]);
    expect(off.optionalSlots.map(({ at, state }) => [at, state])).toStrictEqual([
      ["modules.0.modules.camera", "off"],
      ["modules.1.modules.writer", "on"],
    ]);
  });

  it("a cycle gives its issue and empty lists", async () => {
    const app = new GwenApp();
    expect(app).toHaveProperty("inspect", expect.any(Function));
    const root = having("fix-broken");
    const first: GwenModuleBare = kit("first", () => ({
      second,
      camera: slot("camera"),
      broken: slot("broken", new Error("bad load")),
    }));
    const second: GwenModuleBare = kit("second", () => ({ first }));
    let reads = 0;
    const moving = kit("moving", () => {
      reads += 1;
      return { camera: slot("camera"), next: leaf(`leaf-${reads}`) };
    });
    const empty = { modules: [], packages: [], optionalSlots: [] };

    const cycle = await app.inspect(config([first]), { root });
    const unstable = await app.inspect(config([moving]), { root });

    expect(cycle).toStrictEqual({
      ...empty,
      issues: [
        failedIssue("modules.0.modules.broken", "first", "bad load"),
        expect.objectContaining({ received: '"first" brings "second" brings "first"' }),
      ],
    });
    expect(unstable).toStrictEqual({
      ...empty,
      issues: [
        expect.objectContaining({
          expected: "`modules()` that gives the same modules for the same options",
        }),
      ],
    });
  });
});
