/**
 * The physics2d service has no navmesh member: the core glue has no navmesh export, so a game that
 * calls one gets a compile error, not a call that does nothing. Runs on the real `gwen-core` WASM.
 */
import { afterEach, describe, expect, it } from "vitest";

import { createRealEngine, type RealEngineHandle } from "./harness.js";
import "../../../physics2d/src/augment";
import { Physics2DPlugin } from "../../../physics2d/src/plugin/index";
import type { Physics2DAPI } from "../../../physics2d/src/types";

const opened: RealEngineHandle[] = [];

afterEach(async () => {
  const handles = opened.splice(0, opened.length);
  for (const handle of handles) await handle.dispose();
});

/** A started physics2d engine. Released in `afterEach`. */
async function open(): Promise<Physics2DAPI> {
  const handle = await createRealEngine({ variant: "physics2d", maxEntities: 32 });
  let started = false;
  try {
    await handle.engine.use(Physics2DPlugin({ maxEntities: 32 }));
    await handle.engine.startExternal();
    opened.push(handle);
    started = true;
    return handle.engine.inject("physics2d");
  } finally {
    if (!started) await handle.dispose();
  }
}

describe("physics2d service through the real WASM", () => {
  it("the physics2d service has no buildNavmesh member", async () => {
    const physics = await open();
    expect("findPath" in physics, "the service is the physics2d one").toBe(true);
    expect("buildNavmesh" in physics).toBe(false);
  });
});
