/** On real wasm, `useTraitOf()` gives what an actor gave to `useTrait()`, by entity id. */
import { beforeEach, describe, expect, it } from "vitest";
import { unpackEntityId, type EntityId } from "@gwenjs/schema";

import * as actorEntry from "../../src/actor/index";
import {
  defineActor,
  defineActorPool,
  definePrefab,
  defineTrait,
  onDestroy,
  useActor,
  useActorPool,
  useEntityId,
  useStates,
  useTrait,
  useTraitOf,
  type ActorDefinition,
  type Trait,
} from "../../src/actor/index";
import { startScenes } from "../../src/bootstrap.js";
import type { GwenEngine } from "../../src/engine/types/engine";
import { onCleanup } from "../../src/index";
import { defineScene, onEnter } from "../../src/scene-entry.js";
import { defineComponent, Types } from "../../src/schema";
import { onUpdate, useQuery } from "../../src/system/index";
import { manifestOf, navigatorOf } from "../scene/support/scene-nav-harness.js";
import { createRealEngine, type RealEngineHandle } from "./harness.js";

interface Tag {
  tag: string;
}

const Body = defineComponent({ name: "TraitBody", schema: { x: Types.f32 } });
const prefab = definePrefab([{ def: Body, defaults: { x: 0 } }]);

/** Run `body` on an engine of its own. */
async function withEngine(body: (handle: RealEngineHandle) => unknown): Promise<void> {
  const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
  try {
    await body(handle);
  } finally {
    await handle.dispose();
  }
}

async function install(engine: GwenEngine, ...defs: ActorDefinition<void, unknown>[]) {
  for (const def of defs) await engine.use(def.plugin);
}

const spawn = (engine: GwenEngine, def: ActorDefinition<void, unknown>): EntityId =>
  engine.run(() => useActor(def).spawn());
const reader = <T extends object>(engine: GwenEngine, trait: Trait<T>) =>
  engine.run(() => useTraitOf(trait));

function thrown(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  return undefined;
}

describe("useTrait and useTraitOf", () => {
  // Fails on an assertion, not on a TypeError, where the composables are absent.
  beforeEach(() => void expect(actorEntry).toHaveProperty("defineTrait"));

  it("via entity", () =>
    withEngine(async ({ engine }) => {
      const trait = defineTrait<Tag>("tag");
      const given = { tag: "given" };
      const Unit = defineActor(prefab, () => useTrait(trait, given));
      await install(engine, Unit);
      // Made before any actor gave the trait.
      const read = reader(engine, trait);
      expect(read(spawn(engine, Unit))).toBe(given);
    }));

  it("no answer", () =>
    withEngine(async ({ engine }) => {
      const trait = defineTrait<Tag>("tag");
      const Unit = defineActor(prefab, () => useTrait(trait, { tag: "unit" }));
      const Plain = defineActor(prefab, () => {});
      await install(engine, Unit, Plain);
      const read = reader(engine, trait);
      const [destroyed, despawned] = [spawn(engine, Unit), spawn(engine, Unit)];
      const before = [read(destroyed)?.tag, read(despawned)?.tag];
      engine.destroyEntity(destroyed);
      const reused = spawn(engine, Unit);
      expect(unpackEntityId(reused).index).toBe(unpackEntityId(destroyed).index);
      engine.run(() => useActor(Unit)).despawn(despawned);
      const gone = [read(destroyed), read(despawned)];
      const others = [read(spawn(engine, Plain)), read(engine.createEntity())];

      engine.addComponent(engine.createEntity(), Body, { x: 0 });
      const loop: { id?: EntityId; inside?: unknown } = {};
      for (const _chunk of engine.run(() => useQuery([Body]))) {
        loop.id = spawn(engine, Unit);
        loop.inside = read(loop.id);
        break;
      }
      const after = loop.id === undefined ? undefined : read(loop.id)?.tag;

      expect({
        before,
        reused: read(reused)?.tag,
        gone,
        others,
        pending: loop.inside,
        after,
      }).toEqual({
        before: ["unit", "unit"],
        reused: "unit",
        gone: [undefined, undefined],
        others: [undefined, undefined],
        pending: undefined,
        after: "unit",
      });
    }));

  it("asleep in its pool", () =>
    withEngine(async ({ engine, advance }) => {
      const trait = defineTrait<Tag>("tag");
      const Unit = defineActor(prefab, () => useTrait(trait, { tag: "unit" }));
      const Pool = defineActorPool(Unit, { size: 1 });
      await install(engine, Unit);
      await engine.use(Pool.plugin);
      const read = reader(engine, trait);
      const pool = engine.run(() => useActorPool(Pool));
      const id = pool.acquire();
      const awake = read(id)?.tag;
      pool.release(id);
      await advance(1, 1 / 60);
      const asleep = read(id);
      const woken = pool.acquire();
      expect([awake, asleep, woken, read(id)?.tag]).toEqual(["unit", undefined, id, "unit"]);
    }));

  it("covered scene", () =>
    withEngine(async ({ engine, advance }) => {
      const trait = defineTrait<Tag>("tag");
      let ticks = 0;
      let id: EntityId | undefined;
      const Unit = defineActor(prefab, () => {
        useTrait(trait, { tag: "unit" });
        id = useEntityId();
        onUpdate(() => void ticks++);
      });
      const Game = defineScene("TraitGame", () => {
        const units = useActor(Unit);
        onEnter(() => void units.spawn());
      });
      const Pause = defineScene("TraitPause", () => {}, { overlay: "modal" });
      await startScenes(engine, manifestOf(Game, Pause), "TraitGame");
      await advance(1, 1 / 60);
      const read = reader(engine, trait);
      await navigatorOf(engine).push("TraitPause");
      const shown = ticks;
      await advance(1, 1 / 60);
      expect([shown > 0, ticks - shown, id === undefined ? "no id" : read(id)?.tag]).toEqual([
        true,
        0,
        "unit",
      ]);
    }));

  it("while it ends", () =>
    withEngine(async ({ engine }) => {
      const trait = defineTrait<Tag>("tag");
      const seen: Record<string, string | undefined> = {};
      const read = reader(engine, trait);
      const Unit = defineActor(prefab, () => {
        const id = useEntityId();
        const note = (at: string) => () => void (seen[at] = read(id)?.tag);
        onCleanup(note("cleanupBefore"));
        useTrait(trait, { tag: "unit" });
        onCleanup(note("cleanupAfter"));
        onDestroy(note("destroy"));
      });
      await install(engine, Unit);
      const id = spawn(engine, Unit);
      engine.destroyEntity(id);
      expect({ ...seen, gone: read(id) }).toEqual({
        destroy: "unit",
        cleanupBefore: "unit",
        cleanupAfter: "unit",
        gone: undefined,
      });
    }));

  it("names and repeats", () =>
    withEngine(async ({ engine }) => {
      const [first, second] = [defineTrait<Tag>("same"), defineTrait<Tag>("same")];
      const other = defineTrait<{ n: number }>("other");
      const Unit = defineActor(prefab, () => {
        useTrait(first, { tag: "one" });
        useTrait(first, { tag: "two" });
        useTrait(second, { tag: "second" });
        useTrait(other, { n: 1 });
      });
      await install(engine, Unit);
      const id = spawn(engine, Unit);
      const answers = [
        reader(engine, first)(id)?.tag,
        reader(engine, second)(id)?.tag,
        reader(engine, other)(id)?.n,
      ];
      expect(answers).toEqual(["two", "second", 1]);
    }));

  it("two engines", async () => {
    const trait = defineTrait<{ n: number }>("made");
    let made = 0;
    const Unit = defineActor(prefab, () => useTrait(trait, { n: ++made }));
    let later = (): unknown => "not run";
    await withEngine((a) =>
      withEngine(async (b) => {
        await install(a.engine, Unit);
        await install(b.engine, Unit);
        const [inA, inB] = [reader(a.engine, trait), reader(b.engine, trait)];
        const [idA, idB] = [spawn(a.engine, Unit), spawn(b.engine, Unit)];
        expect(idA).toBe(idB);
        const both = () => [inA(idA)?.n, inB(idB)?.n];
        expect([both(), a.engine.run(both), b.engine.run(both)]).toEqual(Array(3).fill([1, 2]));
        later = () => [inA(idA), inB(idB)];
      }),
    );
    expect(later()).toEqual([undefined, undefined]);
  });

  it("factory throws", () =>
    withEngine(async ({ engine }) => {
      const trait = defineTrait<Tag>("tag");
      let made: EntityId | undefined;
      const Broken = defineActor(prefab, () => {
        useTrait(trait, { tag: "broken" });
        made = useEntityId();
        throw new Error("boom");
      });
      const Plain = defineActor(prefab, () => {});
      await install(engine, Broken, Plain);
      const read = reader(engine, trait);
      expect(() => spawn(engine, Broken)).toThrow("boom");
      // The next actor takes the slot the failed one gave back.
      const next = spawn(engine, Plain);
      expect([
        made !== undefined,
        made === undefined ? "not made" : read(made),
        read(next),
      ]).toEqual([true, undefined, undefined]);
    }));

  it("outside its context", () =>
    withEngine(async ({ engine }) => {
      const trait = defineTrait<Tag>("tag");
      const refused: unknown[] = [];
      const give = (): void => useTrait(trait, { tag: "late" });
      const attempt = (): void => void refused.push(thrown(give));
      const Unit = defineActor(prefab, () => {
        useTrait(trait, { tag: "factory" });
        const states = useStates("a", { a: { enter: attempt, exit: attempt }, b: {} });
        return { leave: () => states.go("b") };
      });
      await install(engine, Unit);
      refused.push(
        thrown(give),
        thrown(() => engine.run(give)),
      );
      const id = spawn(engine, Unit);
      engine.run(() => useActor(Unit).get())?.leave();
      const noActor = expect.objectContaining({
        code: "CORE:OUTSIDE_ACTOR_CONTEXT",
        composable: "useTrait",
      });
      expect(refused).toEqual(Array(4).fill(noActor));
      expect(reader(engine, trait)(id)?.tag).toBe("factory");
      expect(thrown(() => useTraitOf(trait))).toEqual(
        expect.objectContaining({
          code: "CORE:OUTSIDE_ENGINE_CONTEXT",
          composable: "useTraitOf",
        }),
      );
    }));
});
