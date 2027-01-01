/** Dev only: a hot swap knows a released pooled actor by its release, not by its pause. */
import { describe, expect, it } from "vitest";
import { getCurrentScope } from "@gwenjs/kit";
import type { IGwenScope } from "@gwenjs/schema";

import {
  defineActor,
  defineActorPool,
  definePrefab,
  onDisable,
  onEnable,
  onRelease,
  onReset,
  onStart,
  useActorPool,
  useSelf,
  useStates,
} from "../../src/actor/index";
import type { ActorSelf, PrefabDefinition, States } from "../../src/actor/index";
import { hotReplaceActor } from "../../src/hmr-entry.js";
import { defineComponent, Types } from "../../src/schema";
import { onUpdate } from "../../src/system/index";
import type { ComponentDef } from "../../src/system/runtime/define-system";
import { createRealEngine } from "../integration-wasm/harness.js";

const STEP = 1 / 60;
const Body = defineComponent({ name: "PausedPoolBody", schema: { x: Types.f32 } });
const prefab = definePrefab([{ def: Body, defaults: { x: 0 } }]);

type Prefab = PrefabDefinition<readonly ComponentDef[]>;

/** What one run of a factory gives the test. */
interface Life {
  readonly self: ActorSelf;
  readonly scope: IGwenScope;
  readonly machine: States<"idle" | "run">;
}

interface Setup {
  readonly over?: Prefab;
  /** With more than one slot, each call names its slot. */
  readonly size?: number;
}

/**
 * Run `body` on a real engine with one pool. `calls` lists every callback of every body, `lives`
 * every run of a factory. `save` hot swaps the actor for the body of `version`.
 */
async function withPool(
  { over = prefab, size = 1 }: Setup,
  body: (run: Run) => Promise<void>,
): Promise<void> {
  const calls: string[] = [];
  const lives: Life[] = [];
  const slots: ActorSelf["id"][] = [];
  const failing = { reset: false };
  const actorOf = (version: string) =>
    defineActor("paused-pool", over, () => {
      const self = useSelf();
      const scope = getCurrentScope();
      if (scope === null) throw new Error("no actor scope");
      if (!slots.includes(self.id)) slots.push(self.id);
      const slot = size > 1 ? `#${slots.indexOf(self.id)}` : "";
      const note = (call: string): void => void calls.push(`${version}${slot} ${call}`);
      onStart(() => note("start"));
      onReset(() => {
        note("reset");
        if (failing.reset) throw new Error("boom");
      });
      onEnable(() => note("enable"));
      onUpdate(() => note("update"));
      onDisable(() => note("disable"));
      onRelease(() => note("release"));
      const state = (name: string) => ({
        enter: () => note(`enter ${name} ${getCurrentScope()?.state}`),
        exit: () => note(`exit ${name}`),
      });
      const machine = useStates("idle", { idle: state("idle"), run: state("run") });
      lives.push({ self, scope, machine });
    });

  const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
  try {
    let current = actorOf("v1");
    const definition = defineActorPool(current, { size });
    await handle.engine.use(current._plugin);
    await handle.engine.use(definition.plugin);
    const pool = handle.engine.run(() => useActorPool(definition));
    await handle.advance(1, STEP);
    await body({
      pool,
      calls,
      failing,
      stats: () => [pool.stats().active, pool.stats().available],
      life(at) {
        const found = lives.at(at);
        if (!found) throw new Error(`no life ${at}`);
        return found;
      },
      frame: () => handle.advance(1, STEP),
      async save(version) {
        const next = actorOf(version);
        await hotReplaceActor(current, next);
        current = next;
      },
    });
  } finally {
    await handle.dispose();
  }
}

interface Run {
  readonly pool: ReturnType<typeof useActorPool<void, void>>;
  readonly calls: string[];
  readonly failing: { reset: boolean };
  stats(): number[];
  life(at: number): Life;
  frame(): Promise<void>;
  save(version: string): Promise<void>;
}

describe.runIf(__GWEN_DEV__)("a hot swap of a pooled actor", () => {
  it("a paused pooled actor starts its new body once after a save", () =>
    withPool({}, async ({ pool, calls, stats, life, frame, save }) => {
      pool.acquire();
      await frame();
      life(-1).scope.pause();
      calls.length = 0;
      await save("v2");
      const swapped = calls.splice(0);
      await frame();
      await frame();
      const paused = [life(-1).scope.state, calls.splice(0)];
      life(-1).scope.resume();
      const resumed = life(-1).scope.state;
      await frame();
      const woken = calls.splice(0);
      life(-1).self.release();
      await frame();
      const released = [calls.splice(0), stats()];
      pool.acquire();
      await frame();
      expect([swapped, paused, resumed, woken, released, calls, stats()]).toEqual([
        ["v1 exit idle", "v2 start", "v2 enter idle dormant"],
        ["dormant", []],
        "active",
        ["v2 update"],
        [
          ["v2 update", "v2 disable", "v2 exit idle", "v2 release"],
          [0, 1],
        ],
        ["v2 reset", "v2 enable", "v2 enter idle active", "v2 update"],
        [1, 0],
      ]);
    }));

  it("a released pooled actor does not start after a save", async () => {
    for (const over of [prefab, definePrefab([])]) {
      for (const resumed of [false, true]) {
        await withPool({ over }, async ({ pool, calls, life, frame, save }) => {
          pool.release(pool.acquire());
          await frame();
          if (resumed) life(-1).scope.resume();
          calls.length = 0;
          await save("v2");
          life(-1).machine.go("run");
          await frame();
          const quiet = calls.splice(0);
          pool.acquire();
          expect([resumed, quiet, calls]).toEqual([
            resumed,
            resumed ? ["v2 update"] : [],
            ["v2 reset", "v2 enable", "v2 enter idle active"],
          ]);
        });
      }
    }

    await withPool({ size: 2 }, async ({ pool, calls, life, frame, save }) => {
      pool.acquire();
      const released = pool.acquire();
      await frame();
      life(0).scope.pause();
      pool.release(released);
      await frame();
      calls.length = 0;
      await save("v2");
      expect(calls.filter((call) => call.startsWith("v2"))).toEqual([
        "v2#0 start",
        "v2#0 enter idle dormant",
      ]);
    });
  });

  it("an actor put back by a failed acquire does not start after a save", async () => {
    for (const resumed of [false, true]) {
      await withPool({}, async ({ pool, calls, failing, stats, life, frame, save }) => {
        pool.release(pool.acquire());
        await frame();
        failing.reset = true;
        expect(() => pool.acquire()).toThrow("boom");
        failing.reset = false;
        if (resumed) life(-1).scope.resume();
        calls.length = 0;
        await save("v2");
        await frame();
        const quiet = calls.splice(0);
        pool.acquire();
        expect([resumed, quiet, calls, stats()]).toEqual([
          resumed,
          resumed ? ["v2 update"] : [],
          ["v2 reset", "v2 enable", "v2 enter idle active"],
          [1, 0],
        ]);
      });
    }
  });

  it("a slot acquired again and paused starts after a save", () =>
    withPool({}, async ({ pool, calls, life, frame, save }) => {
      pool.acquire();
      life(-1).scope.pause();
      life(-1).self.release();
      await frame();
      pool.acquire();
      await frame();
      life(-1).scope.pause();
      calls.length = 0;
      await save("v2");
      await frame();
      expect(calls).toEqual(["v1 exit idle", "v2 start", "v2 enter idle dormant"]);
    }));

  it("each save of a paused pooled actor starts its new body once", () =>
    withPool({}, async ({ pool, calls, life, frame, save }) => {
      pool.acquire();
      await frame();
      life(-1).scope.pause();
      calls.length = 0;
      await save("v2");
      await save("v3");
      await frame();
      expect(calls).toEqual([
        "v1 exit idle",
        "v2 start",
        "v2 enter idle dormant",
        "v2 exit idle",
        "v3 start",
        "v3 enter idle dormant",
      ]);
    }));
});
