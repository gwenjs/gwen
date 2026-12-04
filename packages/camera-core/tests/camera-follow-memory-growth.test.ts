// packages/camera-core/tests/camera-follow-memory-growth.test.ts
/**
 * @file A rebuild of the follow lookup can grow wasm memory in the middle of a camera row and
 * detach the `Camera` columns the loop took before it. `CameraSystem` copies `projectionType`
 * before that `locate`, so a perspective camera still reads the 3D transform of its target.
 *
 * Real engine, real `CameraSystem`, real `advance`. The growth is a real `Memory.grow`, made
 * by a pass-through spy on `queryChunks`, after the real call.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { createEngine } from "@gwenjs/core/node";
import type { GwenEngine } from "@gwenjs/core";
import { RenderHostPlugin } from "@gwenjs/renderer-core";
import { CameraSystem } from "../src/camera-system.js";
import { Camera } from "../src/components.js";
import { addFollower, makeTargets } from "./helpers/follow-target.js";
import { pushed } from "./helpers/follow-verbs.js";

const openEngines: GwenEngine[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  while (openEngines.length > 0) await openEngines.pop()?.stop();
});

async function makeEngine(): Promise<GwenEngine> {
  const engine = await createEngine({ maxEntities: 100 });
  openEngines.push(engine);
  await engine.use(RenderHostPlugin());
  engine.inject("viewportManager").set("main", { x: 0, y: 0, width: 1, height: 1 });
  await engine.use(CameraSystem());
  return engine;
}

describe("CameraSystem — a lookup rebuild that grows wasm memory", () => {
  it("a perspective camera still follows the 3D pose of its target when the rebuild grows wasm memory", async () => {
    const engine = await makeEngine();
    const deep = await makeTargets(engine, "3d");
    const target = deep.spawn(4, 5, 6);
    const main = addFollower(engine, "main", { target, projectionType: 1, lerp: 1 });
    await engine.advance(0.016);
    await engine.advance(0.016);
    expect(pushed(engine)?.z).toBeCloseTo(6);

    // The spy grows memory by a page after each real `queryChunks` call. The camera query makes
    // one when its loop starts, so the `main` row's `locate` sees a new buffer and rebuilds the
    // index. That rebuild calls `queryChunks` too, grows memory again and detaches `cam`.
    const bridge = engine.inject("wasm:bridge");
    const rebuild = bridge.queryChunks.bind(bridge);
    vi.spyOn(bridge, "queryChunks").mockImplementation((query) => {
      const table = rebuild(query);
      engine.memory.linearMemory()?.grow(1);
      return table;
    });
    const before = engine.memory.linearMemory()?.buffer.byteLength ?? 0;
    deep.move(target, 10, 20, 30);
    await engine.advance(0.016);
    await engine.advance(0.016);

    expect(engine.memory.linearMemory()?.buffer.byteLength ?? 0).toBeGreaterThan(before);
    expect(pushed(engine, "main")?.x).toBeCloseTo(10);
    expect(pushed(engine, "main")?.y).toBeCloseTo(20);
    expect(pushed(engine, "main")?.z).toBeCloseTo(30);
    expect(engine.getComponent(main, Camera)?.x).toBeCloseTo(10); // the write after the `locate` landed
  });
});
