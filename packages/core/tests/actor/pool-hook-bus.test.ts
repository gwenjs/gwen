import { expect, it } from "vitest";
import { createPoolHookBus } from "../../src/actor/runtime/pool/pool-hook-bus";
import { createEntityId } from "../../src/types/entity";

const SIZE = 10;

function openBus() {
  return createPoolHookBus("pool:Test", SIZE, () => null);
}

it("pool hook bus passes each payload to its listeners", () => {
  const bus = openBus();
  const id = createEntityId(1, 0);
  const seen: Array<[string, unknown]> = [];
  bus.hooks.hook("pool:acquire", (payload) => seen.push(["acquire", payload]));
  bus.hooks.hook("pool:release", (payload) => seen.push(["release", payload]));
  bus.hooks.hook("pool:warn", (payload) => seen.push(["warn", payload]));
  bus.hooks.hook("pool:critical", (payload) => seen.push(["critical", payload]));
  bus.hooks.hook("pool:exhausted", (payload) => seen.push(["exhausted", payload]));

  bus.acquire(id, { hp: 3 });
  bus.release(id);
  bus.pressure("pool:warn", 8, 0.8);
  bus.pressure("pool:critical", 10, 1);
  bus.exhausted();
  expect(seen).toEqual([
    ["acquire", { id, props: { hp: 3 } }],
    ["release", { id }],
    ["warn", { active: 8, size: SIZE, ratio: 0.8 }],
    ["critical", { active: 10, size: SIZE, ratio: 1 }],
    ["exhausted", { size: SIZE }],
  ]);
});

it("pool hook bus keeps one listener after one removeHook of a duplicate", () => {
  const bus = openBus();
  const id = createEntityId(1, 0);
  let calls = 0;
  const listener = () => {
    calls += 1;
  };
  bus.hooks.hook("pool:acquire", listener);
  bus.hooks.hook("pool:acquire", listener);
  bus.hooks.removeHook("pool:acquire", listener);
  bus.acquire(id, undefined);
  expect(calls).toBe(1);
  bus.hooks.removeHook("pool:acquire", listener);
  bus.acquire(id, undefined);
  expect(calls).toBe(1);
});

it("pool hook bus drops every listener on clearHook and removeAllHooks", () => {
  const bus = openBus();
  const id = createEntityId(1, 0);
  const seen: string[] = [];
  // A spy makes the bus call hookable even when the mirror is empty, so hookable's own lists show.
  bus.hooks.beforeEach(() => {});
  bus.hooks.hook("pool:acquire", () => seen.push("a1"));
  bus.hooks.hook("pool:acquire", () => seen.push("a2"));
  bus.hooks.hook("pool:release", () => seen.push("r1"));
  bus.hooks.clearHook("pool:acquire");
  bus.acquire(id, undefined);
  bus.release(id);
  expect(seen).toEqual(["r1"]);

  bus.hooks.hook("pool:acquire", () => seen.push("a3"));
  bus.hooks.hook("pool:exhausted", () => seen.push("e1"));
  bus.hooks.removeAllHooks();
  bus.acquire(id, undefined);
  bus.release(id);
  bus.exhausted();
  expect(seen).toEqual(["r1"]);
});

it("pool hook bus counts a spy once however often it unsubscribes", () => {
  const bus = openBus();
  const id = createEntityId(1, 0);
  const spied: unknown[] = [];
  const off = bus.hooks.beforeEach((event) => spied.push(event.name));
  bus.acquire(id, undefined);
  expect(spied).toEqual(["pool:acquire"]);

  off();
  off();
  bus.acquire(id, undefined);
  expect(spied).toEqual(["pool:acquire"]);

  // A double unsubscribe must not leave the count at -1: a later spy would then be skipped.
  const later: unknown[] = [];
  bus.hooks.afterEach((event) => later.push(event.name));
  bus.acquire(id, undefined);
  expect(later).toEqual(["pool:acquire"]);
});
