import { stubComponent } from "../helpers/stub-component";
import { describe, it, expect, vi } from "vitest";
import { defineActor } from "../../src/actor/runtime/define-actor";
import { useActor } from "../../src/actor/runtime/use-actor";
import { definePrefab } from "../../src/actor/runtime/define-prefab";
import { createEngine } from "../../src/node";

const Position = stubComponent("Position");
const SimplePrefab = definePrefab([{ def: Position, defaults: { x: 0, y: 0 } }]);

describe("ActorHandle Proxy — method delegation", () => {
  it("delegates PublicAPI methods to the first live instance", async () => {
    const engine = await createEngine();
    const takeDamageSpy = vi.fn();

    const PlayerActor = defineActor("PlayerProxy", SimplePrefab, () => {
      return { takeDamage: takeDamageSpy };
    });

    await engine.use(PlayerActor._plugin);
    PlayerActor._plugin.spawn?.();

    let handle!: ReturnType<typeof useActor<void, { takeDamage: () => void }>>;
    engine.run(() => {
      handle = useActor(PlayerActor);
    });

    // Proxy should forward the call to the instance's public API
    (handle as unknown as { takeDamage(): void }).takeDamage();
    expect(takeDamageSpy).toHaveBeenCalledOnce();
  });

  it("throws GwenActorError for PublicAPI method calls when no instance is alive", async () => {
    const engine = await createEngine();
    const PlayerActor = defineActor("PlayerNoInst", SimplePrefab, () => {
      return { heal: () => 42 };
    });

    await engine.use(PlayerActor._plugin);

    let handle!: ReturnType<typeof useActor<void, { heal(): number }>>;

    engine.run(() => {
      handle = useActor(PlayerActor);
    });

    // No instance spawned — must throw GwenActorError, not silently return undefined
    expect(() => handle.heal()).toThrow(/CORE:ACTOR_NO_LIVE_INSTANCE/);
  });

  it("ActorHandle methods take priority over PublicAPI methods", async () => {
    const engine = await createEngine();
    // PublicAPI defines 'count' — same name as ActorHandle.count()
    const Actor = defineActor("PriorityTest", SimplePrefab, () => {
      // PublicAPI.count is a domain method that would conflict
      return { count: () => 999 };
    });

    await engine.use(Actor._plugin);
    Actor._plugin.spawn?.();

    let handle!: ReturnType<typeof useActor<void, { count(): number }>>;
    engine.run(() => {
      handle = useActor(Actor);
    });

    // handle.count() must return the ActorHandle count (1 instance), not the PublicAPI value
    expect(handle.count()).toBe(1);
  });

  it("delegates method calls with arguments correctly", async () => {
    const engine = await createEngine();
    const moveSpy = vi.fn();

    const Actor = defineActor("MoveTest", SimplePrefab, () => {
      return { move: (x: number, y: number) => moveSpy(x, y) };
    });

    await engine.use(Actor._plugin);
    Actor._plugin.spawn?.();

    let handle!: ReturnType<typeof useActor<void, { move(x: number, y: number): void }>>;
    engine.run(() => {
      handle = useActor(Actor);
    });

    (handle as unknown as { move(x: number, y: number): void }).move(10, 20);
    expect(moveSpy).toHaveBeenCalledWith(10, 20);

    // A primitive public API is boxed: its methods run on the value, not on the prototype.
    const primitives = await createEngine();
    try {
      const Str = defineActor("PrimString", SimplePrefab, (): string => "hello");
      const Num = defineActor("PrimNumber", SimplePrefab, (): number => 42);
      const Bool = defineActor("PrimBoolean", SimplePrefab, (): boolean => true);
      const Big = defineActor("PrimBigint", SimplePrefab, (): bigint => 7n);
      const Sym = defineActor("PrimSymbol", SimplePrefab, (): symbol => Symbol("s"));
      for (const actor of [Str, Num, Bool, Big, Sym]) {
        await primitives.use(actor._plugin);
        actor._plugin.spawn?.();
      }
      let upper: unknown;
      let fixed: unknown;
      let flag: unknown;
      let big: unknown;
      let description: unknown;
      primitives.run(() => {
        upper = useActor(Str).toUpperCase();
        fixed = useActor(Num).toFixed(1);
        flag = useActor(Bool).toString();
        big = useActor(Big).toString();
        description = useActor(Sym).description;
      });
      expect(upper).toBe("HELLO");
      expect(fixed).toBe("42.0");
      expect(flag).toBe("true");
      expect(big).toBe("7");
      expect(description).toBe("s");
    } finally {
      await primitives.stop();
    }
  });

  it("delegates property reads (non-function values)", async () => {
    const engine = await createEngine();
    const Actor = defineActor("PropTest", SimplePrefab, () => {
      return { speed: 42 };
    });

    await engine.use(Actor._plugin);
    Actor._plugin.spawn?.();

    let handle!: ReturnType<typeof useActor<void, { speed: number }>>;
    engine.run(() => {
      handle = useActor(Actor);
    });

    const speed = (handle as unknown as { speed: number }).speed;
    expect(speed).toBe(42);
  });

  it("ActorHandle.spawn, despawn, despawnAll, get, getAll, spawnOnce all still work", async () => {
    const engine = await createEngine();
    const Actor = defineActor("HandleMethods", SimplePrefab, () => {});
    await engine.use(Actor._plugin);

    let handle!: ReturnType<typeof useActor<void, void>>;
    engine.run(() => {
      handle = useActor(Actor);
    });

    const id = handle.spawn();
    expect(typeof id).toBe("bigint");
    expect(handle.count()).toBe(1);
    expect(handle.get()).toBeUndefined(); // PublicAPI = void

    handle.despawn(id);
    expect(handle.count()).toBe(0);
  });
});
