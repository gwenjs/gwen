import { createHooks } from "hookable";
import type { EntityId } from "../../../engine/engine-api";
import { reportRejectedHook } from "../../../hooks/report-rejected-hook.js";
import type { PoolHooks } from "./types";

type PoolListener = PoolHooks[keyof PoolHooks];
type HookHost = Parameters<typeof reportRejectedHook>[0];

/**
 * Mirror of the listener list hookable keeps per pool hook, in the same order.
 * The hot path reads `.length` instead of hookable's private `_hooks`.
 */
interface ListenerLists {
  acquire: PoolListener[];
  release: PoolListener[];
  warn: PoolListener[];
  critical: PoolListener[];
  exhausted: PoolListener[];
}

function listOf(lists: ListenerLists, name: keyof PoolHooks): PoolListener[] {
  switch (name) {
    case "pool:acquire":
      return lists.acquire;
    case "pool:release":
      return lists.release;
    case "pool:warn":
      return lists.warn;
    case "pool:critical":
      return lists.critical;
    case "pool:exhausted":
      return lists.exhausted;
  }
}

/** The hookable of one pool and the calls that fire its five events. */
export interface PoolHookBus {
  readonly hooks: ReturnType<typeof createHooks<PoolHooks>>;
  acquire(id: EntityId, props: unknown): void;
  release(id: EntityId): void;
  pressure(name: "pool:warn" | "pool:critical", active: number, ratio: number): void;
  exhausted(): void;
}

/**
 * The hookable of one pool, with a mirror of its listeners. A call with no listener and no
 * before/after spy returns at once: callHook would only allocate.
 * `engineOf` gives the engine that receives a rejected hook, or null before install.
 */
export function createPoolHookBus(
  source: string,
  size: number,
  engineOf: () => HookHost | null,
): PoolHookBus {
  const hooks = createHooks<PoolHooks>();
  const lists: ListenerLists = {
    acquire: [],
    release: [],
    warn: [],
    critical: [],
    exhausted: [],
  };
  // hookable's own unsubscribe, removeHooks and hookOnce all go through
  // `this.removeHook`, so this override sees every single removal once.
  // Like hookable, one removal drops the first matching registration.
  const rawHook = hooks.hook.bind(hooks);
  const rawBeforeEach = hooks.beforeEach.bind(hooks);
  const rawAfterEach = hooks.afterEach.bind(hooks);
  let spyCount = 0;
  hooks.hook = (name, fn, hookOptions) => {
    const off = rawHook(name, fn, hookOptions);
    if (typeof fn === "function") listOf(lists, name).push(fn);
    return off;
  };
  const rawRemoveHook = hooks.removeHook.bind(hooks);
  hooks.removeHook = (name, fn) => {
    const list = listOf(lists, name);
    const at = list.indexOf(fn);
    if (at >= 0) list.splice(at, 1);
    rawRemoveHook(name, fn);
  };
  hooks.beforeEach = (fn) => {
    spyCount += 1;
    const off = rawBeforeEach(fn);
    let open = true;
    return () => {
      if (!open) return;
      open = false;
      spyCount -= 1;
      off();
    };
  };
  hooks.afterEach = (fn) => {
    spyCount += 1;
    const off = rawAfterEach(fn);
    let open = true;
    return () => {
      if (!open) return;
      open = false;
      spyCount -= 1;
      off();
    };
  };
  const rawClear = hooks.clearHook.bind(hooks);
  hooks.clearHook = (name) => {
    listOf(lists, name).length = 0;
    rawClear(name);
  };
  const rawRemoveAll = hooks.removeAllHooks.bind(hooks);
  hooks.removeAllHooks = () => {
    lists.acquire.length = 0;
    lists.release.length = 0;
    lists.warn.length = 0;
    lists.critical.length = 0;
    lists.exhausted.length = 0;
    rawRemoveAll();
  };

  return {
    hooks,
    acquire(id, props) {
      if (lists.acquire.length === 0 && spyCount === 0) return;
      reportRejectedHook(
        engineOf(),
        source,
        "pool:acquire",
        hooks.callHook("pool:acquire", { id, props }),
      );
    },
    release(id) {
      if (lists.release.length === 0 && spyCount === 0) return;
      reportRejectedHook(
        engineOf(),
        source,
        "pool:release",
        hooks.callHook("pool:release", { id }),
      );
    },
    pressure(name, active, ratio) {
      if (listOf(lists, name).length === 0 && spyCount === 0) return;
      reportRejectedHook(engineOf(), source, name, hooks.callHook(name, { active, size, ratio }));
    },
    exhausted() {
      if (lists.exhausted.length === 0 && spyCount === 0) return;
      reportRejectedHook(
        engineOf(),
        source,
        "pool:exhausted",
        hooks.callHook("pool:exhausted", { size }),
      );
    },
  };
}
