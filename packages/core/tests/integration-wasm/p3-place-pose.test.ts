/**
 * A stale parent handle in an open chunk loop: `useChildren().add` fails at the call, not at the
 * loop end. Real WASM, public API only.
 */
import { expect, it } from "vitest";
import { GwenError } from "@gwenjs/schema";

import { defineComponent, Types } from "../../src/schema";
import { defineActor, definePrefab, useChildren } from "../../src/actor/index";
import type { ChildrenHandle, PlaceHandle } from "../../src/actor/index";
import { useQuery } from "../../src/system/index";
import { createRealEngine, type RealEngineHandle } from "./harness.js";

const Tag = defineComponent({ name: "P3PlaceTag", schema: { v: Types.f32 }, defaults: { v: 0 } });
const Bare = definePrefab([Tag]);

/** Boots a real engine, runs `body`, disposes the engine in `finally`. */
async function withEngine(body: (handle: RealEngineHandle) => Promise<void>): Promise<void> {
  const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
  try {
    await body(handle);
  } finally {
    await handle.dispose();
  }
}

/** A handle on a destroyed entity: the next entity takes its index, so it is a self-parent. */
function staleHandle(handle: RealEngineHandle): PlaceHandle<unknown> {
  const id = handle.engine.createEntity();
  handle.engine.destroyEntity(id);
  return { entityId: id, api: undefined, moveTo: () => {}, despawn: () => {} };
}

/** The code of what `run` throws, the text of an untyped error, or `undefined`. */
function codeOf(run: () => unknown): string | undefined {
  try {
    run();
    return undefined;
  } catch (error) {
    return error instanceof GwenError ? error.code : String(error);
  }
}

it("stale loop", () =>
  withEngine(async (handle) => {
    const kept: ChildrenHandle[] = [];
    let factories = 0;
    const Owner = defineActor("p3-place-owner", Bare, () => {
      kept.push(useChildren());
    });
    const Child = defineActor("p3-place-child", Bare, () => {
      factories += 1;
    });
    await handle.engine.use(Owner._plugin);
    await handle.engine.use(Child._plugin);
    handle.engine.run(() => Owner._plugin.spawn());
    const [children] = kept;
    if (children === undefined) throw new Error("the owner has no children handle");
    const query = handle.engine.run(() => useQuery([Tag]));
    const parent = staleHandle(handle);
    const before = handle.engine.getStats().entityCount;
    let atCall: string | undefined;
    const atEnd = codeOf(() => {
      for (const _chunk of query) {
        atCall = codeOf(() => handle.engine.run(() => children.add(Child, { parent })));
        break;
      }
    });
    const left = handle.engine.getStats().entityCount - before;
    expect([atCall, atEnd, left, children.all.size, factories]).toEqual([
      "CORE:INVALID_PARENT",
      undefined,
      0,
      0,
      0,
    ]);
  }));
