import { afterEach, describe, expect, it } from "vitest";
import { GwenContextError } from "@gwenjs/core";
import { createEngine } from "@gwenjs/core/node";
import * as actor from "@gwenjs/core/actor";
import { defineSystem } from "@gwenjs/core/system";
import type { GwenEngine } from "@gwenjs/core";
import { stubComponent } from "./helpers/stub-component";

const Position = stubComponent("ActorEntityIdPos");
const prefab = actor.definePrefab([{ def: Position, defaults: { x: 0, y: 0 } }]);

const engines: GwenEngine[] = [];

afterEach(async () => {
  const open = engines.splice(0);
  for (const engine of open) {
    await engine.stop();
  }
});

async function open(): Promise<GwenEngine> {
  const engine = await createEngine();
  engines.push(engine);
  return engine;
}

function namedOutside(): unknown {
  let thrown: unknown;
  try {
    actor.useEntityId("useBoxCollider");
  } catch (error) {
    thrown = error;
  }
  return thrown;
}

function expectNamed(thrown: unknown): void {
  expect(thrown).toBeInstanceOf(GwenContextError);
  if (!(thrown instanceof GwenContextError)) return;
  expect(thrown.code).toBe("CORE:OUTSIDE_ACTOR_CONTEXT");
  expect(thrown.composable).toBe("useBoxCollider");
  expect(thrown.message.split("\n")[0]).toBe("[useBoxCollider()] Called outside defineActor().");
}

describe("actor entity id", () => {
  it("useEntityId, tryUseEntityId and the spawned instance agree on one id per actor", async () => {
    expect(typeof actor.tryUseEntityId).toBe("function");
    const engine = await open();
    const seen: bigint[] = [];
    let tried: bigint | undefined;
    const Alpha = actor.defineActor(prefab, () => {
      const plain = actor.useEntityId();
      const named = actor.useEntityId("x");
      tried = actor.tryUseEntityId();
      seen.push(plain, named);
    });
    const Beta = actor.defineActor(prefab, () => {
      const first = actor.useEntityId();
      const second = actor.useEntityId();
      seen.push(first, second);
    });
    await engine.use(Alpha._plugin);
    await engine.use(Beta._plugin);
    const alphaId = Alpha._plugin.spawn();
    const betaId = Beta._plugin.spawn();
    expect(seen).toEqual([alphaId, alphaId, betaId, betaId]);
    expect(tried).toBe(alphaId);
    expect(alphaId).not.toBe(betaId);
  });

  it("useEntityId with a name reports that name outside an actor", async () => {
    expect(typeof actor.tryUseEntityId).toBe("function");
    const engine = await open();
    const system = defineSystem("EntityIdNamed", () => {
      actor.useEntityId("useBoxCollider");
    });
    let fromSystem: unknown;
    try {
      await engine.use(system());
    } catch (error) {
      fromSystem = error;
    }
    expectNamed(fromSystem);

    let after: (() => void) | undefined;
    const Body = actor.defineActor(prefab, () => {
      after = () => {
        actor.useEntityId("useBoxCollider");
      };
    });
    await engine.use(Body._plugin);
    Body._plugin.spawn();
    expect(typeof after).toBe("function");
    if (typeof after !== "function") return;
    let fromAfter: unknown;
    try {
      after();
    } catch (error) {
      fromAfter = error;
    }
    expectNamed(fromAfter);
    expect(namedOutside()).toBeInstanceOf(GwenContextError);
  });

  it("tryUseEntityId returns undefined outside an actor without throwing", async () => {
    expect(typeof actor.tryUseEntityId).toBe("function");
    let outside: unknown = "not-called";
    let outsideThrown: unknown;
    try {
      outside = actor.tryUseEntityId();
    } catch (error) {
      outsideThrown = error;
    }
    expect(outsideThrown).toBeUndefined();
    expect(outside).toBeUndefined();

    const engine = await open();
    let inSystem: unknown = "not-called";
    let systemThrown: unknown;
    const system = defineSystem("EntityIdTry", () => {
      try {
        inSystem = actor.tryUseEntityId();
      } catch (error) {
        systemThrown = error;
      }
    });
    await engine.use(system());
    expect(systemThrown).toBeUndefined();
    expect(inSystem).toBeUndefined();

    let after: (() => void) | undefined;
    let afterValue: unknown = "not-called";
    let afterThrown: unknown;
    const Body = actor.defineActor(prefab, () => {
      after = () => {
        try {
          afterValue = actor.tryUseEntityId();
        } catch (error) {
          afterThrown = error;
        }
      };
    });
    await engine.use(Body._plugin);
    Body._plugin.spawn();
    expect(typeof after).toBe("function");
    if (typeof after !== "function") return;
    after();
    expect(afterThrown).toBeUndefined();
    expect(afterValue).toBeUndefined();
  });

  it("tryUseEntityId returns the id in an actor and restores the outer id after a nested spawn", async () => {
    expect(typeof actor.tryUseEntityId).toBe("function");
    const engine = await open();
    let innerRead: bigint | undefined;
    let innerId: bigint | undefined;
    let outerBefore: bigint | undefined;
    let outerAfter: bigint | undefined;
    const Inner = actor.defineActor(prefab, () => {
      innerRead = actor.tryUseEntityId();
    });
    const Outer = actor.defineActor(prefab, () => {
      outerBefore = actor.tryUseEntityId();
      innerId = Inner._plugin.spawn();
      outerAfter = actor.tryUseEntityId();
    });
    await engine.use(Inner._plugin);
    await engine.use(Outer._plugin);
    const outerId = Outer._plugin.spawn();
    expect(outerBefore).toBe(outerId);
    expect(innerRead).toBe(innerId);
    expect(outerAfter).toBe(outerId);
    expect(innerId).not.toBe(outerId);
  });

  it("the actor entry exports tryUseEntityId", () => {
    expect(typeof actor.tryUseEntityId).toBe("function");
  });
});
