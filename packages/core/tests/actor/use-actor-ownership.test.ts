/**
 * @file A scope owns the actors its `useActor` handle spawned: disposing it despawns those ids and no other.
 */

import { afterEach, describe, expect, it } from "vitest";
import type { EntityId } from "@gwenjs/core";
import type { GwenErrorPayload, IGwenScope } from "@gwenjs/schema";
import { onCleanup } from "@gwenjs/core";
import { createEngine } from "@gwenjs/core/node";
import { defineActor, definePrefab, useActor } from "@gwenjs/core/actor";
import type { ActorHandle } from "@gwenjs/core/actor";
import { defineSystem } from "@gwenjs/core/system";
import { getCurrentScope } from "@gwenjs/kit";
import { actorTablesFor } from "../../src/actor/runtime/actor-context";
import { stubValue } from "../helpers/stub-component";

type Engine = Awaited<ReturnType<typeof createEngine>>;

const Hp = stubValue("UseActorOwnershipHp");
const Prefab = definePrefab([{ def: Hp, defaults: { value: 1 } }]);

const boom = new Error("boom");
const engines: Engine[] = [];

afterEach(async () => {
  for (const engine of engines.splice(0)) await engine.stop();
});

async function openEngine(maxEntities = 64): Promise<Engine> {
  const engine = await createEngine({ maxEntities });
  engines.push(engine);
  return engine;
}

interface Owner {
  readonly scope: IGwenScope;
  readonly handle: ActorHandle<{ n: number }, void>;
}

/** A system scope whose factory keeps one `useActor` handle of `Thing`. */
async function ownerOf(
  engine: Engine,
  name: string,
  Thing: Parameters<typeof useActor<{ n: number }, void>>[0],
): Promise<Owner> {
  let scope: IGwenScope | null = null;
  let handle: ActorHandle<{ n: number }, void> | null = null;
  await engine.use(
    defineSystem(name, () => {
      scope = getCurrentScope();
      handle = useActor(Thing);
    })(),
  );
  if (scope === null || handle === null) throw new Error("the system factory did not run");
  return { scope, handle };
}

/** An actor that logs `n` when it is cleaned up, and throws `boom` for the `n` listed in `failing`. */
function thingOf(log: number[], failing: readonly number[] = []) {
  return defineActor(Prefab, (props: { n: number }) => {
    onCleanup(() => {
      log.push(props.n);
      if (failing.includes(props.n)) throw boom;
    });
  });
}

function spawnN(owner: Owner, count: number): void {
  for (let n = 1; n <= count; n++) owner.handle.spawn({ n });
}

describe("useActor ownership", () => {
  it("disposing a scope despawns only the actors its handle spawned", async () => {
    const engine = await openEngine();
    const Thing = thingOf([]);
    await engine.use(Thing._plugin);
    const first = await ownerOf(engine, "ownership-first", Thing);
    const second = await ownerOf(engine, "ownership-second", Thing);
    spawnN(first, 2);
    spawnN(second, 3);
    expect(second.handle.count()).toBe(5);

    first.scope.dispose();

    expect(second.handle.count()).toBe(3);
  });

  it("a scope whose handle spawned nothing releases nothing", async () => {
    const engine = await openEngine();
    const events: GwenErrorPayload[] = [];
    engine.errors.on((event) => events.push(event));
    const Thing = thingOf([]);
    await engine.use(Thing._plugin);
    const idle = await ownerOf(engine, "ownership-idle", Thing);
    const busy = await ownerOf(engine, "ownership-busy", Thing);
    spawnN(busy, 3);

    idle.scope.dispose();
    const afterIdle = [events.length, busy.handle.count()];
    busy.scope.dispose();

    expect([afterIdle, busy.handle.count()]).toEqual([[0, 3], 0]);
  });

  it("a throwing actor cleanup does not stop the release and reaches the bus once", async () => {
    const engine = await openEngine();
    const events: GwenErrorPayload[] = [];
    engine.errors.on((event) => events.push(event));
    const Thing = thingOf([], [2]);
    await engine.use(Thing._plugin);
    const owner = await ownerOf(engine, "ownership-failing", Thing);
    spawnN(owner, 3);

    owner.scope.dispose();

    expect([
      owner.handle.count(),
      events.map((event) => [event.error, event.target, event.context?.hook, event.source]),
    ]).toEqual([0, [[boom, undefined, "scope:dispose", `actor:${Thing._plugin.name}`]]]);
  });

  it("an id despawned through the handle leaves its set", async () => {
    const engine = await openEngine();
    const events: GwenErrorPayload[] = [];
    engine.errors.on((event) => events.push(event));
    const log: number[] = [];
    const Thing = thingOf(log);
    await engine.use(Thing._plugin);
    const owner = await ownerOf(engine, "ownership-despawned", Thing);
    const gone = owner.handle.spawn({ n: 1 });
    owner.handle.spawn({ n: 2 });
    owner.handle.despawn(gone);

    owner.scope.dispose();

    expect([log, owner.handle.count(), events.length]).toEqual([[1, 2], 0, 0]);
  });

  it("disposing a scope on one engine despawns nothing on another", async () => {
    const left = await openEngine();
    const right = await openEngine();
    const Thing = thingOf([]);
    await left.use(Thing._plugin);
    await right.use(Thing._plugin);
    const onLeft = await ownerOf(left, "ownership-left", Thing);
    const onRight = await ownerOf(right, "ownership-right", Thing);
    spawnN(onLeft, 3);
    spawnN(onRight, 3);

    onLeft.scope.dispose();

    // Two engines hold the definition: a count is read with its own engine current.
    expect([
      left.run(() => onLeft.handle.count()),
      right.run(() => onRight.handle.count()),
    ]).toEqual([0, 3]);
  });

  it.runIf(__GWEN_DEV__)(
    "a handle sweeps the ids despawned by another path out of the set it owns",
    async () => {
      const engine = await openEngine(256);
      const Thing = thingOf([]);
      await engine.use(Thing._plugin);
      const owner = await ownerOf(engine, "ownership-swept", Thing);
      const ids: EntityId[] = [];
      // More ids than the sweep floor (64), all gone by `_plugin.despawn`, not by the handle.
      for (let n = 1; n <= 100; n++) ids.push(owner.handle.spawn({ n }));
      engine.run(() => {
        for (const id of ids) Thing._plugin.despawn(id);
      });

      // The set sweeps when it has doubled (64, then 128): the 29th spawn after the despawns sweeps.
      for (let n = 101; n <= 129; n++) owner.handle.spawn({ n });

      const owned = [...actorTablesFor(engine).ownedSets].map((set) => set.size);
      expect([owned, owner.handle.count()]).toEqual([[29], 29]);
    },
  );
});
