// packages/camera-core/tests/camera-follow-verbs.test.ts
/**
 * @file `setCameraFollow`, `clearCameraFollow` and `getCameraFollow`: a camera follows the
 * transform of a target through three engine verbs, and a bad call throws before it writes.
 *
 * Real engine, real `CameraSystem`, real `advance`. The verbs are reached by name through
 * `tests/helpers/follow-verbs.ts` (`Reflect.get`), so an absent export fails an assertion. The
 * error classes are read by `code` and `message`, never imported. The state read is what the
 * renderer reads: `cameraManager.get(viewport).worldTransform`.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { createEngine } from "@gwenjs/core/node";
import { unpackEntityId, type GwenEngine } from "@gwenjs/core";
import { createEntityId, type EntityId } from "@gwenjs/schema";
import { RenderHostPlugin } from "@gwenjs/renderer-core";
import { Camera, CameraPath, FollowTarget } from "../src/components.js";
import { CameraSystem } from "../src/camera-system.js";
import { getCameraPath, setCameraPath } from "../src/engine-verbs.js";
import { makeTargets } from "./helpers/follow-target.js";
import { recordFollowLost } from "./helpers/follow-lost.js";
import {
  addCamera,
  clearFollow,
  clearFollowError,
  codeOf,
  followOf,
  messageOf,
  pushed,
  setFollow,
  setFollowError,
  verb,
} from "./helpers/follow-verbs.js";

const MAX_ENTITIES = 100;
const openEngines: GwenEngine[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  while (openEngines.length > 0) await openEngines.pop()?.stop();
});

/** A real engine with the camera system and two viewports, stopped in `afterEach`. */
async function makeEngine(): Promise<GwenEngine> {
  const engine = await createEngine({ maxEntities: MAX_ENTITIES });
  openEngines.push(engine);
  await engine.use(RenderHostPlugin());
  for (const name of ["main", "minimap"]) {
    engine.inject("viewportManager").set(name, { x: 0, y: 0, width: 1, height: 1 });
  }
  await engine.use(CameraSystem());
  return engine;
}

/** An engine and the 2D targets a camera follows in it. */
async function makeScene() {
  const engine = await makeEngine();
  return { engine, flat: await makeTargets(engine, "2d") };
}

async function advance(engine: GwenEngine, frames: number): Promise<void> {
  for (let frame = 0; frame < frames; frame += 1) await engine.advance(0.016);
}

/** Both engines advance one frame at a time, in turn: neither runs ahead of the other. */
async function advanceBoth(first: GwenEngine, second: GwenEngine, frames: number): Promise<void> {
  for (let frame = 0; frame < frames; frame += 1) {
    await first.advance(0.016);
    await second.advance(0.016);
  }
}

/** A live entity that holds a `Camera` and no transform: a camera is not a transform. */
function cameraOnly(engine: GwenEngine): EntityId {
  const id = engine.createEntity();
  engine.addComponent(id, Camera, { x: 100, y: 100 });
  return id;
}

const NOT_A_CAMERA = (verbName: string, id: EntityId): string =>
  `${verbName}: entity ${String(id)} is not a live camera (it is destroyed or has no Camera component).`;

/** The message core gives for a read of per-engine state after `engine.stop()`. */
function disposedMessage(): string {
  const what = "[createEngineLocal().get()] Cannot create a per-engine value after engine.stop().";
  const fix = "\nFix: Read it with peek(), or create a new engine.";
  const see =
    "\nSee https://gwenjs.github.io/gwen/api/errors#core-engine-disposed (CORE:ENGINE_DISPOSED)";
  return `${what}${__GWEN_DEV__ ? fix : ""}${see}`;
}

describe("setCameraFollow — the follow starts at the call", () => {
  it("setCameraFollow makes a camera follow the 2D transform of its target from the first frame", async () => {
    const { engine, flat } = await makeScene();
    const target = flat.spawn(100, 200, 0, false); // not primed: only the verb asks for its reads
    const camera = addCamera(engine);

    setFollow(engine, camera, target, { lerp: 1 });
    await engine.advance(0.016);

    expect(pushed(engine)).toMatchObject({ x: 100, y: 200 });
  });

  it('setCameraFollow on a perspective camera follows the 3D transform and source "2d" overrides it', async () => {
    const { engine, flat } = await makeScene();
    const deep = await makeTargets(engine, "3d");
    const target3D = deep.spawn(10, 20, 30);
    const target2D = flat.spawn(100, 200);
    const reads3D = addCamera(engine, { projectionType: 1, viewport: "main" });
    const reads2D = addCamera(engine, { projectionType: 1, viewport: "minimap", z: 50 });

    setFollow(engine, reads3D, target3D, { lerp: 1 });
    setFollow(engine, reads2D, target2D, { lerp: 1, source: "2d" });
    await engine.advance(0.016);

    expect(pushed(engine, "main")).toMatchObject({ x: 10, y: 20, z: 30 });
    expect(pushed(engine, "minimap")).toMatchObject({ x: 100, y: 200, z: 0 });
  });
});

describe("getCameraFollow", () => {
  it("getCameraFollow returns the target, the lerp, the offset and the source the camera reads", async () => {
    const { engine, flat } = await makeScene();
    const deep = await makeTargets(engine, "3d");
    const target2D = flat.spawn(1);
    const target3D = deep.spawn(2);
    const ortho = addCamera(engine, { viewport: "main" });
    const perspective = addCamera(engine, { projectionType: 1, viewport: "minimap" });
    const forced = addCamera(engine, { viewport: "minimap" });
    const echoed = addCamera(engine, { viewport: "main" });

    setFollow(engine, ortho, target2D);
    setFollow(engine, perspective, target3D);
    setFollow(engine, forced, target3D, { source: "3d" });
    setFollow(engine, echoed, target2D, { lerp: 0.5, offset: { x: 1, y: 2, z: 3 } });

    const orthoFollow = followOf(engine, ortho);
    expect(orthoFollow?.targetId).toBe(target2D);
    expect(orthoFollow?.lerp).toBeCloseTo(0.1, 5); // the default, stored as an f32
    expect(orthoFollow?.offset).toEqual({ x: 0, y: 0, z: 0 });
    expect(orthoFollow?.source).toBe("2d");
    expect(followOf(engine, perspective)?.source).toBe("3d");
    expect(followOf(engine, forced)?.source).toBe("3d");
    expect(followOf(engine, echoed)?.lerp).toBeCloseTo(0.5, 5);
    expect(followOf(engine, echoed)?.offset).toEqual({ x: 1, y: 2, z: 3 });
  });

  it("getCameraFollow returns undefined before any follow, after clearCameraFollow, for the empty reference and for an entity that is not a camera", async () => {
    const { engine, flat } = await makeScene();
    const target = flat.spawn(100);
    const bare = addCamera(engine);
    const cleared = addCamera(engine, { viewport: "minimap" });
    setFollow(engine, cleared, target);
    expect(followOf(engine, cleared)?.targetId).toBe(target); // the follow is there to be cleared
    clearFollow(engine, cleared);
    const empty = addCamera(engine);
    engine.addComponent(empty, FollowTarget, { lerp: 1 }); // no entityId: the empty reference
    const dead = addCamera(engine, { viewport: "minimap" });
    setFollow(engine, dead, target);
    engine.destroyEntity(dead);

    expect(followOf(engine, bare)).toBeUndefined();
    expect(followOf(engine, cleared)).toBeUndefined();
    expect(followOf(engine, empty)).toBeUndefined();
    expect(followOf(engine, flat.spawn(5))).toBeUndefined();
    expect(followOf(engine, dead)).toBeUndefined();
  });
});

describe("clearCameraFollow", () => {
  it("clearCameraFollow stops the follow and keeps the camera where it is", async () => {
    const { engine, flat } = await makeScene();
    const target = flat.spawn(100);
    const camera = addCamera(engine);
    setFollow(engine, camera, target, { lerp: 1 });
    await advance(engine, 2);
    expect(pushed(engine)?.x).toBeCloseTo(100);

    clearFollow(engine, camera);
    flat.move(target, 500);
    await advance(engine, 3);

    expect(pushed(engine)?.x).toBeCloseTo(100);
  });

  it("clearCameraFollow throws CAMERA:NOT_A_CAMERA for a destroyed id and does nothing for a camera with no follow", async () => {
    const { engine } = await makeScene();
    const dead = addCamera(engine, { viewport: "minimap" });
    engine.destroyEntity(dead);
    const bare = addCamera(engine, { x: 7 });
    const plain = engine.createEntity(); // alive, no Camera

    const thrown = clearFollowError(engine, dead);
    expect(codeOf(thrown)).toBe("CAMERA:NOT_A_CAMERA");
    expect(messageOf(thrown)).toContain(NOT_A_CAMERA("clearCameraFollow", dead));
    const plainThrown = clearFollowError(engine, plain);
    expect(codeOf(plainThrown)).toBe("CAMERA:NOT_A_CAMERA");
    expect(messageOf(plainThrown)).toContain(NOT_A_CAMERA("clearCameraFollow", plain));

    clearFollow(engine, bare);
    await advance(engine, 2);
    expect(pushed(engine)?.x).toBeCloseTo(7);
  });
});

describe("setCameraFollow — a second call and the stored path", () => {
  it("setCameraFollow called again replaces every field of the first call", async () => {
    const { engine, flat } = await makeScene();
    const deep = await makeTargets(engine, "3d");
    const first = flat.spawn(10);
    const second = deep.spawn(200);
    const camera = addCamera(engine, { projectionType: 1 });
    setFollow(engine, camera, first, { source: "2d", lerp: 0.5, offset: { x: 10, y: 20, z: 30 } });
    expect(followOf(engine, camera)?.offset).toEqual({ x: 10, y: 20, z: 30 }); // the first call is there

    setFollow(engine, camera, second); // every option omitted: back to the defaults

    const replaced = followOf(engine, camera);
    expect(replaced?.targetId).toBe(second);
    expect(replaced?.lerp).toBeCloseTo(0.1, 5);
    expect(replaced?.offset).toEqual({ x: 0, y: 0, z: 0 });
    expect(replaced?.source).toBe("3d");
  });

  it("setCameraFollow drops the stored path and the CameraPath component of the camera", async () => {
    const { engine, flat } = await makeScene();
    const camera = addCamera(engine);
    setCameraPath(engine, camera, {
      waypoints: [{ position: { x: 50, y: 0, z: 0 }, duration: 1 }],
      opts: {},
      elapsed: 0,
    });
    engine.addComponent(camera, CameraPath, { index: 0, progress: 0 });
    expect(engine.hasComponent(camera, CameraPath)).toBe(true); // the path is there to be dropped

    setFollow(engine, camera, flat.spawn(100));

    expect(getCameraPath(engine, camera)).toBeUndefined();
    expect(engine.hasComponent(camera, CameraPath)).toBe(false);
  });
});

describe("setCameraFollow — a target that is not alive", () => {
  const DEAD_TARGETS = [
    { case: "a destroyed target" },
    { case: "a recycled slot" },
    { case: "an index that was never allocated" },
  ] as const;

  it.each(DEAD_TARGETS)(
    "setCameraFollow throws CAMERA:FOLLOW_TARGET_DEAD for $case",
    async ({ case: kind }) => {
      const { engine, flat } = await makeScene();
      const camera = addCamera(engine);
      let target: EntityId;
      if (kind === "an index that was never allocated") {
        target = createEntityId(MAX_ENTITIES, 0); // one past the table
      } else {
        target = flat.spawn(100);
        flat.despawn(target);
        if (kind === "a recycled slot") {
          const reused = flat.spawn(300);
          expect(unpackEntityId(reused).index).toBe(unpackEntityId(target).index);
        }
      }
      expect(engine.isAlive(target)).toBe(false);

      const thrown = setFollowError(engine, camera, target);

      expect(codeOf(thrown)).toBe("CAMERA:FOLLOW_TARGET_DEAD");
      expect(messageOf(thrown)).toContain(
        `Cannot follow entity ${String(target)}: it is not alive.`,
      );
      expect(followOf(engine, camera)).toBeUndefined(); // nothing written
    },
  );
});

describe("setCameraFollow — the errors at the call", () => {
  it("setCameraFollow throws CAMERA:FOLLOW_TARGET_NO_TRANSFORM for a live entity with no transform of the wanted kind", async () => {
    const { engine, flat } = await makeScene();
    const ortho = addCamera(engine);
    const perspective = addCamera(engine, { projectionType: 1, viewport: "minimap" });
    const noTransform = cameraOnly(engine);
    const only2D = flat.spawn(100);

    const orthoThrown = setFollowError(engine, ortho, noTransform);
    const perspectiveThrown = setFollowError(engine, perspective, only2D);

    expect(codeOf(orthoThrown)).toBe("CAMERA:FOLLOW_TARGET_NO_TRANSFORM");
    expect(messageOf(orthoThrown)).toContain(
      `Camera ${String(ortho)} cannot follow entity ${String(noTransform)}: it has no 2D transform.`,
    );
    expect(codeOf(perspectiveThrown)).toBe("CAMERA:FOLLOW_TARGET_NO_TRANSFORM");
    expect(messageOf(perspectiveThrown)).toContain(
      `Camera ${String(perspective)} cannot follow entity ${String(only2D)}: it has no 3D transform.`,
    );
    expect(followOf(engine, ortho)).toBeUndefined(); // nothing written
    expect(followOf(engine, perspective)).toBeUndefined();
  });

  it("setCameraFollow throws CAMERA:NOT_A_CAMERA for a destroyed id and for an entity with no Camera", async () => {
    const { engine, flat } = await makeScene();
    const target = flat.spawn(100);
    const dead = addCamera(engine);
    engine.destroyEntity(dead);
    const plain = engine.createEntity();

    const deadThrown = setFollowError(engine, dead, target);
    const plainThrown = setFollowError(engine, plain, target);

    expect(codeOf(deadThrown)).toBe("CAMERA:NOT_A_CAMERA");
    expect(messageOf(deadThrown)).toContain(NOT_A_CAMERA("setCameraFollow", dead));
    expect(codeOf(plainThrown)).toBe("CAMERA:NOT_A_CAMERA");
    expect(messageOf(plainThrown)).toContain(NOT_A_CAMERA("setCameraFollow", plain));
  });

  it("setCameraFollow checks the options, then the camera, then the target", async () => {
    const { engine, flat } = await makeScene();
    const live = flat.spawn(100);
    const gone = flat.spawn(200);
    flat.despawn(gone);
    const deadCamera = addCamera(engine);
    engine.destroyEntity(deadCamera);
    const camera = addCamera(engine, { viewport: "minimap" });

    const options = setFollowError(engine, deadCamera, live, { lerp: 5 });
    const cameraFirst = setFollowError(engine, deadCamera, gone);
    const optionsBeforeTarget = setFollowError(engine, camera, gone, { lerp: 5 });

    expect(codeOf(options)).toBe("CAMERA:INVALID_FOLLOW_OPTIONS");
    expect(codeOf(cameraFirst)).toBe("CAMERA:NOT_A_CAMERA");
    expect(codeOf(optionsBeforeTarget)).toBe("CAMERA:INVALID_FOLLOW_OPTIONS");
  });
});

describe("setCameraFollow — the options", () => {
  const INVALID = [
    {
      case: "lerp 1.5",
      opts: { lerp: 1.5 },
      what: 'follow: "lerp" must be a number from 0 to 1. Received 1.5.',
    },
    {
      case: "lerp 1.0000001",
      opts: { lerp: 1.0000001 },
      what: 'follow: "lerp" must be a number from 0 to 1. Received 1.0000001.',
    },
    {
      case: "lerp -0.1",
      opts: { lerp: -0.1 },
      what: 'follow: "lerp" must be a number from 0 to 1. Received -0.1.',
    },
    {
      case: "lerp NaN",
      opts: { lerp: Number.NaN },
      what: 'follow: "lerp" must be a number from 0 to 1. Received NaN.',
    },
    {
      case: "offset.x NaN",
      opts: { offset: { x: Number.NaN } },
      what: 'follow: "offset.x" must be a finite number. Received NaN.',
    },
    {
      case: "offset.y -Infinity",
      opts: { offset: { y: Number.NEGATIVE_INFINITY } },
      what: 'follow: "offset.y" must be a finite number. Received -Infinity.',
    },
    {
      case: "offset.z Infinity",
      opts: { offset: { z: Number.POSITIVE_INFINITY } },
      what: 'follow: "offset.z" must be a finite number. Received Infinity.',
    },
    {
      case: 'source "4d"',
      opts: { source: "4d" },
      what: 'follow: "source" must be "2d" or "3d". Received "4d".',
    },
    {
      case: 'lerp 2 and source "4d": the first check in the options order reports',
      opts: { lerp: 2, source: "4d" },
      what: 'follow: "lerp" must be a number from 0 to 1. Received 2.',
    },
    {
      case: 'source "4d" and offsetSpace "local": the first check in the options order reports',
      opts: { source: "4d", offsetSpace: "local" },
      what: 'follow: "source" must be "2d" or "3d". Received "4d".',
    },
    {
      case: "offset.x NaN and offset.z Infinity: the first check in the options order reports",
      opts: { offset: { x: Number.NaN, z: Number.POSITIVE_INFINITY } },
      what: 'follow: "offset.x" must be a finite number. Received NaN.',
    },
  ] as const;

  it.each(INVALID)(
    "setCameraFollow rejects $case with CAMERA:INVALID_FOLLOW_OPTIONS",
    async ({ opts, what }) => {
      const { engine, flat } = await makeScene();
      const camera = addCamera(engine);

      const thrown = setFollowError(engine, camera, flat.spawn(100), opts);

      expect(codeOf(thrown)).toBe("CAMERA:INVALID_FOLLOW_OPTIONS");
      expect(messageOf(thrown)).toContain(what);
      expect(followOf(engine, camera)).toBeUndefined(); // nothing written
    },
  );

  it("setCameraFollow accepts lerp 0, lerp 1 and an offset of 0", async () => {
    const { engine, flat } = await makeScene();
    const target = flat.spawn(100);
    const still = addCamera(engine, { x: 5 });
    const full = addCamera(engine, { viewport: "minimap" });

    setFollow(engine, still, target, { lerp: 0, offset: { x: 0, y: 0, z: 0 } });
    setFollow(engine, full, target, { lerp: 1, offset: { x: 0, y: 0, z: 0 } });
    await advance(engine, 2);

    expect(followOf(engine, still)?.lerp).toBe(0);
    expect(followOf(engine, full)?.lerp).toBe(1);
    expect(pushed(engine, "main")?.x).toBeCloseTo(5); // lerp 0 covers none of the distance
    expect(pushed(engine, "minimap")?.x).toBeCloseTo(100);
  });

  it("setCameraFollow takes a partial offset and an omitted axis is 0", async () => {
    const { engine, flat } = await makeScene();
    const target = flat.spawn(100);
    const onlyX = addCamera(engine);
    const onlyZ = addCamera(engine, { viewport: "minimap" });

    setFollow(engine, onlyX, target, { offset: { x: 5 } });
    setFollow(engine, onlyZ, target, { offset: { z: 2 } });

    expect(followOf(engine, onlyX)?.offset).toEqual({ x: 5, y: 0, z: 0 });
    expect(followOf(engine, onlyZ)?.offset).toEqual({ x: 0, y: 0, z: 2 });
  });
});

describe("setCameraFollow — atomic", () => {
  it("a failed setCameraFollow leaves the previous follow and the stored path as they were", async () => {
    const { engine, flat } = await makeScene();
    const target = flat.spawn(100);
    const gone = flat.spawn(200);
    flat.despawn(gone);
    const camera = addCamera(engine);
    setFollow(engine, camera, target, { lerp: 0.5, offset: { x: 1, y: 2, z: 3 } });
    const path = {
      waypoints: [{ position: { x: 50, y: 0, z: 0 }, duration: 1 }],
      opts: {},
      elapsed: 0,
    };
    setCameraPath(engine, camera, path);
    engine.addComponent(camera, CameraPath, { index: 0, progress: 0 });

    const thrown = setFollowError(engine, camera, gone, { lerp: 1 });

    expect(codeOf(thrown)).toBe("CAMERA:FOLLOW_TARGET_DEAD");
    const kept = followOf(engine, camera);
    expect(kept?.targetId).toBe(target);
    expect(kept?.lerp).toBeCloseTo(0.5, 5);
    expect(kept?.offset).toEqual({ x: 1, y: 2, z: 3 });
    expect(getCameraPath(engine, camera)).toBe(path);
    expect(engine.hasComponent(camera, CameraPath)).toBe(true);
  });
});

describe("setCameraFollow — refs, engines and handlers", () => {
  it("two cameras follow one target and the ref is released when both are cleared", async () => {
    const { engine, flat } = await makeScene();
    const target = flat.spawn(100);
    const main = addCamera(engine, { viewport: "main" });
    const minimap = addCamera(engine, { viewport: "minimap" });
    setFollow(engine, main, target);
    setFollow(engine, minimap, target);
    await advance(engine, 2);
    const release = vi.spyOn(engine.inject("transform:2d"), "release");

    clearFollow(engine, main);
    await advance(engine, 3); // the reader gives a ref back after two ticks with no read
    expect(release).toHaveBeenCalledTimes(0); // the second camera still reads the target

    clearFollow(engine, minimap);
    await advance(engine, 3);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("a follow set on one engine does not exist on a second engine with the same entity ids", async () => {
    const first = await makeScene();
    const second = await makeScene();
    const firstTarget = first.flat.spawn(100);
    const secondTarget = second.flat.spawn(100);
    expect(secondTarget).toBe(firstTarget);
    const firstCamera = addCamera(first.engine);
    const secondCamera = addCamera(second.engine);
    expect(secondCamera).toBe(firstCamera);

    setFollow(first.engine, firstCamera, firstTarget, { lerp: 1 });
    await advanceBoth(first.engine, second.engine, 3);

    expect(pushed(first.engine)?.x).toBeCloseTo(100);
    expect(followOf(second.engine, secondCamera)).toBeUndefined();
    expect(pushed(second.engine)?.x).toBeCloseTo(0);
  });

  it("a camera:follow-lost handler that calls setCameraFollow retargets the camera", async () => {
    const { engine, flat } = await makeScene();
    const events = recordFollowLost(engine);
    const first = flat.spawn(10);
    const second = flat.spawn(200);
    const camera = addCamera(engine);
    const set = verb("setCameraFollow");
    setFollow(engine, camera, first, { lerp: 1 });
    engine.hooks.hook("camera:follow-lost", (payload) => {
      set(engine, payload.cameraId, second, { lerp: 1 });
    });
    await advance(engine, 2);
    expect(pushed(engine)?.x).toBeCloseTo(10);

    flat.despawn(first);
    await advance(engine, 4);

    expect(pushed(engine)?.x).toBeCloseTo(200);
    expect(followOf(engine, camera)?.targetId).toBe(second);
    expect(events).toHaveLength(1); // the retarget ends the loss: the hook is not called in a loop
  });
});

describe("setCameraFollow — an XR camera", () => {
  it("setCameraFollow on an XR camera writes the follow and the frame leaves the camera alone", async () => {
    const { engine } = await makeScene();
    const target = cameraOnly(engine); // no transform: an XR camera reads none
    const gone = cameraOnly(engine);
    engine.destroyEntity(gone);
    const camera = addCamera(engine, { projectionType: 2, x: 5 });
    const forced = addCamera(engine, { projectionType: 2, viewport: "minimap" });

    setFollow(engine, camera, target, { lerp: 1 });
    setFollow(engine, forced, target, { source: "3d" });
    await advance(engine, 3);

    expect(followOf(engine, camera)?.targetId).toBe(target);
    // `source` reports the rule of the option (2D when omitted), not what the frame reads: nothing.
    expect(followOf(engine, camera)?.source).toBe("2d");
    expect(followOf(engine, forced)?.source).toBe("3d");
    expect(engine.getComponent(camera, Camera)?.x).toBeCloseTo(5);
    expect(codeOf(setFollowError(engine, camera, gone))).toBe("CAMERA:FOLLOW_TARGET_DEAD");
  });
});

describe("setCameraFollow — a stopped engine", () => {
  it("setCameraFollow on a stopped engine throws the error core already throws", async () => {
    // Pinned from what core answers on a stopped engine: `assertState` throws only when faulted
    // (packages/core/src/engine/engine-state.ts:66-73), so the first call that throws is the
    // `createEngineLocal` guard (packages/core/src/engine/engine-local.ts:74-82). No camera guard.
    const { engine, flat } = await makeScene();
    const target = flat.spawn(100);
    const camera = addCamera(engine);
    await engine.stop();

    const thrown = setFollowError(engine, camera, target);

    expect(codeOf(thrown)).toBe("CORE:ENGINE_DISPOSED");
    expect(messageOf(thrown)).toBe(disposedMessage());
  });

  it("setCameraFollow on a stopped engine with an XR camera throws the error core already throws", async () => {
    // `engine.getComponent` throws first (packages/camera-core/src/engine-verbs.ts:153), so the XR branch is never reached.
    const { engine } = await makeScene();
    const target = cameraOnly(engine);
    const camera = addCamera(engine, { projectionType: 2 });
    await engine.stop();

    const thrown = setFollowError(engine, camera, target);

    expect(codeOf(thrown)).toBe("CORE:ENGINE_DISPOSED");
    expect(messageOf(thrown)).toBe(disposedMessage());
  });

  it("clearCameraFollow on a stopped engine throws the error core already throws", async () => {
    // `engine.hasComponent` throws first (packages/camera-core/src/engine-verbs.ts:183): `removeComponent` is never reached.
    const { engine, flat } = await makeScene();
    const camera = addCamera(engine);
    setFollow(engine, camera, flat.spawn(100));
    await engine.stop();

    const thrown = clearFollowError(engine, camera);

    expect(codeOf(thrown)).toBe("CORE:ENGINE_DISPOSED");
    expect(messageOf(thrown)).toBe(disposedMessage());
  });
});
