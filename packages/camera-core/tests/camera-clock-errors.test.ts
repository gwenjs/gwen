// packages/camera-core/tests/camera-clock-errors.test.ts
/**
 * @file A `clock` that is not `"sim"` or `"real"` throws `CAMERA:INVALID_CLOCK` in dev. `"real"` in
 * a build without the feature `cameraRealClock` throws `CAMERA:FEATURE_DISABLED` in dev. Prod never
 * throws and reads `"sim"`. Three entry points: `useCamera`, `addCameraShake`, `setCameraClock`.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import type { GwenEngine } from "#gwen/core";
import { defineActor, useActor } from "#gwen/actor";
import { CameraShake } from "../src/components.js";
import { OrthographicCameraPrefab } from "../src/camera-prefabs.js";
import { addCameraShake } from "../src/engine-verbs.js";
import { useCamera } from "../src/use-camera.js";
import { addCamera, closeEngines, makeEngine, xAfterEachFrame } from "./helpers/camera-harness.js";
import { getCameraClock, setCameraClock } from "../src/clock.js";
import { invalidClock } from "./helpers/unchecked-clock.js";

afterEach(async () => {
  vi.unstubAllGlobals();
  await closeEngines();
});

const FEATURE_MESSAGE =
  'clock: "real" needs the build feature "cameraRealClock", which is off in this build. Set features.cameraRealClock = true in gwen.config.ts.';

let sequence = 0;

/** What a call threw: its code and message, or `undefined` when it returned. A `GwenError` message wraps the text of the error with its caller, hint and docs link. */
function thrownBy(call: () => unknown): { code: unknown; message: string } | undefined {
  try {
    call();
  } catch (error) {
    const code = typeof error === "object" && error !== null && "code" in error ? error.code : "";
    return { code, message: error instanceof Error ? error.message : String(error) };
  }
  return undefined;
}

/** The code is the one asked for and the message holds its text. */
function expectThrown(
  thrown: { code: unknown; message: string } | undefined,
  expected: { code: string; message: string },
): void {
  expect(thrown?.code).toBe(expected.code);
  expect(thrown?.message).toContain(expected.message);
}

/** A spawn of a camera actor made with `clock`, and the entities alive before it. */
async function spawnWith(engine: GwenEngine, clock: "sim" | "real") {
  sequence += 1;
  const Actor = defineActor(`ClockErrors${sequence}`, OrthographicCameraPrefab, () =>
    useCamera({ projection: "orthographic", viewport: "main", clock }),
  );
  await engine.use(Actor._plugin);
  const actor = engine.run(() => useActor(Actor));
  const before = engine.getStats().entityCount;
  let id;
  const thrown = thrownBy(() => {
    id = actor.spawn();
  });
  return { id, thrown, before, after: engine.getStats().entityCount };
}

/** The trauma of the shake of `id` after 10 frames under a hold: it moves only on the real clock. */
async function traumaHeld(engine: GwenEngine, id: Parameters<typeof addCameraShake>[1]) {
  const release = engine.time.holdSimulation("game");
  await xAfterEachFrame(engine, 10);
  release();
  return engine.getComponent(id, CameraShake)?.trauma;
}

describe("camera clock errors", () => {
  it("invalid clock: no entity, dev throws, prod sim", async () => {
    const engine = await makeEngine();
    const made = await spawnWith(engine, invalidClock("fast"));
    const camera = addCamera(engine);
    const shake = thrownBy(() =>
      addCameraShake(engine, camera, 1, { clock: invalidClock("fast") }),
    );
    const verb = thrownBy(() => setCameraClock(engine, camera, invalidClock("fast")));

    if (__GWEN_DEV__) {
      const expected = {
        code: "CAMERA:INVALID_CLOCK",
        message: 'clock must be "sim" or "real", got fast.',
      };
      expectThrown(made.thrown, expected);
      expect(made.after, "no entity is left behind").toBe(made.before);
      expectThrown(shake, expected);
      expect(engine.getComponent(camera, CameraShake)?.trauma, "nothing is stored").not.toBe(1);
      expectThrown(verb, expected);
    } else {
      expect([made.thrown, shake, verb]).toEqual([undefined, undefined, undefined]);
      expect(made.id === undefined ? "none" : getCameraClock(engine, made.id)).toBe("sim");
    }
    expect(getCameraClock(engine, camera)).toBe("sim");
  });

  it("flag off: dev throws, prod sim, three entry points", async () => {
    vi.stubGlobal("__GWEN_CAMERA_REAL_CLOCK__", false);
    const engine = await makeEngine();
    const made = await spawnWith(engine, "real");
    const camera = addCamera(engine, { shake: { trauma: 0, decay: 1 } });
    const shake = thrownBy(() => addCameraShake(engine, camera, 1, { clock: "real", decay: 1 }));
    const verb = thrownBy(() => setCameraClock(engine, camera, "real"));

    if (__GWEN_DEV__) {
      const expected = { code: "CAMERA:FEATURE_DISABLED", message: FEATURE_MESSAGE };
      expectThrown(made.thrown, expected);
      expect(made.after, "no entity is left behind").toBe(made.before);
      expectThrown(shake, expected);
      expectThrown(verb, expected);
    } else {
      expect([made.thrown, shake, verb]).toEqual([undefined, undefined, undefined]);
      expect(made.id === undefined ? "none" : getCameraClock(engine, made.id)).toBe("sim");
      // The shake stays on the clock of its camera: frozen under a hold.
      addCameraShake(engine, camera, 1, { clock: "real", decay: 1 });
      expect(await traumaHeld(engine, camera)).toBe(1);
    }
    expect(getCameraClock(engine, camera)).toBe("sim");
  });
});
