/**
 * @file A viewport that loses its last active camera warns once in dev: once per viewport and per
 * engine, only while the viewport still exists, never for a viewport that never had a camera.
 * Real engines, real scenes, real actors with `useCamera`, real `CameraCorePlugin`.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { createEngine } from "@gwenjs/core/node";
import type { GwenEngine } from "#gwen/core";
import { defineActor, useActor } from "#gwen/actor";
import { defineScene, onEnter } from "#gwen/scene";
import { CameraCorePlugin, OrthographicCameraPrefab, useCamera } from "@gwenjs/camera-core";
import { RenderHostPlugin, useViewportManager } from "@gwenjs/renderer-core";
import { runScenes } from "./fixtures/scene-driver/index";

const REGION = { x: 0, y: 0, width: 0.5, height: 1 };
const HINT =
  "Call use2DCamera() or use3DCamera() in the scene, or ignore this for a scene with no world (a menu). Listen to camera:deactivate to react.";

const message = (id: string): string =>
  `Viewport "${id}" has no active camera any more: the scene that is shown made none. 2D layers fall back to world (0, 0) at the centre with zoom 1; a 3D surface draws nothing.`;

const engines: GwenEngine[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  const stops = await Promise.allSettled(engines.splice(0).map((engine) => engine.stop()));
  const failed = stops.find((stop) => stop.status === "rejected");
  if (failed) throw failed.reason;
});

const MainCamera = defineActor("SleepWarnMainCamera", OrthographicCameraPrefab, () => {
  useCamera({ projection: "orthographic", viewport: "main" });
});
const MinimapCamera = defineActor("SleepWarnMinimapCamera", OrthographicCameraPrefab, () => {
  useCamera({ projection: "orthographic", viewport: "minimap" });
});
const SideCamera = defineActor("SleepWarnSideCamera", OrthographicCameraPrefab, () => {
  useCamera({ projection: "orthographic", viewport: "side" });
});

/** What scene A holds: `main` always, then a camera on `minimap` or on `side`, a viewport it owns. */
type Cameras = "main" | "main and minimap" | "main and side";

const sceneA = (cameras: Cameras) =>
  defineScene("A", () => {
    if (cameras === "main and side") useViewportManager().set("side", REGION);
    const main = useActor(MainCamera);
    const minimap = cameras === "main and minimap" ? useActor(MinimapCamera) : null;
    const side = cameras === "main and side" ? useActor(SideCamera) : null;
    onEnter(() => {
      main.spawn();
      minimap?.spawn();
      side?.spawn();
    });
  });
/** Scene B: no camera. */
const sceneB = defineScene("B", () => {});

/** A started engine in scene A. `minimap` and `hud` are viewports of the engine; `hud` never gets a camera. */
async function boot(cameras: Cameras): Promise<GwenEngine> {
  const engine = await createEngine({ maxEntities: 32 });
  engines.push(engine);
  await engine.use(RenderHostPlugin());
  await engine.use(CameraCorePlugin());
  await engine.use(MainCamera._plugin);
  await engine.use(MinimapCamera._plugin);
  await engine.use(SideCamera._plugin);
  engine.inject("viewportManager").set("minimap", REGION);
  engine.inject("viewportManager").set("hud", REGION);
  await engine.startExternal();
  await runScenes(engine, [sceneA(cameras), sceneB], "A");
  return engine;
}

async function show(engine: GwenEngine, scene: "A" | "B"): Promise<void> {
  await engine.inject("scenes").replace(scene);
  await engine.advance(0.016);
  await engine.advance(0.016);
}

/** The warnings of `engine`, as `[message, payload]`, sorted by message. */
function warned(spy: { mock: { calls: unknown[][] } }): unknown[][] {
  return [...spy.mock.calls].sort((a, b) => String(a[0]).localeCompare(String(b[0])));
}

describe("CAMERA:NO_ACTIVE_CAMERA", () => {
  it("A then B then A then B warns once with the exact message, code and hint", async () => {
    const engine = await boot("main");
    const warn = vi.spyOn(engine.logger, "warn");
    await engine.advance(0.016);
    expect(warn).not.toHaveBeenCalled();

    await show(engine, "B");
    await show(engine, "A");
    await show(engine, "B");

    expect(warn.mock.calls).toEqual([
      [message("main"), { code: "CAMERA:NO_ACTIVE_CAMERA", hint: HINT }],
    ]);
  });

  it("two viewports warn once each and a viewport with no camera ever stays silent", async () => {
    const engine = await boot("main and minimap");
    const warn = vi.spyOn(engine.logger, "warn");
    await engine.advance(0.016);

    await show(engine, "B");
    await show(engine, "A");
    await show(engine, "B");

    expect(warned(warn)).toEqual(
      [
        [message("main"), { code: "CAMERA:NO_ACTIVE_CAMERA", hint: HINT }],
        [message("minimap"), { code: "CAMERA:NO_ACTIVE_CAMERA", hint: HINT }],
      ].sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    );
  });

  it("a second engine warns once of its own", async () => {
    const first = await boot("main");
    const second = await boot("main");
    const firstWarn = vi.spyOn(first.logger, "warn");
    const secondWarn = vi.spyOn(second.logger, "warn");
    await first.advance(0.016);
    await second.advance(0.016);

    await show(first, "B");
    await show(second, "B");
    await show(first, "A");
    await show(first, "B");
    await show(second, "A");
    await show(second, "B");

    expect({ first: firstWarn.mock.calls.length, second: secondWarn.mock.calls.length }).toEqual({
      first: 1,
      second: 1,
    });
  });

  it("a scene viewport removed with its camera logs nothing and main still warns once", async () => {
    const engine = await boot("main and side");
    const warn = vi.spyOn(engine.logger, "warn");
    const deactivated: string[] = [];
    engine.hooks.hook("camera:deactivate", (payload) => void deactivated.push(payload.viewportId));
    await engine.advance(0.016);
    expect(engine.inject("viewportManager").get("side")).not.toBeUndefined();

    await show(engine, "B");

    expect({
      sideKept: engine.inject("viewportManager").get("side") !== undefined,
      deactivated: [...deactivated].sort(),
      warned: warn.mock.calls.map((call) => call[0]),
    }).toEqual({
      sideKept: false,
      deactivated: ["main", "side"],
      warned: [message("main")],
    });
  });
});
