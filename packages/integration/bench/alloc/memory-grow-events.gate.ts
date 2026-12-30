/** @file A real growth of the WASM memory in a step is told, and a failing handler is reported. */
import { expect, test } from "vitest";
import { defineComponent } from "#gwen/core";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import { CoreErrorCodes, Types } from "@gwenjs/schema";

const STEP = 1 / 60;

function open(): Promise<RealEngineHandle> {
  return createRealEngine({ variant: "light", maxEntities: 16 });
}

/** Grows the memory in `engine:update` of the next step, and in no other step. */
function growInNextUpdate(
  { engine }: RealEngineHandle,
  onGrow: () => void = () => undefined,
): void {
  let grown = false;
  engine.hooks.hook("engine:update", () => {
    if (grown) return;
    grown = true;
    onGrow();
    engine.memory.linearMemory()?.grow(1);
  });
}

test("the growth event keeps its epoch, byteLength and frame, before the phase", async () => {
  const handle = await open();
  try {
    const { engine } = handle;
    await handle.advance(3, STEP);
    const order: string[] = [];
    const events: { epoch: number; byteLength: number; frame: number }[] = [];
    let frame = -1;
    engine.hooks.hook("engine:memory-grow", (info) => {
      order.push("grow");
      events.push({ ...info });
    });
    engine.hooks.hook("engine:after-update", () => {
      order.push("after-update");
    });
    growInNextUpdate(handle, () => {
      order.push("update");
      frame = engine.getStats().frameCount;
    });

    await handle.advance(1, STEP);

    const byteLength = engine.memory.linearMemory()?.buffer.byteLength;
    expect(events).toEqual([{ epoch: 1, byteLength, frame }]);
    expect(frame).toBe(3);
    expect(order).toEqual(["update", "grow", "after-update"]);
  } finally {
    await handle.dispose();
  }
});

/** One growth with `handler` on the event: the error is reported and the steps go on. */
async function expectReportedGrowth(handler: () => void, text: string): Promise<void> {
  const handle = await open();
  try {
    const { engine } = handle;
    const reported: { code: string; source: string | undefined; message: string }[] = [];
    let after = 0;
    engine.errors.on(({ code, source, message }) => {
      reported.push({ code, source, message });
    });
    engine.hooks.hook("engine:memory-grow", handler);
    engine.hooks.hook("engine:after-update", () => {
      after += 1;
    });
    growInNextUpdate(handle);

    await handle.advance(2, STEP);

    expect(reported).toEqual([
      {
        code: CoreErrorCodes.PLUGIN_RUNTIME_ERROR,
        source: "engine:memory-grow",
        message: `[engine:memory-grow] ${text}`,
      },
    ]);
    expect(after).toBe(2);
  } finally {
    await handle.dispose();
  }
}

test("a growth handler that throws is reported and the step goes on", async () => {
  await expectReportedGrowth(() => {
    throw new Error("thrown by the handler");
  }, "thrown by the handler");
});

test("a growth handler that rejects is reported and the step goes on", async () => {
  await expectReportedGrowth(async () => {
    await Promise.resolve();
    throw new Error("rejected by the handler");
  }, "rejected by the handler");
});

test("after a growth in a step the next phase is told and reads right", async () => {
  const handle = await open();
  try {
    const { engine, bridge } = handle;
    const Marker = defineComponent({ name: "GrowGateMarker", schema: { value: Types.f32 } });
    const id = engine.createEntity();
    engine.addComponent(id, Marker, { value: 2.5 });
    const ptr = bridge.allocSharedBuffer(16);
    const view = engine.memory.view({
      name: "gate:grow",
      type: "u32",
      ptr: () => ptr,
      length: () => 1,
    });
    await handle.advance(1, STEP);
    view.array[0] = 42;
    const epoch = engine.memory.epoch;
    let told = 0;
    const read: {
      told: number;
      epoch: number;
      component: number | undefined;
      view: number | undefined;
    }[] = [];
    engine.hooks.hook("engine:memory-grow", () => {
      told += 1;
    });
    engine.hooks.hook("engine:after-update", () => {
      read.push({
        told,
        epoch: engine.memory.epoch,
        component: engine.getComponent(id, Marker)?.value,
        view: view.array[0],
      });
    });
    growInNextUpdate(handle);

    await handle.advance(1, STEP);

    expect(read).toEqual([{ told: 1, epoch: epoch + 1, component: 2.5, view: 42 }]);
  } finally {
    await handle.dispose();
  }
});
