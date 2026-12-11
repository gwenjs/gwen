/** The disabled-body decoder and emit loop, shared by both dimensions. */

import { afterEach, describe, expect, it } from "vitest";
import type { GwenEngine } from "@gwenjs/core";
import { createEngine } from "@gwenjs/core/node";
import { createEntityId, type EntityId } from "@gwenjs/schema";
import * as api from "../src/index.js";

type Reason = "non-finite" | "out-of-bounds" | "velocity";

interface DisabledPayload {
  readonly entity: EntityId;
  readonly reason: Reason;
}

declare module "@gwenjs/schema" {
  interface GwenRuntimeHooks {
    "test:body-disabled": (payload: DisabledPayload) => void | Promise<void>;
  }
}

const HOOK = "test:body-disabled";
const PLUGIN = "disabled-bodies-test";

const a: EntityId = createEntityId(1, 1);
const b: EntityId = createEntityId(2, 1);

const owners = new Map<number, EntityId>([
  [0, a],
  [3, b],
]);

/** A host that records each hook call. It reports no failure: `callHook` returns nothing. */
function recorder(): {
  readonly host: {
    readonly hooks: { callHook(hook: typeof HOOK, payload: DisabledPayload): void };
    readonly errors: { emit(payload: object): void };
    readonly frameCount: number;
  };
  readonly calls: Array<{ hook: string; payload: DisabledPayload }>;
} {
  const calls: Array<{ hook: string; payload: DisabledPayload }> = [];
  return {
    calls,
    host: {
      hooks: {
        callHook(hook, payload) {
          calls.push({ hook, payload });
        },
      },
      errors: { emit() {} },
      frameCount: 0,
    },
  };
}

describe("decodeDisabledBodyReason", () => {
  it("decodes codes 0, 1, 2 and rejects any other", () => {
    expect(api.decodeDisabledBodyReason?.(0)).toBe("non-finite");
    expect(api.decodeDisabledBodyReason?.(1)).toBe("out-of-bounds");
    expect(api.decodeDisabledBodyReason?.(2)).toBe("velocity");
    expect(api.decodeDisabledBodyReason?.(3)).toBeUndefined();
    expect(api.decodeDisabledBodyReason?.(-1)).toBeUndefined();
    expect(api.decodeDisabledBodyReason?.(4294967295)).toBeUndefined();
  });
});

describe("emitDisabledBodies", () => {
  it("emits slot 0 and two pairs in array order", () => {
    const one = recorder();
    api.emitDisabledBodies?.(new Uint32Array([0, 1]), owners, one.host, PLUGIN, HOOK);
    expect(one.calls).toEqual([{ hook: HOOK, payload: { entity: a, reason: "out-of-bounds" } }]);

    const two = recorder();
    api.emitDisabledBodies?.(new Uint32Array([3, 2, 0, 0]), owners, two.host, PLUGIN, HOOK);
    expect(two.calls).toEqual([
      { hook: HOOK, payload: { entity: b, reason: "velocity" } },
      { hook: HOOK, payload: { entity: a, reason: "non-finite" } },
    ]);
  });

  it("emits nothing for empty, unknown code, unowned slot, odd tail", () => {
    const rec = recorder();
    api.emitDisabledBodies?.(new Uint32Array([]), owners, rec.host, PLUGIN, HOOK);
    api.emitDisabledBodies?.(new Uint32Array([0, 9]), owners, rec.host, PLUGIN, HOOK);
    api.emitDisabledBodies?.(new Uint32Array([7, 0]), owners, rec.host, PLUGIN, HOOK);
    api.emitDisabledBodies?.(new Uint32Array([0]), owners, rec.host, PLUGIN, HOOK);
    expect(rec.calls).toEqual([]);
    api.emitDisabledBodies?.(new Uint32Array([3, 1, 0]), owners, rec.host, PLUGIN, HOOK);
    expect(rec.calls).toEqual([{ hook: HOOK, payload: { entity: b, reason: "out-of-bounds" } }]);
  });

  it("calls no hook when the engine is null", () => {
    const rec = recorder();
    api.emitDisabledBodies?.(new Uint32Array([0, 0]), owners, null, PLUGIN, HOOK);
    api.emitDisabledBodies?.(new Uint32Array([0, 0]), owners, rec.host, PLUGIN, HOOK);
    expect(rec.calls).toEqual([{ hook: HOOK, payload: { entity: a, reason: "non-finite" } }]);
  });
});

describe("emitDisabledBodies on a real engine", () => {
  const engines: GwenEngine[] = [];

  afterEach(async () => {
    for (const engine of engines.splice(0)) await engine.stop();
  });

  it("reports a rejecting handler once on the error bus", async () => {
    const engine = await createEngine({ maxEntities: 8 });
    engines.push(engine);
    const events: Array<{ code: string; source?: string; context?: Record<string, unknown> }> = [];
    engine.errors.on((event) => {
      events.push(event);
    });
    engine.hooks.hook(HOOK, () => Promise.reject(new Error("disabled hook failed")));
    api.emitDisabledBodies?.(new Uint32Array([0, 2]), owners, engine, PLUGIN, HOOK);
    await new Promise((resolve) => setImmediate(resolve));
    const runtime = events.filter((event) => event.code === "CORE:PLUGIN_RUNTIME_ERROR");
    expect(runtime.map((event) => [event.source, event.context?.hook])).toEqual([[PLUGIN, HOOK]]);
  });
});
