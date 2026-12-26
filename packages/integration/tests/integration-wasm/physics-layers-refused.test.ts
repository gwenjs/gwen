/**
 * The `layers` option of both physics plugins is refused, at a build and at `engine.use`.
 * The `dev` and `prod` projects of vitest.wasm.config.ts both run this file.
 */
import { describe, expect, it } from "vitest";
import { GwenApp, GwenAppConfigError, type ResolvedGwenConfig } from "@gwenjs/app/resolve";
import { GwenPluginOptionsError, type GwenPlugin } from "#gwen/core";
import { createRealEngine } from "@gwenjs/core/testing";
import { Physics2DPlugin } from "@gwenjs/physics2d";
import physics2d from "@gwenjs/physics2d/module";
import { Physics3DPlugin } from "@gwenjs/physics3d";
import physics3d from "@gwenjs/physics3d/module";
import { resolveConfigOf } from "../resolve-config";

/** Each value of `layers` a game can leave behind, the empty ones included. */
const VALUES: readonly unknown[] = [{ a: 0 }, {}, null];

/** Options with a `layers`, as plain JavaScript or an older config gives them. */
const withLayers = (layers: unknown) => ({ maxEntities: 32, layers });

type Declared = ResolvedGwenConfig["modules"][number];

/** The paths a build of `declared` refuses, and whether its message names the cure. */
async function buildRefusal(declared: Declared) {
  const resolved = { ...(await resolveConfigOf({})), modules: [declared] };
  try {
    await new GwenApp().setupModules(resolved);
  } catch (error) {
    if (!(error instanceof GwenAppConfigError)) throw error;
    const paths = error.issues.map((issue) => issue.path);
    return { paths, named: error.message.includes("defineCollisions") };
  }
  return { paths: [], named: false };
}

/** The code and the paths `engine.use` rejects `plugin` with, on a new engine of `variant`. */
async function useRefusal(variant: "physics2d" | "physics3d", plugin: GwenPlugin) {
  const handle = await createRealEngine({ variant, maxEntities: 32 });
  try {
    await handle.engine.use(plugin);
    const installed = handle.engine.tryInject(variant) !== undefined;
    return { code: "", paths: [], named: false, installed };
  } catch (error) {
    if (!(error instanceof GwenPluginOptionsError)) throw error;
    const paths = error.issues.map((issue) => issue.path);
    const named = error.message.includes("defineCollisions");
    const installed = handle.engine.tryInject(variant) !== undefined;
    return { code: error.code, paths, named, installed };
  } finally {
    await handle.dispose();
  }
}

const BUILD_REFUSED = { paths: ["modules.0.layers"], named: true };
const BUILD_PASSES = { paths: [], named: false };
const USE_REFUSED = {
  code: "CORE:PLUGIN_OPTIONS_INVALID",
  paths: ["layers"],
  named: true,
  installed: false,
};
const USE_PASSES = { code: "", paths: [], named: false, installed: true };

describe("the layers option is refused", () => {
  it("a 2D build refuses layers and names defineCollisions", async () => {
    for (const value of VALUES) {
      expect(await buildRefusal(physics2d(withLayers(value))), JSON.stringify(value)).toEqual(
        BUILD_REFUSED,
      );
    }
    expect(await buildRefusal(physics2d(withLayers(undefined)))).toEqual(BUILD_PASSES);
  });

  it("a 3D build refuses layers and names defineCollisions", async () => {
    for (const value of VALUES) {
      expect(await buildRefusal(physics3d(withLayers(value))), JSON.stringify(value)).toEqual(
        BUILD_REFUSED,
      );
    }
    expect(await buildRefusal(physics3d(withLayers(undefined)))).toEqual(BUILD_PASSES);
  });

  it("engine.use refuses layers of the 2D plugin", async () => {
    for (const value of VALUES) {
      const plugin = Physics2DPlugin(withLayers(value));
      expect(await useRefusal("physics2d", plugin), JSON.stringify(value)).toEqual(USE_REFUSED);
    }
    const plugin = Physics2DPlugin(withLayers(undefined));
    expect(await useRefusal("physics2d", plugin)).toEqual(USE_PASSES);
  });

  it("engine.use refuses layers of the 3D plugin", async () => {
    for (const value of VALUES) {
      const plugin = Physics3DPlugin(withLayers(value));
      expect(await useRefusal("physics3d", plugin), JSON.stringify(value)).toEqual(USE_REFUSED);
    }
    const plugin = Physics3DPlugin(withLayers(undefined));
    expect(await useRefusal("physics3d", plugin)).toEqual(USE_PASSES);
  });
});
