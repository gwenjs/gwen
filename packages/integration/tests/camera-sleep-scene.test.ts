/**
 * @file A keepAlive scene asleep under a pushed scene shows no camera, and wakes with its pose.
 * Real engine, real scenes, real actors with `useCamera`, real `CameraCorePlugin`.
 *
 * One test carries A1 to A4 (the scene stack is one story). Which assertion carries which line:
 * - A1: under House, `get("main")` reads x 5000; the Menu warning is logged once. On the base only
 *   the Menu warning assertion is red: core dormancy alone already hides the Town camera.
 * - A2: under Menu, `get("main")` is undefined and `camera:deactivate` fired once for `main`.
 * - A3: after `back()` the Town camera reads x 94, over two rounds.
 * - A4: camera-core exports no `getSleepingCameras` and its `src` has no `asleep` set.
 */
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createEngine } from "@gwenjs/core/node";
import type { GwenEngine } from "#gwen/core";
import { defineActor, useActor } from "#gwen/actor";
import { defineScene, onEnter } from "#gwen/scene";
import * as cameraCore from "@gwenjs/camera-core";
import { CameraCorePlugin, OrthographicCameraPrefab, useCamera } from "@gwenjs/camera-core";
import { RenderHostPlugin } from "@gwenjs/renderer-core";
import { runScenes } from "./fixtures/scene-driver/index";

const engines: GwenEngine[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  const stops = await Promise.allSettled(engines.splice(0).map((engine) => engine.stop()));
  const failed = stops.find((stop) => stop.status === "rejected");
  if (failed) throw failed.reason;
});

/** A camera on `main` at `x`. */
function cameraAt(name: string, x: number) {
  return defineActor(name, OrthographicCameraPrefab, () => {
    useCamera({ projection: "orthographic", viewport: "main" }).setPosition(x, 0);
  });
}

const srcDir = fileURLToPath(new URL("../../camera-core/src/", import.meta.url));

describe("a keepAlive scene asleep under a pushed scene", () => {
  it("Town sleeps under House, wakes with its pose, and Menu loses the camera with one warning", async () => {
    const TownCamera = cameraAt("SleepSceneTownCamera", 94);
    const HouseCamera = cameraAt("SleepSceneHouseCamera", 5000);
    const engine = await createEngine({ maxEntities: 32 });
    engines.push(engine);
    await engine.use(RenderHostPlugin());
    await engine.use(CameraCorePlugin());
    await engine.use(TownCamera._plugin);
    await engine.use(HouseCamera._plugin);
    await engine.startExternal();
    const warn = vi.spyOn(engine.logger, "warn");
    const deactivated: { viewportId: string }[] = [];
    engine.hooks.hook("camera:deactivate", (payload) => void deactivated.push({ ...payload }));
    await runScenes(
      engine,
      [
        defineScene(
          "Town",
          () => {
            const camera = useActor(TownCamera);
            onEnter((_params, info) => {
              if (info?.fresh === true) camera.spawn();
            });
          },
          { keepAlive: true },
        ),
        defineScene("House", () => {
          const camera = useActor(HouseCamera);
          onEnter(() => void camera.spawn());
        }),
        defineScene("Menu", () => {}),
      ],
      "Town",
    );
    const scenes = engine.inject("scenes");
    const mainX = async (): Promise<number | undefined> => {
      await engine.advance(0.016);
      await engine.advance(0.016);
      return engine.inject("cameraManager").get("main")?.worldTransform.position.x;
    };
    const first = await mainX();

    const underHouse: (number | undefined)[] = [];
    const afterBack: (number | undefined)[] = [];
    for (let round = 0; round < 2; round += 1) {
      await scenes.push("House");
      underHouse.push(await mainX());
      await scenes.back();
      afterBack.push(await mainX());
    }
    expect(warn).not.toHaveBeenCalled();
    await scenes.push("Menu");
    const underMenu = await mainX();

    // A1: House shows its own camera.
    expect({ first, underHouse }).toEqual({ first: 94, underHouse: [5000, 5000] });
    // A3: Town wakes with its pose, in both rounds.
    expect(afterBack).toEqual([94, 94]);
    // A2: Menu has no camera: no state for `main`, one deactivate.
    expect(underMenu).toBeUndefined();
    expect(deactivated).toEqual([{ viewportId: "main" }]);
    // A1 (Menu): one warning, with the code of the table.
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[1]).toMatchObject({ code: "CAMERA:NO_ACTIVE_CAMERA" });
    // A4: core dormancy is enough, camera-core keeps no list of sleeping cameras.
    const asleep = readdirSync(srcDir)
      .filter((file) => file.endsWith(".ts"))
      .filter((file) => /\basleep\b/.test(readFileSync(srcDir + file, "utf8")));
    expect({ exported: Object.keys(cameraCore).includes("getSleepingCameras"), asleep }).toEqual({
      exported: false,
      asleep: [],
    });
  });
});
