/** Dev only: a hot swap leaves the state of the old body and enters the first one of the new. */
import { describe, expect, it } from "vitest";
import { getCurrentScope } from "@gwenjs/kit";
import type { IGwenScope } from "@gwenjs/schema";

import type * as StatesModule from "../../src/actor/index.js";
import { onStart } from "../../src/actor/index.js";
import { defineActor } from "../../src/actor/runtime/define-actor";
import { definePrefab } from "../../src/actor/runtime/define-prefab";
import { defineActorPool } from "../../src/actor/runtime/pool/define-actor-pool";
import { useActorPool } from "../../src/actor/runtime/pool/use-actor-pool";
import { useTimer } from "../../src/hooks/use-timer";
import { hotReplaceActor } from "../../src/hmr-entry.js";
import { createEngine } from "../../src/node.js";
import { defineComponent, Types } from "../../src/schema";

const Hp = defineComponent({ name: "HotStatesHp", schema: { hp: Types.f32 } });
const prefab = definePrefab([{ def: Hp, defaults: { hp: 1 } }]);
const STEP = 1 / 60;
const log: string[] = [];

type UseStates = typeof StatesModule.useStates;
type Loaded = Partial<typeof StatesModule>;

/** `useStates` by a path the compiler does not follow: a missing module fails an assertion. */
async function loadUseStates(): Promise<UseStates> {
  const path: string = "../../src/actor/index.js";
  const loaded: Loaded = await import(/* @vite-ignore */ path).catch(() => ({}));
  expect(loaded.useStates, "the actor entry exports useStates()").toBeTypeOf("function");
  if (loaded.useStates === undefined) throw new Error("no useStates()");
  return loaded.useStates;
}

interface Machine {
  readonly current: string;
  go(state: "run"): void;
}

/** An actor whose body logs under `version`. Its `enter` starts a timer. */
function actor(useStates: UseStates, name: string, version: string, machines: Machine[] = []) {
  const state = (label: string) => ({
    enter: () => {
      log.push(`${version} enter ${label}`);
      useTimer(3 * STEP, () => void log.push(`${version} timer ${label}`));
    },
    update: () => void log.push(`${version} update ${label}`),
    exit: () => void log.push(`${version} exit ${label}`),
  });
  return defineActor(name, prefab, () => {
    machines.push(useStates("idle", { idle: state("idle"), run: state("run") }));
  });
}

describe.runIf(__GWEN_DEV__)("useStates and a hot swap", () => {
  it("hot swap", async () => {
    const useStates = await loadUseStates();
    const engine = await createEngine();
    try {
      await engine.startExternal();
      const old: Machine[] = [];
      const machines: Machine[] = [];
      const Plain = actor(useStates, "HotStates", "v1", old);
      await engine.use(Plain._plugin);
      engine.run(() => Plain._plugin.spawn());
      old[0]?.go("run");
      log.splice(0);

      await hotReplaceActor(Plain, actor(useStates, "HotStates", "v2", machines));
      const swapped = log.splice(0);
      old[0]?.go("run");
      for (let frame = 0; frame < 4; frame++) await engine.advance(STEP);
      const update = "v2 update idle";
      expect([swapped, machines.at(-1)?.current, log.splice(0)]).toEqual([
        ["v1 exit run", "v2 enter idle"],
        "idle",
        [update, update, update, "v2 timer idle", update],
      ]);

      // Asleep in its pool: no second `exit`, and the next life enters the new body.
      const asleep: Machine[] = [];
      const Pooled = actor(useStates, "HotStatesPooled", "v1");
      const Pool = defineActorPool(Pooled, { size: 1 });
      await engine.use(Pooled._plugin);
      await engine.use(Pool.plugin);
      const pool = engine.run(() => useActorPool(Pool));
      pool.release(pool.acquire());
      await engine.advance(STEP);
      log.splice(0);
      await hotReplaceActor(Pooled, actor(useStates, "HotStatesPooled", "v2", asleep));
      asleep.at(-1)?.go("run");
      const quiet = log.filter((line) => line.startsWith("v1 exit") || line.includes("enter"));
      log.splice(0);
      pool.acquire();
      expect([quiet, log]).toEqual([[], ["v2 enter idle"]]);
    } finally {
      await engine.stop();
    }
  });

  it("a hot swap enters a dormant state", async () => {
    const useStates = await loadUseStates();
    const engine = await createEngine();
    try {
      await engine.startExternal();
      const actors: IGwenScope[] = [];
      const lines: string[] = [];
      const body = (version: string) =>
        defineActor("HotStatesPaused", prefab, () => {
          const actor = getCurrentScope();
          if (actor !== null) actors.push(actor);
          onStart(() => void lines.push(`${version} start`));
          const enter = (): void => {
            const scope = getCurrentScope();
            lines.push(`${version} enter ${scope?.state}`);
            scope?.onStateChange((state) => void lines.push(`${version} ${state}`));
          };
          useStates("idle", {
            idle: { enter, update: () => void lines.push(`${version} update`) },
          });
        });
      const Paused = body("v1");
      await engine.use(Paused._plugin);
      engine.run(() => Paused._plugin.spawn());
      actors.at(-1)?.pause();
      lines.splice(0);
      await hotReplaceActor(Paused, body("v2"));
      const swapped = lines.splice(0);
      await engine.advance(STEP);
      const paused = lines.splice(0);
      actors.at(-1)?.resume();
      await engine.advance(STEP);
      expect([swapped, paused, lines]).toEqual([
        ["v2 start", "v2 enter dormant"],
        [],
        ["v2 active", "v2 update"],
      ]);
    } finally {
      await engine.stop();
    }
  });
});
