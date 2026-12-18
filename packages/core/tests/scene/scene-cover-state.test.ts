/**
 * @file The state of the scopes a covered scene owns: covered under a modal, active or dormant
 * after it, told once per change. Real engines, public scope reads.
 */

import { afterEach, describe, expect, it } from "vitest";
import { getCurrentScope } from "@gwenjs/kit";
import type { IGwenScope } from "@gwenjs/schema";

import { startScenes } from "../../src/bootstrap.js";
import type { GwenEngine } from "../../src/index.js";
import { useHook } from "../../src/index.js";
import { defineActor, definePrefab, useActor } from "../../src/actor/index.js";
import { defineSystem } from "../../src/system/index.js";
import { defineScene, useSystem } from "../../src/scene-entry.js";
import { stubValue } from "../helpers/stub-component";
import { boot, manifestOf, navigatorOf, stopEngines } from "./support/scene-nav-harness.js";

afterEach(stopEngines);

async function frames(engine: GwenEngine, count: number): Promise<void> {
  for (let frame = 0; frame < count; frame++) await engine.advance(1 / 60);
}

const Prefab = definePrefab([{ def: stubValue("CoverStateHp"), defaults: { value: 1 } }]);

/** The scope a test kept. A test that kept none fails here, not on a later read of null. */
function kept(scope: IGwenScope | null, what: string): IGwenScope {
  if (scope === null) throw new Error(`${what}: no scope was kept`);
  return scope;
}

/** Record `previous>state` of `scope` in `into`. */
function record(scope: IGwenScope, into: string[]): void {
  scope.onStateChange((state, previous) => {
    into.push(`${previous}>${state}`);
  });
}

describe("scene cover state", () => {
  it("covering reads covered on every owned scope and fires once", async () => {
    const engine = await boot();
    let sceneScope: IGwenScope | null = null;
    let systemScope: IGwenScope | null = null;
    let actorScope: IGwenScope | null = null;
    const Thing = defineActor("CoverStateThing", Prefab, () => {
      actorScope = getCurrentScope();
    });
    await engine.use(Thing._plugin);
    const Probe = defineSystem("CoverStateProbe", () => {
      systemScope = getCurrentScope();
    });
    const Level = defineScene("Level", () => {
      sceneScope = getCurrentScope();
      useSystem(Probe());
      useActor(Thing).spawn();
    });
    await startScenes(
      engine,
      manifestOf(
        Level,
        defineScene("Pause", () => {}, { overlay: "modal" }),
        defineScene("Pause2", () => {}, { overlay: "modal" }),
      ),
      "Level",
    );
    const scopes = {
      scene: kept(sceneScope, "scene"),
      system: kept(systemScope, "system"),
      actor: kept(actorScope, "actor"),
    };
    const changes: Record<string, string[]> = { scene: [], system: [], actor: [] };
    for (const [name, scope] of Object.entries(scopes)) record(scope, changes[name] ?? []);
    const read = (): Record<string, string> =>
      Object.fromEntries(
        Object.entries(scopes).map(([name, scope]) => [name, `${scope.state}/${scope.paused}`]),
      );
    const navigator = navigatorOf(engine);

    await navigator.push("Pause");
    const open = { states: read(), changes: structuredClone(changes) };
    await navigator.push("Pause2");
    const second = structuredClone(changes);
    await navigator.back();
    const stillCovered = structuredClone(changes);
    await navigator.back();
    const closed = { states: read(), changes: structuredClone(changes) };

    const covered = { scene: "covered/true", system: "covered/true", actor: "covered/true" };
    const once = {
      scene: ["active>covered"],
      system: ["active>covered"],
      actor: ["active>covered"],
    };
    expect({ open, second, stillCovered, closed }).toEqual({
      open: { states: covered, changes: once },
      second: once,
      stillCovered: once,
      closed: {
        states: { scene: "active/false", system: "active/false", actor: "active/false" },
        changes: {
          scene: ["active>covered", "covered>active"],
          system: ["active>covered", "covered>active"],
          actor: ["active>covered", "covered>active"],
        },
      },
    });
  });

  it("a paused scope reads covered under the modal and dormant after", async () => {
    const engine = await boot();
    let actorScope: IGwenScope | null = null;
    const Thing = defineActor("CoverPausedThing", Prefab, () => {
      actorScope = getCurrentScope();
    });
    await engine.use(Thing._plugin);
    await startScenes(
      engine,
      manifestOf(
        defineScene("Level", () => {
          useActor(Thing).spawn();
        }),
        defineScene("Pause", () => {}, { overlay: "modal" }),
      ),
      "Level",
    );
    const actor = kept(actorScope, "actor");
    actor.pause();
    const changes: string[] = [];
    record(actor, changes);
    const navigator = navigatorOf(engine);

    await navigator.push("Pause");
    const under = { state: actor.state, changes: [...changes] };
    await navigator.back();

    expect({ under, after: { state: actor.state, changes } }).toEqual({
      under: { state: "covered", changes: ["dormant>covered"] },
      after: { state: "dormant", changes: ["dormant>covered", "covered>dormant"] },
    });
  });

  it("a despawned actor leaves the cascade without error", async () => {
    const engine = await boot();
    const seen = { gone: 0, stays: 0 };
    let first = true;
    const Thing = defineActor("CoverGoneThing", Prefab, () => {
      const counts = first ? "gone" : "stays";
      first = false;
      useHook("engine:update", () => {
        seen[counts]++;
      });
    });
    await engine.use(Thing._plugin);
    await startScenes(
      engine,
      manifestOf(
        defineScene("Level", () => {
          const things = useActor(Thing);
          const gone = things.spawn();
          things.spawn();
          things.despawn(gone);
        }),
        defineScene("Pause", () => {}, { overlay: "modal" }),
      ),
      "Level",
    );
    const navigator = navigatorOf(engine);

    await navigator.push("Pause");
    await frames(engine, 3);
    const covered = { ...seen };
    await navigator.back();
    await frames(engine, 3);

    expect({ covered, after: seen }).toEqual({
      covered: { gone: 0, stays: 0 },
      after: { gone: 0, stays: 3 },
    });
  });
});
