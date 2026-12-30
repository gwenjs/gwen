/**
 * @file The package of an optional slot, through `GwenApp.setupModules`: absent, wrong, turned off.
 * Real packages in temp folders.
 */

import path from "node:path";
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
import { resolveLoadedConfig } from "../src/config.js";
import {
  install,
  kit as kitManifest,
  library,
  link,
  manifest,
  modules as modulesOf,
  plugin,
  removeFolders,
  tempFolder,
  writeFileIn,
} from "./package-fixture.js";

const CODE = "APP:PACKAGE_ISSUES";
const LOAD = "APP:MODULE_LOAD_FAILED";

/** The calls of `load` and of `setup`, by module name. */
let loads: string[] = [];
let ran: string[] = [];

beforeEach(() => {
  loads = [];
  ran = [];
});
afterEach(removeFolders);

/** A game that lists `dependencies`, with each of `installed` in its `node_modules`. */
function game(
  dependencies: readonly string[],
  installed: readonly { name: string; [key: string]: unknown }[] = [],
): string {
  const listed = Object.fromEntries(dependencies.map((name) => [name, "^1.0.0"]));
  const root = manifest(tempFolder(), { dependencies: listed });
  writeFileIn(root, "pnpm-lock.yaml", "");
  for (const content of installed) install(root, content);
  return root;
}

function leaf(name: string) {
  return defineGwenModule({ meta: { name }, setup: () => void ran.push(name) });
}

function kit(name: string, brings: () => GwenBroughtModules) {
  return defineGwenModule({ meta: { name }, modules: brings, setup: () => void ran.push(name) });
}

/** An optional slot of the package `fix-<name>`. `failure` makes its `load` throw it. */
function slot(name: string, failure?: Error) {
  return optionalModule(
    async () => {
      loads.push(name);
      if (failure) throw failure;
      return leaf(name);
    },
    { package: `fix-${name}` },
  );
}

/** A slot of a kit built before `package`, or of plain JS: no type checks it. */
function unnamed(name: string, load: () => Promise<GwenModuleBare>): GwenBroughtModules {
  const none: GwenBroughtModules = {};
  return Object.assign(none, { [name]: { kind: "gwen:optional-slot", load } });
}

/** The call of `module` with the key `modules`. */
function changed(module: GwenModuleBare, modules: GwenSlotOverrides): GwenModuleCall {
  return { ...module(), modules };
}

/** How the game in `root` is refused: nothing but the code `resolved` when it is accepted. */
async function outcome(root: string, list: readonly (GwenModuleBare | GwenModuleCall)[]) {
  loads = [];
  ran = [];
  const config = resolveLoadedConfig({ modules: [...list] });
  try {
    await new GwenApp().setupModules(config, { root });
    return { code: "resolved", packages: [], lines: [], cause: undefined };
  } catch (error) {
    if (!(error instanceof GwenError)) throw error;
    return {
      code: error.code,
      packages: "packages" in error ? error.packages : [],
      lines: error.message.split("\n").slice(0, -1),
      cause: error.cause,
    };
  }
}

/** The entry of the slot at `at`, absent for `askedBy`. */
function absent(name: string, askedBy: string, at: string, problem: object = { kind: "missing" }) {
  return { package: name, askedBy, optional: true, at, problem };
}

/** The first words of a line, and its end with the line that turns the slot off. */
function unlistedLine(askedBy: string, name: string, add: string, off?: string) {
  const end = off === undefined ? "" : `, or turn it off with \`${off}\``;
  return `"${askedBy}" needs "${name}", which your package.json does not list: run "gwen add ${add}"${end}.`;
}

describe("the package of an optional slot", () => {
  it("absent packages give one error", async () => {
    const root = game(
      ["fix-platformer", "fix-audio", "fix-input"],
      [kitManifest("fix-platformer", {}), plugin("fix-input", "1.0.0")],
    );
    const platformer = kit("fix-platformer", () => ({
      camera: slot("camera"),
      audio: slot("audio"),
      input: slot("input"),
    }));

    const found = await outcome(root, [platformer()]);

    expect({ code: found.code, packages: found.packages, loads, ran }).toStrictEqual({
      code: CODE,
      packages: [
        absent("fix-camera", "fix-platformer", "modules.0.modules.camera"),
        absent("fix-audio", "fix-platformer", "modules.0.modules.audio", {
          kind: "not-installed",
          listed: "^1.0.0",
        }),
      ],
      loads: ["input"],
      ran: [],
    });
  });

  it("absence is read on disk", async () => {
    const failure = new Error("Cannot find package 'fix-camera'");
    const platformer = kit("fix-platformer", () => ({ camera: slot("camera", failure) }));

    const there = game(["fix-camera"], [plugin("fix-camera", "1.0.0")]);
    const broken = await outcome(there, [platformer()]);
    expect({ code: broken.code, loads }).toStrictEqual({ code: LOAD, loads: ["camera"] });
    expect(broken.cause).toBe(failure);
    // An absent sibling does not take over the error of a slot whose package is there.
    const beside = kit("fix-platformer", () => ({
      camera: slot("camera", failure),
      audio: slot("audio"),
    }));
    expect((await outcome(there, [beside()])).cause).toBe(failure);

    const gone = await outcome(game([]), [platformer()]);
    expect({ code: gone.code, cause: gone.cause, loads }).toStrictEqual({
      code: CODE,
      cause: undefined,
      loads: [],
    });
    expect(gone.lines.join("\n")).not.toMatch(/Cannot find|\n {4}at /);

    // A required peer of a kit of a kit, or of a listed kit with no `gwen.type`: no `load` either.
    const needs = { "fix-camera": "^1.0.0" };
    const brought = game(
      ["fix-world"],
      [kitManifest("fix-world", {}), kitManifest("fix-platformer", needs)],
    );
    const untyped = game(
      ["fix-platformer"],
      [{ name: "fix-platformer", version: "1.0.0", peerDependencies: needs }],
    );
    const world = kit("fix-world", () => ({ platformer }));
    for (const [root, top] of [
      [brought, world],
      [untyped, platformer],
    ] as const) {
      const found = await outcome(root, [top()]);
      expect({ ...found, loads }).toStrictEqual({
        code: CODE,
        cause: undefined,
        packages: [
          {
            package: "fix-camera",
            askedBy: "fix-platformer",
            range: "^1.0.0",
            optional: false,
            problem: { kind: "missing" },
          },
        ],
        lines: [`[GWEN] ${unlistedLine("fix-platformer", "fix-camera", "fix-platformer")}`],
        loads: [],
      });
    }
  });

  it("an unlisted slot package is missing", async () => {
    const root = game([], [plugin("fix-camera", "1.0.0"), library("fix-audio", "1.0.0")]);
    const platformer = kit("fix-platformer", () => ({
      camera: slot("camera"),
      audio: slot("audio"),
    }));

    const found = await outcome(root, [platformer()]);

    expect(found.packages).toStrictEqual([
      absent("fix-camera", "fix-platformer", "modules.0.modules.camera"),
      absent("fix-audio", "fix-platformer", "modules.0.modules.audio"),
    ]);
  });

  it("only a slot on at the end speaks", async () => {
    const root = game(
      ["fix-platformer", "fix-input"],
      [kitManifest("fix-platformer", {}), plugin("fix-input", "1.0.0")],
    );
    const platformer = kit("fix-platformer", () => ({ camera: slot("camera") }));
    const writer = kit("writer", () => ({
      platformer: changed(platformer, { camera: false }),
    }));
    // The writer is behind a `load`: the slot is on at the first read, off at the last one.
    const late = kit("late", () => ({
      writer: optionalModule(async () => writer, { package: "fix-input" }),
    }));
    const twice = kit("twice", () => ({ platformer, input: slot("input") }));
    const quiet = async (list: readonly (GwenModuleBare | GwenModuleCall)[]) => {
      const { code, packages } = await outcome(root, list);
      return { code, packages, loads };
    };
    const none = { code: "resolved", packages: [], loads: [] };

    expect({
      off: await quiet([changed(platformer, { camera: false })]),
      replaced: await quiet([changed(platformer, { camera: leaf("other") })]),
      offLater: await quiet([platformer(), late()]),
      library: await quiet([]),
      on: await quiet([platformer(), twice()]),
    }).toStrictEqual({
      off: none,
      replaced: none,
      offLater: none,
      library: none,
      on: {
        code: CODE,
        packages: [absent("fix-camera", "fix-platformer", "modules.0.modules.camera")],
        loads: ["input"],
      },
    });
  });

  it("the line turns the slot off", async () => {
    const root = game(
      ["@me/world", "fix-audio"],
      [kitManifest("@me/world", {}), kitManifest("@me/platformer", {})],
    );
    const platformer = kit("@me/platformer", () => ({
      camera: slot("camera"),
      audio: slot("audio"),
    }));
    const world = kit("@me/world", () => ({ platformer }));
    const off = (name: string) => `world({ modules: { platformer: { modules: { ${name} } } } })`;

    const found = await outcome(root, [world()]);

    expect(found.lines).toStrictEqual([
      `[GWEN] ${unlistedLine("@me/platformer", "fix-camera", "@me/platformer", off("camera: false"))}`,
      `"@me/platformer" needs "fix-audio", which is listed but not installed: run "pnpm install", or turn it off with \`${off("audio: false")}\`.`,
    ]);
    // The line the message gives is accepted.
    const slots = { platformer: { modules: { camera: false, audio: false } } };
    expect((await outcome(root, [changed(world, slots)])).code).toBe("resolved");

    // A required plugin has no such line, even when a slot holds it.
    const required = game(
      ["@me/platformer"],
      [kitManifest("@me/platformer", { "fix-camera": "^1.0.0" })],
    );
    const stopped = await outcome(required, [platformer()]);
    expect(stopped.lines).toStrictEqual([
      `[GWEN] ${unlistedLine("@me/platformer", "fix-camera", "@me/platformer")}`,
    ]);
  });

  it("a wrong version names the slot", async () => {
    const optional = { peerDependenciesMeta: { "fix-camera": { optional: true } } };
    const peers = { "fix-camera": "^2.0.0" };
    const listed = ["@me/platformer", "fix-camera", "fix-audio"];
    const installed = [
      kitManifest("@me/platformer", peers, optional),
      plugin("fix-camera", "1.0.0"),
      plugin("fix-audio", "1.0.0"),
    ];
    const root = game(listed, installed);
    const platformer = kit("@me/platformer", () => ({
      camera: slot("camera", new Error("wrong version")),
      audio: slot("audio", new Error("broken audio")),
    }));
    const issue = {
      package: "fix-camera",
      askedBy: "@me/platformer",
      range: "^2.0.0",
      optional: true,
      problem: { kind: "range", installed: "1.0.0" },
    };
    const line = `"@me/platformer" asks for "fix-camera" ^2.0.0, and 1.0.0 is installed: install a version in this range`;

    const on = await outcome(root, [changed(platformer, { audio: false })]);
    expect({ packages: on.packages, lines: on.lines, loads }).toStrictEqual({
      packages: [{ ...issue, at: "modules.0.modules.camera" }],
      lines: [
        `[GWEN] ${line}, or turn it off with \`platformer({ modules: { camera: false } })\`.`,
      ],
      loads: [],
    });

    // The `load` of another slot throws: the wrong package of a slot that is on still wins.
    const world = kit("@me/world", () => ({ platformer }));
    const under = game(
      ["@me/world", "fix-camera", "fix-audio"],
      [kitManifest("@me/world", {}), ...installed],
    );
    const nestedOff = "world({ modules: { platformer: { modules: { camera: false } } } })";
    for (const [folder, top, at, off] of [
      [root, platformer, "modules.0.modules.camera", "platformer({ modules: { camera: false } })"],
      [under, world, "modules.0.modules.platformer.modules.camera", nestedOff],
    ] as const) {
      const found = await outcome(folder, [top()]);
      expect({ packages: found.packages, lines: found.lines, loads }).toStrictEqual({
        packages: [{ ...issue, at }],
        lines: [`[GWEN] ${line}, or turn it off with \`${off}\`.`],
        loads: ["audio"],
      });
    }

    // Off or replaced: the error of the peer alone, and it still wins over a failing `load`.
    const today = { packages: [issue], lines: [`[GWEN] ${line}.`] };
    for (const camera of [false, leaf("other")] as const) {
      const found = await outcome(root, [changed(platformer, { camera })]);
      expect({ packages: found.packages, lines: found.lines }).toStrictEqual(today);
    }

    // Two copies, in a kit of a kit, with the same failing `load` beside.
    const base = tempFolder();
    const nested = manifest(path.join(base, "game"), {
      dependencies: { "@me/world": "^1.0.0", "fix-camera": "^1.0.0", "fix-audio": "^1.0.0" },
    });
    install(nested, kitManifest("@me/world", {}));
    install(nested, plugin("fix-camera", "1.0.0"));
    install(nested, plugin("fix-audio", "1.0.0"));
    const source = manifest(
      path.join(base, "kit"),
      kitManifest("@me/platformer", { "fix-camera": "*" }, optional),
    );
    install(source, plugin("fix-camera", "1.5.0"));
    link(source, modulesOf(nested, "@me/platformer"));
    const copies = await outcome(nested, [world()]);
    expect(copies.packages).toMatchObject([
      { at: "modules.0.modules.platformer.modules.camera", problem: { kind: "copies" } },
    ]);
    expect(copies.lines[0]).toContain(`keep only one, or turn it off with \`${nestedOff}\`.`);

    // A required peer stops before a local module or a slot loads.
    const required = game(listed, [kitManifest("@me/platformer", peers), ...installed.slice(1)]);
    writeFileIn(path.join(required, "src", "modules"), "broken.ts", 'import "fix-nowhere";\n');
    const stopped = await outcome(required, [platformer()]);
    expect({ packages: stopped.packages, loads }).toStrictEqual({
      packages: [{ ...issue, optional: false }],
      loads: [],
    });
  });

  it("no npm name, the package is named", async () => {
    const root = game([]);
    writeFileIn(
      path.join(root, "src", "modules"),
      "plain.ts",
      `export default {
        meta: {},
        modules: () => ({
          camera: { kind: "gwen:optional-slot", load: async () => 5, package: "fix-camera" },
        }),
        setup() {},
      };`,
    );
    const unpublished = kit("fix-unpublished", () => ({ audio: slot("audio") }));

    const found = await outcome(root, [unpublished()]);

    const local = "plain({ modules: { camera: false } })";
    const own = "fixUnpublished({ modules: { audio: false } })";
    expect(found.lines).toStrictEqual([
      `[GWEN] ${unlistedLine("fix-unpublished", "fix-audio", "fix-audio", own)}`,
      unlistedLine("local:plain", "fix-camera", "fix-camera", local),
    ]);
  });

  it("no package loads as before", async () => {
    const root = game([]);
    const cause = new Error("broken");
    const holds = kit("holds", () => unnamed("old", async () => leaf("old")));
    const throws = kit("throws", () =>
      unnamed("old", async () => {
        throw cause;
      }),
    );

    expect({ code: (await outcome(root, [holds()])).code, ran }).toStrictEqual({
      code: "resolved",
      ran: ["old", "holds"],
    });
    const failed = await outcome(root, [throws()]);
    expect(failed.code).toBe(LOAD);
    expect(failed.cause).toBe(cause);

    // A sibling slot that names its absent package gives the only entry.
    const mixed = kit("mixed", () => ({ holds, camera: slot("camera") }));
    const found = await outcome(root, [mixed()]);
    expect(found.packages).toStrictEqual([
      absent("fix-camera", "mixed", "modules.0.modules.camera"),
    ]);
  });
});
