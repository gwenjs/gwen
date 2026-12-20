/** @file The state of the scopes a covered scene owns, told once per change. Real engines. */

import { afterEach, describe, expect, it } from "vitest";
import { getCurrentScope } from "@gwenjs/kit";
import type { EntityId, IGwenScope } from "@gwenjs/schema";

import { startScenes } from "../../src/bootstrap.js";
import { defineActor, definePrefab, useActor } from "../../src/actor/index.js";
import type { ActorHandle } from "../../src/actor/index.js";
import { defineSystem } from "../../src/system/index.js";
import { defineScene, onEnter, useSystem } from "../../src/scene-entry.js";
import { stubValue } from "../helpers/stub-component";
import {
  boot,
  manifestOf,
  navigatorOf,
  rejectionOf,
  stopEngines,
} from "./support/scene-nav-harness.js";

afterEach(stopEngines);

const Prefab = definePrefab([{ def: stubValue("CoverStateHp"), defaults: { value: 1 } }]);
const modals = [
  defineScene("Pause", () => {}, { overlay: "modal" }),
  defineScene("Pause2", () => {}, { overlay: "modal" }),
];

/** A `Level` with a system and two actors. `scope(name)` reads what its factories kept. */
async function level(tag: string) {
  const engine = await boot();
  const kept = new Map<string, IGwenScope>();
  const keep = (name: string): void => {
    const scope = getCurrentScope();
    if (scope !== null) kept.set(name, scope);
  };
  let spawned = 0;
  let things: ActorHandle<void, unknown> | null = null;
  const ids: EntityId[] = [];
  const Thing = defineActor(`CoverStateThing${tag}`, Prefab, () => {
    keep(spawned++ === 0 ? "actor" : "sibling");
  });
  await engine.use(Thing._plugin);
  const Probe = defineSystem(`CoverStateProbe${tag}`, () => keep("system"));
  const Level = defineScene("Level", () => {
    keep("scene");
    useSystem(Probe());
    things = useActor(Thing);
    const own = things;
    onEnter(() => void ids.push(own.spawn(), own.spawn()));
  });
  await startScenes(engine, manifestOf(Level, ...modals), "Level");
  const scope = (name: string): IGwenScope => {
    const found = kept.get(name);
    if (found === undefined) throw new Error(`${name}: no scope was kept`);
    return found;
  };
  /** Record `previous>state` of each named scope. */
  const watch = (...names: string[]): Record<string, string[]> => {
    const changes: Record<string, string[]> = {};
    for (const name of names) {
      const into: string[] = [];
      changes[name] = into;
      scope(name).onStateChange((state, previous) => into.push(`${previous}>${state}`));
    }
    return changes;
  };
  /** Despawn the first actor. */
  const despawn = (): void => {
    const id = ids[0];
    if (things !== null && id !== undefined) things.despawn(id);
  };
  return { engine, navigator: navigatorOf(engine), scope, watch, despawn };
}

describe("scene cover state", () => {
  it("covering reads covered on every owned scope and fires once", async () => {
    const { navigator, scope, watch } = await level("A");
    const names = ["scene", "system", "actor"];
    const changes = watch(...names);
    const read = (): string[] => names.map((name) => `${scope(name).state}/${scope(name).paused}`);
    const once = {
      scene: ["active>covered"],
      system: ["active>covered"],
      actor: ["active>covered"],
    };

    await navigator.push("Pause");
    const open = { states: read(), changes: structuredClone(changes) };
    await navigator.push("Pause2");
    const second = structuredClone(changes);
    await navigator.back();
    const stillCovered = structuredClone(changes);
    await navigator.back();

    expect({ open, second, stillCovered, closed: [read(), changes] }).toEqual({
      open: { states: Array(3).fill("covered/true"), changes: once },
      second: once,
      stillCovered: once,
      closed: [
        Array(3).fill("active/false"),
        {
          scene: ["active>covered", "covered>active"],
          system: ["active>covered", "covered>active"],
          actor: ["active>covered", "covered>active"],
        },
      ],
    });
  });

  it("a paused scope reads covered under the modal and dormant after", async () => {
    const { navigator, scope, watch } = await level("B");
    scope("actor").pause();
    const changes = watch("actor");

    await navigator.push("Pause");
    const under = { state: scope("actor").state, changes: [...(changes.actor ?? [])] };
    await navigator.back();

    expect({ under, after: { state: scope("actor").state, changes: changes.actor } }).toEqual({
      under: { state: "covered", changes: ["dormant>covered"] },
      after: { state: "dormant", changes: ["dormant>covered", "covered>dormant"] },
    });
  });

  it("a state listener that throws does not stop the cascade", async () => {
    const { engine, navigator, scope } = await level("C");
    const reported: string[] = [];
    engine.errors.on((event) => reported.push(event.message));
    scope("actor").onStateChange(() => {
      throw new Error("listener failed");
    });

    const opened = await rejectionOf(navigator.push("Pause"));
    const states = ["scene", "system", "actor", "sibling"].map((name) => scope(name).state);

    expect({
      rejected: opened instanceof Error,
      states,
      reported,
      holds: engine.time.simulationPaused,
    }).toEqual({
      rejected: false,
      states: ["covered", "covered", "covered", "covered"],
      reported: ["listener failed"],
      holds: true,
    });
  });

  it("a despawned actor leaves the cascade without error", async () => {
    const { navigator, scope, despawn } = await level("D");
    despawn();

    const opened = await rejectionOf(navigator.push("Pause"));
    const covered = scope("sibling").state;
    const closed = await rejectionOf(navigator.back());

    expect({
      failed: [opened, closed].some((r) => r instanceof Error),
      covered,
      after: scope("sibling").state,
    }).toEqual({
      failed: false,
      covered: "covered",
      after: "active",
    });
  });
});
