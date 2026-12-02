import { expect, it } from "vitest";
import type { GwenEngineBase, GwenErrorPayload } from "@gwenjs/schema";

import { defineComponent, Types, useHook, type EntityId, type GwenEngine } from "../../src/index";
import { createEngine } from "../../src/node";
import { defineActor, definePrefab, useEntityId } from "../../src/actor/index";
import { onUpdate, useComponent } from "../../src/system/index";
import type { GwenPlugin } from "../../src/engine/engine-types";

declare const __GWEN_DEV__: boolean;

const PER_ENTITY_CODE = "CORE:QUERY_PER_ENTITY_PATH";

const Position = defineComponent({
  name: "PerEntityWarnPos",
  schema: { x: Types.f32, y: Types.f32 },
  defaults: { x: 0, y: 0 },
});

const Mark = defineComponent({
  name: "PerEntityWarnMark",
  schema: { v: Types.f32 },
  defaults: { v: 0 },
});

async function withEngine(run: (engine: GwenEngine) => Promise<void>): Promise<void> {
  const engine = await createEngine({ maxEntities: 32 });
  try {
    await run(engine);
  } finally {
    await engine.stop();
  }
}

function collectErrors(engine: GwenEngine): GwenErrorPayload[] {
  const events: GwenErrorPayload[] = [];
  engine.errors.on((event) => {
    events.push(event);
  });
  return events;
}

function perEntityEvents(events: readonly GwenErrorPayload[]): GwenErrorPayload[] {
  return events.filter((event) => event.code === PER_ENTITY_CODE);
}

function perEntityMessage(api: string): string {
  return `${api} is per-entity; iterate the query by chunk (for (const chunk of query))`;
}

function seed(engine: GwenEngine, x: number): EntityId {
  const id = engine.createEntity();
  engine.addComponent(id, Position, { x, y: 0 });
  return id;
}

async function runFrames(engine: GwenEngine, count: number): Promise<void> {
  await engine.startExternal();
  for (let frame = 0; frame < count; frame++) await engine.advance(0.016);
}

/** Exactly one event, with the fixed message, level and source. Returns it for further checks. */
function expectOne(
  events: readonly GwenErrorPayload[],
  api: string,
  phase: string,
): GwenErrorPayload | undefined {
  const warnings = perEntityEvents(events);
  expect(warnings).toHaveLength(1);
  const event = warnings[0];
  expect(event?.level).toBe("warning");
  expect(event?.source).toBe("core");
  expect(event?.message).toBe(perEntityMessage(api));
  expect(event?.context?.["api"]).toBe(api);
  expect(event?.context?.["phase"]).toBe(phase);
  expect(typeof event?.context?.["frame"]).toBe("number");
  return event;
}

it.runIf(__GWEN_DEV__)(
  "Query.each in a plugin engine:before-update hook emits one event",
  async () => {
    await withEngine(async (engine) => {
      const events = collectErrors(engine);
      seed(engine, 3);
      let recordedFrame: number | undefined;
      let sink = 0;
      const plugin: GwenPlugin = {
        name: "per-entity-before-update",
        setup(setupEngine) {
          const query = engine.createQuery([Position]);
          setupEngine.hooks.hook("engine:before-update", () => {
            if (recordedFrame === undefined) recordedFrame = engine.frameCount;
            for (const row of query.each()) sink = row.get(Position).x;
          });
        },
      };
      await engine.use(plugin);
      await runFrames(engine, 2);

      const event = expectOne(events, "Query.each", "engine:before-update");
      expect(event?.context?.["frame"]).toBe(recordedFrame);
      expect(sink).toBe(3);
    });
  },
);

it.runIf(__GWEN_DEV__)(
  "useComponent in a plugin engine:after-update hook emits one event",
  async () => {
    await withEngine(async (engine) => {
      const events = collectErrors(engine);
      const id = seed(engine, 4);
      let sink = 0;
      const plugin: GwenPlugin = {
        name: "per-entity-after-update",
        setup(setupEngine) {
          setupEngine.hooks.hook("engine:after-update", () => {
            sink = useComponent(id, Position).x;
          });
        },
      };
      await engine.use(plugin);
      await runFrames(engine, 2);

      expectOne(events, "useComponent", "engine:after-update");
      expect(sink).toBe(4);
    });
  },
);

it.runIf(__GWEN_DEV__)(
  "a useHook handler registered in plugin setup warns like engine.hooks.hook",
  async () => {
    await withEngine(async (engine) => {
      const events = collectErrors(engine);
      seed(engine, 5);
      let sink = 0;
      const plugin: GwenPlugin = {
        name: "per-entity-use-hook",
        setup() {
          const query = engine.createQuery([Position]);
          useHook("engine:update", () => {
            for (const row of query.each()) sink = row.get(Position).x;
          });
        },
      };
      await engine.use(plugin);
      await runFrames(engine, 2);

      expectOne(events, "Query.each", "engine:update");
      expect(sink).toBe(5);
    });
  },
);

it.runIf(__GWEN_DEV__)(
  "an iteration after an await in an async plugin hook is still warned",
  async () => {
    await withEngine(async (engine) => {
      const events = collectErrors(engine);
      seed(engine, 6);
      let sink = 0;
      const plugin: GwenPlugin = {
        name: "per-entity-async-hook",
        setup(setupEngine) {
          const query = engine.createQuery([Position]);
          setupEngine.hooks.hook("engine:update", async () => {
            await Promise.resolve();
            for (const row of query.each()) sink = row.get(Position).x;
          });
        },
      };
      await engine.use(plugin);
      await runFrames(engine, 2);

      expectOne(events, "Query.each", "engine:update");
      expect(sink).toBe(6);
    });
  },
);

it.runIf(__GWEN_DEV__)("two engines, three frames: one event per engine", async () => {
  function makePlugin(owner: GwenEngine): GwenPlugin {
    return {
      name: "per-entity-two-engines",
      setup(setupEngine) {
        const query = owner.createQuery([Position]);
        setupEngine.hooks.hook("engine:update", () => {
          for (const row of query.each()) row.get(Position);
        });
      },
    };
  }
  await withEngine(async (first) => {
    await withEngine(async (second) => {
      const firstEvents = collectErrors(first);
      const secondEvents = collectErrors(second);
      seed(first, 1);
      seed(second, 1);
      await first.use(makePlugin(first));
      await second.use(makePlugin(second));
      await runFrames(first, 3);
      await runFrames(second, 3);

      expectOne(firstEvents, "Query.each", "engine:update");
      expectOne(secondEvents, "Query.each", "engine:update");
    });
  });
});

it.runIf(__GWEN_DEV__)("an actor hook stays silent next to a warned plugin hook", async () => {
  await withEngine(async (engine) => {
    const events = collectErrors(engine);
    seed(engine, 1);
    const prefab = definePrefab([{ def: Mark, defaults: { v: 1 } }]);
    let actorRan = 0;
    const Actor = defineActor(prefab, () => {
      const id = useEntityId();
      onUpdate(() => {
        actorRan += useComponent(id, Mark).v;
      });
    });
    const plugin: GwenPlugin = {
      name: "per-entity-next-to-actor",
      setup(setupEngine) {
        const query = engine.createQuery([Position]);
        setupEngine.hooks.hook("engine:update", () => {
          for (const row of query.each()) row.get(Position);
        });
      },
    };
    await engine.use(Actor._plugin);
    Actor._plugin.spawn();
    await engine.use(plugin);
    await runFrames(engine, 2);

    expectOne(events, "Query.each", "engine:update");
    expect(actorRan).toBe(2);
  });
});

it.runIf(__GWEN_DEV__)(
  "a throwing plugin hook swallowed by the guard releases its depth",
  async () => {
    await withEngine(async (engine) => {
      const events = collectErrors(engine);
      const id = seed(engine, 1);
      const thrower: GwenPlugin = {
        name: "per-entity-thrower",
        setup(setupEngine) {
          setupEngine.hooks.hook("engine:update", () => {
            throw new Error("plugin hook failed");
          });
        },
      };
      const reader: GwenPlugin = {
        name: "per-entity-reader",
        setup(setupEngine) {
          const query = engine.createQuery([Position]);
          setupEngine.hooks.hook("engine:update", () => {
            for (const row of query.each()) row.get(Position);
          });
        },
      };
      await engine.use(thrower);
      await engine.use(reader);
      // Raw handler on the real engine, registered last: it runs after both plugin hooks.
      let rawRan = 0;
      engine.hooks.hook("engine:update", () => {
        rawRan += useComponent(id, Position).x;
      });
      await runFrames(engine, 2);

      expectOne(events, "Query.each", "engine:update");
      expect(rawRan).toBe(2);
    });
  },
);

it.runIf(__GWEN_DEV__)("a plugin update hook is removed by unuse", async () => {
  await withEngine(async (engine) => {
    const events = collectErrors(engine);
    seed(engine, 2);
    let calls = 0;
    const plugin: GwenPlugin = {
      name: "per-entity-unuse",
      setup(setupEngine) {
        const query = engine.createQuery([Position]);
        setupEngine.hooks.hook("engine:update", () => {
          calls += 1;
          for (const row of query.each()) row.get(Position);
        });
      },
    };
    await engine.use(plugin);
    await runFrames(engine, 1);
    expect(calls).toBe(1);

    await engine.unuse(plugin.name);
    await engine.advance(0.016);

    expect(calls).toBe(1);
    expectOne(events, "Query.each", "engine:update");
  });
});

it.runIf(__GWEN_DEV__)("a helper called by a plugin hook shares its depth: one event", async () => {
  await withEngine(async (engine) => {
    const events = collectErrors(engine);
    seed(engine, 8);
    let sink = 0;
    const plugin: GwenPlugin = {
      name: "per-entity-helper",
      setup(setupEngine) {
        const query = engine.createQuery([Position]);
        const readAll = (): void => {
          for (const row of query.each()) sink = row.get(Position).x;
        };
        setupEngine.hooks.hook("engine:update", () => {
          readAll();
        });
      },
    };
    await engine.use(plugin);
    await runFrames(engine, 2);

    expectOne(events, "Query.each", "engine:update");
    expect(sink).toBe(8);
  });
});

it.runIf(__GWEN_DEV__)("a throw from a hook set after setup releases its depth", async () => {
  await withEngine(async (engine) => {
    const events = collectErrors(engine);
    const id = seed(engine, 1);
    let captured: GwenEngineBase | undefined;
    let rawRan = 0;
    const late: GwenPlugin = {
      name: "per-entity-late",
      setup(setupEngine) {
        captured = setupEngine;
      },
    };
    await engine.use(late);
    // Raw reader first: the throw below ends the hook chain, so the leak shows on frame 2.
    engine.hooks.hook("engine:update", () => {
      rawRan += useComponent(id, Position).x;
    });
    // Late reader through the captured proxy: it runs before the thrower and must warn once.
    const query = engine.createQuery([Position]);
    captured?.hooks.hook("engine:update", () => {
      for (const row of query.each()) rawRan += row.get(Position).y;
    });
    captured?.hooks.hook("engine:update", () => {
      throw new Error("late hook failed");
    });
    await runFrames(engine, 2);

    expect(rawRan).toBe(2);
    // One event, from the late reader. A leaked depth would add a `useComponent` event on frame 2.
    expectOne(events, "Query.each", "engine:update");
    expect(events.filter((event) => event.level === "error")).toHaveLength(2);
  });
});
