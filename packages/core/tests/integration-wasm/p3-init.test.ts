/**
 * `definePrefab(list, { init(props, set) })` on an actor spawn. Real WASM, public API only.
 * Spawn order: guards, init, createEntity, rows, factory, onStart.
 */
import { describe, expect, it } from "vitest";

import { defineComponent, Types } from "../../src/schema";
import type { EntityId } from "../../src/types/entity.js";
import type { GwenEngine } from "../../src/engine/types/engine";
import type { ComponentDef } from "../../src/system/runtime/define-system";
import { startScenes } from "../../src/bootstrap.js";
import { defineScene, onEnter } from "../../src/scene-entry.js";
import { hotReplaceActor } from "../../src/hmr-entry.js";
import { useEngine } from "../../src/index";
import { defineActor, definePrefab, onStart, useActor, useEntityId } from "../../src/actor/index";
import type { ActorHandle } from "../../src/actor/index";
import { useQuery } from "../../src/system/index";
import { createRealEngine } from "./harness.js";
import type { RealEngineHandle } from "./harness.js";

const STEP = 1 / 60;

const Pos = defineComponent({
  name: "P3InitPos",
  schema: { x: Types.f32, y: Types.f32 },
  defaults: { x: 0, y: 0 },
});
const Hp = defineComponent({
  name: "P3InitHp",
  schema: { hp: Types.f32, max: Types.f32 },
  defaults: { hp: 1, max: 1 },
});
const Vel = defineComponent({
  name: "P3InitVel",
  schema: { x: Types.f32, y: Types.f32 },
  defaults: { x: 0, y: 0 },
});
const Kind = defineComponent({ name: "P3InitKind", schema: { k: Types.f32 }, defaults: { k: 0 } });
const Other = defineComponent({
  name: "P3InitOther",
  schema: { o: Types.f32 },
  defaults: { o: 0 },
});

interface UnitProps {
  x: number;
  y: number;
  hp: number;
}

const UnitPrefab = definePrefab([Pos, { def: Hp, defaults: { max: 40 } }, Vel], {
  init: (p: UnitProps, set) => {
    set(Pos, { x: p.x, y: p.y });
    set(Hp, { hp: p.hp });
  },
});

/** Boots a real engine, runs `body`, disposes the engine in `finally`. */
async function withEngine<T>(body: (handle: RealEngineHandle) => Promise<T>): Promise<T> {
  const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
  try {
    await handle.advance(0, STEP);
    return await body(handle);
  } finally {
    await handle.dispose();
  }
}

function rows(engine: GwenEngine, id: EntityId) {
  return {
    pos: engine.getComponent(id, Pos),
    hp: engine.getComponent(id, Hp),
    vel: engine.getComponent(id, Vel),
  };
}

function count(engine: GwenEngine, def: typeof Pos | typeof Kind): number {
  const query = engine.run(() => useQuery([def]));
  let seen = 0;
  for (const chunk of query) seen += chunk.count;
  return seen;
}

function codeOf(error: unknown): unknown {
  if (typeof error === "object" && error !== null && "code" in error) return error.code;
  return String(error);
}

function caught(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  return undefined;
}

describe("actor spawn", () => {
  it("U1 spawn props reach the rows", async () => {
    await withEngine(async ({ engine }) => {
      const Unit = defineActor("p3-init-u1", UnitPrefab, () => {});
      await engine.use(Unit._plugin);
      const id = engine.run(() => useActor(Unit).spawn({ x: 3, y: 7, hp: 9 }));
      expect(rows(engine, id)).toEqual({
        pos: { x: 3, y: 7 },
        hp: { hp: 9, max: 40 },
        vel: { x: 0, y: 0 },
      });
    });
  });

  it("U1b factory reads the init values", async () => {
    await withEngine(async ({ engine }) => {
      const seen: string[] = [];
      const Unit = defineActor("p3-init-u1b", UnitPrefab, (props) => {
        const e = useEngine();
        const id = useEntityId();
        seen.push(`factory ${props.hp} ${e.getComponent(id, Hp)?.hp}`);
        onStart(() => seen.push(`start ${e.getComponent(id, Pos)?.x}`));
      });
      await engine.use(Unit._plugin);
      engine.run(() => useActor(Unit).spawn({ x: 5, y: 6, hp: 12 }));
      expect(seen).toEqual(["factory 12 12", "start 5"]);
    });
  });

  it("U6 a prefab without init keeps defaults", async () => {
    await withEngine(async ({ engine }) => {
      const Plain = defineActor("p3-init-u6-plain", definePrefab([Pos]), () => {});
      const Fed = defineActor("p3-init-u6-fed", UnitPrefab, () => {});
      await engine.use(Plain._plugin);
      await engine.use(Fed._plugin);
      const plain = engine.run(() => useActor(Plain).spawn());
      const fed = engine.run(() => useActor(Fed).spawn({ x: 3, y: 0, hp: 1 }));
      expect({
        plain: engine.getComponent(plain, Pos),
        fed: engine.getComponent(fed, Pos),
      }).toEqual({ plain: { x: 0, y: 0 }, fed: { x: 3, y: 0 } });
    });
  });

  it("U9 a throwing init creates no entity", async () => {
    await withEngine(async ({ engine }) => {
      const Bad = defineActor(
        "p3-init-u9",
        definePrefab([Kind], {
          init: (p: { fail: boolean; k: number }, set) => {
            if (p.fail) throw new RangeError("bad props");
            set(Kind, { k: p.k });
          },
        }),
        () => {},
      );
      await engine.use(Bad._plugin);
      const handle = engine.run(() => useActor(Bad));
      const before = engine.getStats().entityCount;
      const error = caught(() => engine.run(() => handle.spawn({ fail: true, k: 1 })));
      const afterFailure = {
        entities: engine.getStats().entityCount - before,
        actors: handle.count(),
      };
      const second = engine.run(() => handle.spawn({ fail: false, k: 4 }));
      expect({
        thrown: error instanceof RangeError ? error.message : String(error),
        afterFailure,
        second: engine.getComponent(second, Kind),
        actors: handle.count(),
      }).toEqual({
        thrown: "bad props",
        afterFailure: { entities: 0, actors: 0 },
        second: { k: 4 },
        actors: 1,
      });
    });
  });

  it("U10 two engines, own props", async () => {
    await withEngine(async (a) => {
      await withEngine(async (b) => {
        const Unit = defineActor("p3-init-u10", UnitPrefab, () => {});
        await a.engine.use(Unit._plugin);
        await b.engine.use(Unit._plugin);
        const ia = a.engine.run(() => useActor(Unit).spawn({ x: 1, y: 1, hp: 2 }));
        const ib = b.engine.run(() => useActor(Unit).spawn({ x: 3, y: 3, hp: 4 }));
        expect([rows(a.engine, ia).pos, rows(b.engine, ib).pos]).toEqual([
          { x: 1, y: 1 },
          { x: 3, y: 3 },
        ]);
      });
    });
  });

  it("U11 a spawn in a chunk loop gets its init rows", async () => {
    await withEngine(async ({ engine }) => {
      const Unit = defineActor("p3-init-u11", UnitPrefab, () => {});
      await engine.use(Unit._plugin);
      engine.addComponent(engine.createEntity(), Kind, { k: 0 });
      const query = engine.run(() => useQuery([Kind]));
      const ids: EntityId[] = [];
      for (const chunk of query) {
        if (chunk.count === 0) continue;
        ids.push(engine.run(() => useActor(Unit).spawn({ x: 8, y: 9, hp: 3 })));
        ids.push(engine.run(() => useActor(Unit).spawn({ x: 18, y: 19, hp: 4 })));
        break;
      }
      expect(ids.map((id) => rows(engine, id).pos)).toEqual([
        { x: 8, y: 9 },
        { x: 18, y: 19 },
      ]);
    });
  });
  it("a nested spawn from an entity:spawn hook keeps both rows", async () => {
    await withEngine(async ({ engine }) => {
      const Unit = defineActor("p3-init-nested", UnitPrefab, () => {});
      await engine.use(Unit._plugin);
      const handle = engine.run(() => useActor(Unit));
      let inner: EntityId | undefined;
      engine.hooks.hook("entity:spawn", () => {
        if (inner !== undefined) return;
        inner = handle.spawn({ x: 30, y: 31, hp: 4 });
      });
      const outer = engine.run(() => handle.spawn({ x: 10, y: 11, hp: 2 }));
      expect({
        outer: rows(engine, outer),
        inner: inner === undefined ? undefined : rows(engine, inner),
      }).toEqual({
        outer: { pos: { x: 10, y: 11 }, hp: { hp: 2, max: 40 }, vel: { x: 0, y: 0 } },
        inner: { pos: { x: 30, y: 31 }, hp: { hp: 4, max: 40 }, vel: { x: 0, y: 0 } },
      });
    });
  });
});

describe("prefab composition", () => {
  it("U5 a diamond prefab runs each base init once, own init last", async () => {
    await withEngine(async ({ engine }) => {
      const log: string[] = [];
      const Base = definePrefab([Pos], {
        init: (p: { x: number }, set) => {
          log.push("base");
          set(Pos, { x: p.x, y: -2 });
        },
      });
      const Left = definePrefab([Base, Hp], {
        init: (p: { x: number; hp: number }, set) => {
          log.push("left");
          set(Hp, { hp: p.hp });
        },
      });
      const Right = definePrefab([Base, Kind], {
        init: (p: { x: number; k: number }, set) => {
          log.push("right");
          set(Kind, { k: p.k });
        },
      });
      const Child = definePrefab([Base, Left, Right], {
        init: (p: { x: number; hp: number; k: number }, set) => {
          log.push("child");
          set(Pos, { x: p.x * 10 });
        },
      });
      const Unit = defineActor("p3-init-u5", Child, () => {});
      await engine.use(Unit._plugin);
      const id = engine.run(() => useActor(Unit).spawn({ x: 1, hp: 7, k: 3 }));
      expect({
        log,
        pos: engine.getComponent(id, Pos),
        hp: engine.getComponent(id, Hp)?.hp,
        k: engine.getComponent(id, Kind)?.k,
      }).toEqual({ log: ["base", "left", "right", "child"], pos: { x: 10, y: -2 }, hp: 7, k: 3 });
    });
  });

  it("I4 onHit reaches the factory and the base rows are kept", async () => {
    await withEngine(async ({ engine }) => {
      const Base = definePrefab([Pos], {
        init: (p: { x: number; y: number }, set) => set(Pos, { x: p.x, y: p.y }),
      });
      const Bullet = definePrefab([Base, Kind]);
      let hits = 0;
      const Shot = defineActor(
        "p3-init-i4",
        Bullet,
        (props: { x: number; y: number; onHit: () => void }) => {
          onStart(() => props.onHit());
        },
      );
      await engine.use(Shot._plugin);
      const id = engine.run(() =>
        useActor(Shot).spawn({
          x: 3,
          y: 4,
          onHit: () => {
            hits += 1;
          },
        }),
      );
      expect({ hits, pos: engine.getComponent(id, Pos) }).toEqual({
        hits: 1,
        pos: { x: 3, y: 4 },
      });
    });
  });
});

describe("refused spawns", () => {
  it("a refused spawn runs no init", async () => {
    let inits = 0;
    const Counted = definePrefab([Pos], {
      init: (p: { x: number }, set) => {
        inits += 1;
        set(Pos, { x: p.x });
      },
    });
    const Unit = defineActor("p3-init-refused", Counted, () => {});
    let refusal: unknown;
    let initsAtRefusal = -1;
    let initsAtControl = -1;
    const Main = defineScene("P3InitRefusedMain", () => {
      const handle = useActor(Unit);
      refusal = caught(() => handle.spawn({ x: 1 }));
      initsAtRefusal = inits;
      onEnter(() => {
        handle.spawn({ x: 2 });
        initsAtControl = inits;
      });
    });
    await withEngine(async ({ engine }) => {
      await startScenes(engine, (registry) => registry.register(Main), "P3InitRefusedMain");
      expect({
        code: codeOf(refusal),
        refused: initsAtRefusal,
        allowed: initsAtControl - initsAtRefusal,
      }).toEqual({ code: "CORE:SCENE_SPAWN_IN_FACTORY", refused: 0, allowed: 1 });
    });
  });

  it("a spawn after scope end runs no init", async () => {
    let inits = 0;
    const Counted = definePrefab([Pos], {
      init: (p: { x: number }, set) => {
        inits += 1;
        set(Pos, { x: p.x });
      },
    });
    const Unit = defineActor("p3-init-scope-end", Counted, () => {});
    const handles: ActorHandle<{ x: number }, void>[] = [];
    const A = defineScene("P3InitScopeEndA", () => {
      handles.push(useActor(Unit));
    });
    const B = defineScene("P3InitScopeEndB", () => {});
    await withEngine(async ({ engine }) => {
      await startScenes(
        engine,
        (registry) => {
          registry.register(A);
          registry.register(B);
        },
        "P3InitScopeEndA",
      );
      const nav = engine.tryInject("scenes");
      if (nav === undefined) throw new Error("no navigator");
      const stale = handles[0];
      if (stale === undefined) throw new Error("the scene built no handle");
      await nav.replace("P3InitScopeEndB", {});
      await nav.replace("P3InitScopeEndA", {});
      const fresh = handles[1];
      if (fresh === undefined) throw new Error("the scene built no second handle");
      const error = caught(() => engine.run(() => stale.spawn({ x: 1 })));
      const initsAtRefusal = inits;
      engine.run(() => fresh.spawn({ x: 2 }));
      expect({
        code: codeOf(error),
        refused: initsAtRefusal,
        allowed: inits - initsAtRefusal,
      }).toEqual({ code: "CORE:ACTOR_SPAWN_AFTER_SCOPE_END", refused: 0, allowed: 1 });
    });
  });
});

describe("error codes", () => {
  it("U7 set outside the prefab throws", async () => {
    await withEngine(async ({ engine }) => {
      // A list typed as `ComponentDef[]` lets `set` take any component: the runtime check holds.
      const held: ComponentDef[] = [Kind];
      const Cast = defineActor(
        "p3-init-u7",
        definePrefab(held, {
          init: (_p: void, set) => {
            set(Other, { o: 1 });
          },
        }),
        () => {},
      );
      await engine.use(Cast._plugin);
      const error = caught(() => engine.run(() => useActor(Cast).spawn()));
      expect({
        code: codeOf(error),
        entities: count(engine, Kind),
        message: error instanceof Error ? error.message.split("\n")[0] : String(error),
      }).toEqual({
        code: "CORE:PREFAB_SET_UNKNOWN_COMPONENT",
        entities: 0,
        message: expect.stringContaining(
          'init of "p3-init-u7" wrote "P3InitOther", which the prefab does not hold (it holds: P3InitKind).',
        ),
      });
    });
  });

  it("U8a async init throws", async () => {
    await withEngine(async ({ engine }) => {
      const Async = defineActor(
        "p3-init-u8a",
        // A novice writes `async init`: a function that returns a promise is a valid `void` function.
        definePrefab([Kind], { init: async (_p: void) => {} }),
        () => {},
      );
      await engine.use(Async._plugin);
      const error = caught(() => engine.run(() => useActor(Async).spawn()));
      expect({
        code: codeOf(error),
        entities: count(engine, Kind),
        message: error instanceof Error ? error.message.split("\n")[0] : String(error),
        hint:
          typeof error === "object" && error !== null && "hint" in error
            ? error.hint
            : "no hint property",
      }).toEqual({
        code: "CORE:PREFAB_INIT_ASYNC",
        entities: 0,
        message:
          '[definePrefab()] init of "p3-init-u8a" returned a promise. init runs before the entity exists and must be synchronous.',
        hint: __GWEN_DEV__ ? "Move the asynchronous work to onStart." : undefined,
      });
    });
  });

  it("U8c an async base init still throws through a composed prefab", async () => {
    await withEngine(async ({ engine }) => {
      const Base = definePrefab([Kind], { init: async (_p: void) => {} });
      const Child = definePrefab([Base, Pos], {
        init: (_p: void, set) => {
          set(Pos, { x: 1 });
        },
      });
      const Async = defineActor("p3-init-u8c", Child, () => {});
      await engine.use(Async._plugin);
      const error = caught(() => engine.run(() => useActor(Async).spawn()));
      expect({ code: codeOf(error), entities: count(engine, Kind) }).toEqual({
        code: "CORE:PREFAB_INIT_ASYNC",
        entities: 0,
      });
    });
  });

  it("U8b a late set throws", async () => {
    await withEngine(async ({ engine }) => {
      let late: ((def: typeof Kind, patch: { k: number }) => void) | undefined;
      const Leak = defineActor(
        "p3-init-u8b",
        definePrefab([Kind], {
          init: (_p: void, set) => {
            late = set;
          },
        }),
        () => {},
      );
      await engine.use(Leak._plugin);
      engine.run(() => useActor(Leak).spawn());
      expect(codeOf(caught(() => late?.(Kind, { k: 3 })))).toBe("CORE:PREFAB_INIT_ASYNC");
    });
  });
});

describe("hot swap", () => {
  it.runIf(__GWEN_DEV__)("U14 a gained component gets init", async () => {
    await withEngine(async ({ engine }) => {
      const v1 = definePrefab([Pos], {
        init: (p: { x: number; hp: number }, set) => set(Pos, { x: p.x, y: 20 }),
      });
      const v2 = definePrefab([Pos, Hp], {
        init: (p: { x: number; hp: number }, set) => {
          set(Pos, { x: 1000, y: 1000 });
          set(Hp, { hp: p.hp });
        },
      });
      const Old = defineActor("p3-init-u14", v1, () => {});
      await engine.use(Old._plugin);
      const id = engine.run(() => useActor(Old).spawn({ x: 10, hp: 77 }));
      await hotReplaceActor(
        Old,
        defineActor("p3-init-u14", v2, () => {}),
      );
      expect([engine.getComponent(id, Pos), engine.getComponent(id, Hp)?.hp]).toEqual([
        { x: 10, y: 20 },
        77,
      ]);
    });
  });
});
