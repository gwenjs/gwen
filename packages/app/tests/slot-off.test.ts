/**
 * @file Who turned an optional slot off (#2062): `offBy`, from a real `setupModules` and from
 * `inspect`, with the same answer asserted from both.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  defineGwenModule,
  optionalModule,
  type GwenBroughtModules,
  type GwenModuleBare,
  type GwenModuleCall,
  type GwenModuleFactory,
} from "@gwenjs/kit/module";
import type { GwenSlotOverrides } from "@gwenjs/schema";
import { describe, expect, it } from "vitest";
import { GwenApp } from "../src/app.js";
import { resolveLoadedConfig } from "../src/config.js";

type Entry = GwenModuleCall | GwenModuleBare;

/** The folder of `@gwenjs/app`: it lists `@gwenjs/kit` and has it installed. */
const ROOT = fileURLToPath(new URL("..", import.meta.url));

const camera = defineGwenModule({ meta: { name: "camera" }, setup() {} });

function kit(name: string, brings: () => GwenBroughtModules) {
  return defineGwenModule({ meta: { name }, modules: brings, setup() {} });
}

function slot(from = "@gwenjs/kit") {
  return optionalModule(async () => camera(), { package: from });
}

/** The call of `module` with the key `modules`. */
function changed(module: GwenModuleBare, modules: GwenSlotOverrides): GwenModuleCall {
  return { ...module(), modules };
}

const platformer = kit("platformer", () => ({ camera: slot() }));
/** Brings `platformer` and writes nothing. */
const world = kit("world", () => ({ platformer: platformer() }));
/** Brings `platformer` and turns its camera off. */
const muting = kit("world", () => ({ platformer: changed(platformer, { camera: false }) }));
/** The write of the slot `camera` of `platformer`, from the slot `platformer` above it. */
const OFF: GwenSlotOverrides = { platformer: { modules: { camera: false } } };

const config = (modules: readonly Entry[]) =>
  resolveLoadedConfig({ localModulesDir: false, modules: [...modules] });

/** The optional slots of a game, as `inspect` and as a set-up app give them. */
async function slots(modules: readonly Entry[]) {
  const app = new GwenApp();
  const inspected = await app.inspect(config(modules), { root: ROOT });
  await app.setupModules(config(modules), { root: ROOT });
  return { built: app.optionalSlots, inspected: inspected.optionalSlots };
}

/** The slot `camera` of `platformer`, off, as both readings must give it. */
function both(at: string, offBy: object) {
  const off = { at, package: "@gwenjs/kit", askedBy: "platformer", state: "off", offBy };
  return { built: [off], inspected: [off] };
}

const game = (at: string) => ({ from: "game", at });
const from = (module: string, at: string) => ({ from: "module", module, at });

describe("offBy says who turned an optional slot off", () => {
  it("offBy names the game", async () => {
    const direct = "modules.0.modules.camera";
    const through = "modules.1.modules.platformer.modules.camera";

    const listed = await slots([changed(platformer, { camera: false })]);
    const nested = await slots([platformer(), changed(world, OFF)]);

    expect(listed).toStrictEqual(both(direct, game(direct)));
    expect(nested).toStrictEqual(both(direct, game(through)));
  });

  it("offBy names the kit", async () => {
    const at = "modules.0.modules.platformer.modules.camera";

    expect(await slots([muting()])).toStrictEqual(both(at, from("world", at)));
  });

  it("offBy names the kit above", async () => {
    const at = "modules.0.modules.world.modules.platformer.modules.camera";
    const over = (below: GwenModuleBare) => kit("universe", () => ({ world: changed(below, OFF) }));

    const alone = await slots([over(world)()]);
    const too = await slots([over(muting)()]);

    expect(alone).toStrictEqual(both(at, from("universe", at)));
    expect(too).toStrictEqual(both(at, from("universe", at)));
  });

  it("offBy names the game over a kit", async () => {
    const at = "modules.0.modules.platformer.modules.camera";

    expect(await slots([changed(muting, OFF)])).toStrictEqual(both(at, game(at)));
  });

  it("a false holds while a module reaches itself", async () => {
    const back = "modules.0.modules.b.modules.back";
    // Until `d` mutes `a`, a read holds the cycle `a`, `b`, `a`. The mute then removes it.
    const a: GwenModuleFactory<{ mute?: boolean }, GwenBroughtModules> = defineGwenModule({
      meta: { name: "a" },
      modules: ({ mute }: { mute?: boolean }): GwenBroughtModules => ({
        b: mute === true ? changed(b, { back: false }) : b(),
      }),
      setup() {},
    });
    const b: GwenModuleBare = kit("b", () => ({
      back: optionalModule(async () => a(), { package: "@gwenjs/kit" }),
    }));
    const d = kit("d", () => ({ a: a({ mute: true }) }));
    const e = kit("e", () => ({
      d: optionalModule(async () => d(), { package: "@gwenjs/kit" }),
    }));
    const app = new GwenApp();

    const inspected = await app.inspect(config([a(), e()]), { root: ROOT });
    expect(inspected.issues).toStrictEqual([]);
    await app.setupModules(config([a(), e()]), { root: ROOT });

    const off = {
      at: back,
      package: "@gwenjs/kit",
      askedBy: "b",
      state: "off",
      offBy: from("a", back),
    };
    expect(inspected.optionalSlots).toContainEqual(off);
    expect(app.optionalSlots).toStrictEqual(inspected.optionalSlots);
    expect(app.modules.map(({ name }) => name).sort()).toStrictEqual(["a", "b", "d", "e"]);
  });

  it("no offBy unless off", async () => {
    const app = new GwenApp();
    expect(app.optionalSlots).toStrictEqual([]);
    const entry = (state: string, from: string) => ({
      at: "modules.0.modules.camera",
      package: from,
      askedBy: "platformer",
      state,
    });

    await app.setupModules(config([platformer()]), { root: ROOT });
    const absent = kit("platformer", () => ({ camera: slot("fix-absent") }));
    const missing = await app.inspect(config([absent()]), { root: ROOT });
    const on = await app.inspect(config([platformer()]), { root: ROOT });

    expect(app.optionalSlots).toStrictEqual([entry("on", "@gwenjs/kit")]);
    expect(app.optionalSlots).not.toBe(app.optionalSlots);
    expect(on.optionalSlots).toStrictEqual([entry("on", "@gwenjs/kit")]);
    expect(missing.optionalSlots).toStrictEqual([entry("missing", "fix-absent")]);
  });

  it("the README names offBy", () => {
    const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
    const line = readme.split("\n").find((each) => each.includes("`optionalSlots`"));

    expect(line).toContain("`offBy`");
  });
});
