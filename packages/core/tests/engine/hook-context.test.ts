/** @file The engine around an async hook: current while a handler runs, not while it waits. */

import { afterEach, expect, it } from "vitest";
import { GwenContextError, GwenContextErrorCodes } from "../../src/engine/context.js";
import { useEngine } from "../../src/engine/engine-local.js";
import type { GwenEngine } from "../../src/index.js";
import { boot, gate, rejectionOf, stopEngines } from "../scene/support/scene-nav-harness.js";

/** A serial and a parallel hook of the engine, typed to take an async handler. */
const HOOK = "scene:transition:leave";
const PAYLOAD = { from: "Here", to: "There" } as const;

afterEach(stopEngines);

function tick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** The name of the current engine among `named`, `none` when no engine is current. */
function currentAmong(named: Readonly<Record<string, GwenEngine>>): string {
  let engine: GwenEngine;
  try {
    engine = useEngine();
  } catch (error) {
    if (error instanceof GwenContextError) return "none";
    throw error;
  }
  return Object.keys(named).find((name) => named[name] === engine) ?? "other";
}

it("serial: the next hook gets the engine back after a wait with none", async () => {
  const engine = await boot();
  const held = gate();
  const order: string[] = [];
  engine.hooks.hook(HOOK, async () => {
    await held.promise;
    order.push("first settled");
  });
  engine.hooks.hook(HOOK, () => {
    order.push(`second reads ${currentAmong({ engine })}`);
  });

  const call = engine.hooks.callHook(HOOK, PAYLOAD);
  await tick();
  const whileWaiting = currentAmong({ engine });
  held.open();
  await call;

  expect({ whileWaiting, order }).toEqual({
    whileWaiting: "none",
    order: ["first settled", "second reads engine"],
  });
});

it("serial: a rejecting and a throwing hook leave nothing current", async () => {
  const rejecting = await boot();
  const throwing = await boot();
  const named = { rejecting, throwing };
  const late = new Error("late");
  const early = new Error("early");
  rejecting.hooks.hook(HOOK, async () => {
    await tick();
    throw late;
  });
  throwing.hooks.hook(HOOK, () => {
    throw early;
  });

  const rejected = rejecting.hooks.callHook(HOOK, PAYLOAD);
  const afterRejecting = [currentAmong(named)];
  const lateError = await rejectionOf(Promise.resolve(rejected));
  afterRejecting.push(currentAmong(named));
  const thrown = throwing.hooks.callHook(HOOK, PAYLOAD);
  const afterThrowing = [currentAmong(named)];
  const earlyError = await rejectionOf(Promise.resolve(thrown));
  afterThrowing.push(currentAmong(named));

  expect(lateError).toBe(late);
  expect(earlyError).toBe(early);
  expect({ afterRejecting, afterThrowing }).toEqual({
    afterRejecting: ["none", "none"],
    afterThrowing: ["none", "none"],
  });
});

it("parallel: no engine while the hooks wait", async () => {
  const engine = await boot();
  const held = gate();
  const started: string[] = [];
  engine.hooks.hook(HOOK, async () => {
    started.push(`first reads ${currentAmong({ engine })}`);
    await held.promise;
  });
  engine.hooks.hook(HOOK, async () => {
    started.push(`second reads ${currentAmong({ engine })}`);
    await held.promise;
  });

  const call = engine.hooks.callHookParallel(HOOK, PAYLOAD);
  const atReturn = { current: currentAmong({ engine }), started: [...started] };
  await tick();
  const whileWaiting = currentAmong({ engine });
  held.open();
  await call;

  expect({ atReturn, whileWaiting }).toEqual({
    atReturn: { current: "none", started: ["first reads engine", "second reads engine"] },
    whileWaiting: "none",
  });
});

it("parallel: a rejecting and a throwing hook leave nothing current", async () => {
  const rejecting = await boot();
  const throwing = await boot();
  const named = { rejecting, throwing };
  const late = new Error("late");
  const early = new Error("early");
  rejecting.hooks.hook(HOOK, async () => {
    await tick();
    throw late;
  });
  throwing.hooks.hook(HOOK, () => {
    throw early;
  });

  const rejected = rejecting.hooks.callHookParallel(HOOK, PAYLOAD);
  const afterRejecting = [currentAmong(named)];
  const lateError = await rejectionOf(Promise.resolve(rejected));
  afterRejecting.push(currentAmong(named));
  const thrown = throwing.hooks.callHookParallel(HOOK, PAYLOAD);
  const afterThrowing = [currentAmong(named)];
  const earlyError = await rejectionOf(Promise.resolve(thrown));
  afterThrowing.push(currentAmong(named));

  expect(lateError).toBe(late);
  expect(earlyError).toBe(early);
  expect({ afterRejecting, afterThrowing }).toEqual({
    afterRejecting: ["none", "none"],
    afterThrowing: ["none", "none"],
  });
});

it("the earlier engine is current again as soon as the call returns", async () => {
  const caller = await boot();
  const owner = await boot();
  const named = { caller, owner };
  const held = gate();
  owner.hooks.hook(HOOK, async () => {
    await held.promise;
  });

  const serial = caller.run(() => {
    const call = owner.hooks.callHook(HOOK, PAYLOAD);
    return { call, after: currentAmong(named) };
  });
  const parallel = caller.run(() => {
    const call = owner.hooks.callHookParallel(HOOK, PAYLOAD);
    return { call, after: currentAmong(named) };
  });
  held.open();
  await Promise.all([serial.call, parallel.call]);

  expect({ serial: serial.after, parallel: parallel.after }).toEqual({
    serial: "caller",
    parallel: "caller",
  });
});

it("useEngine after the await of a hook throws", async () => {
  const engine = await boot();
  engine.hooks.hook(HOOK, async () => {
    await tick();
    useEngine();
  });

  const error = await rejectionOf(Promise.resolve(engine.hooks.callHook(HOOK, PAYLOAD)));

  expect(error).toMatchObject({ code: GwenContextErrorCodes.OUTSIDE_ENGINE_CONTEXT });
});
